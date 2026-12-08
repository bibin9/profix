-- Material requests, requests for quotation, letters of credit and trust receipts on the server (functionality list, item 5).

-- Three system accounts for import finance: the cash margin the bank blocks on an LC, the trust receipt loans,
-- and the interest on them. Bank charges already exist (6600).
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '1285', 'LC Margin Deposits', 'Asset', false, true, 'lc_margin' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'lc_margin')
ON CONFLICT DO NOTHING;
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '2180', 'Trust Receipt Loans', 'Liability', false, true, 'tr_loan' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'tr_loan')
ON CONFLICT DO NOTHING;
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '6620', 'Interest on Trust Receipts', 'Expense', false, true, 'tr_interest' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'tr_interest')
ON CONFLICT DO NOTHING;

-- A branch or site asks for items; once approved it is filled by transfer from a warehouse with spare stock, or bought.
CREATE TABLE material_request (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  needed_by    date NOT NULL,
  wh           text NOT NULL,
  branch_id    text NOT NULL,
  purpose      text NOT NULL,
  status       text NOT NULL CHECK (status IN ('Awaiting approval','Approved','Rejected','Partly fulfilled','Fulfilled')),
  requested_by text,
  decided_by   text,
  decided_at   timestamptz,
  decide_note  text NOT NULL DEFAULT '',
  transfer_ids text[] NOT NULL DEFAULT '{}',
  rfq_ids      text[] NOT NULL DEFAULT '{}',
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE TABLE material_request_line (
  company_id   text NOT NULL,
  mr_id        text NOT NULL,
  line_no      integer NOT NULL,
  sku          text NOT NULL,
  qty          numeric(18,4) NOT NULL CHECK (qty > 0),
  via_transfer numeric(18,4) NOT NULL DEFAULT 0 CHECK (via_transfer >= 0),
  via_purchase numeric(18,4) NOT NULL DEFAULT 0 CHECK (via_purchase >= 0),
  PRIMARY KEY (company_id, mr_id, line_no),
  CHECK (via_transfer + via_purchase <= qty),
  FOREIGN KEY (company_id, mr_id) REFERENCES material_request(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);

-- The same items priced by two or more suppliers, compared side by side, then awarded to one as a purchase order.
CREATE TABLE rfq (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  due_date     date NOT NULL,
  wh           text NOT NULL,
  branch_id    text NOT NULL,
  mr_id        text,
  status       text NOT NULL CHECK (status IN ('Open','Awarded','Cancelled')),
  supplier_ids text[] NOT NULL,
  award_supplier text,
  award_reason text,
  awarded_by   text,
  awarded_on   date,
  po_id        text,
  created_by   text,
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);
CREATE TABLE rfq_line (
  company_id text NOT NULL,
  rfq_id     text NOT NULL,
  line_no    integer NOT NULL,
  sku        text NOT NULL,
  qty        numeric(18,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (company_id, rfq_id, line_no),
  FOREIGN KEY (company_id, rfq_id) REFERENCES rfq(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE TABLE rfq_offer (
  company_id  text NOT NULL,
  rfq_id      text NOT NULL,
  supplier_id text NOT NULL,
  sku         text NOT NULL,
  price       numeric(18,4) NOT NULL CHECK (price > 0),
  lead_days   integer NOT NULL CHECK (lead_days >= 0),
  by_user     text,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, rfq_id, supplier_id, sku),
  FOREIGN KEY (company_id, rfq_id) REFERENCES rfq(company_id, id)
);

-- Import finance: a letter of credit with its cash margin, and the trust receipt loan that pays the supplier.
CREATE TABLE letter_of_credit (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  branch_id    text NOT NULL,
  bank_account text NOT NULL,
  supplier_id  text NOT NULL,
  po_id        text,
  bank_ref     text NOT NULL,
  currency     text NOT NULL,
  amount_fx    numeric(18,2) NOT NULL CHECK (amount_fx > 0),
  rate         numeric(18,6) NOT NULL CHECK (rate > 0),
  amount       numeric(18,2) NOT NULL,
  margin_pct   numeric(6,2) NOT NULL CHECK (margin_pct BETWEEN 0 AND 100),
  margin       numeric(18,2) NOT NULL,
  charges      numeric(18,2) NOT NULL DEFAULT 0 CHECK (charges >= 0),
  terms        text NOT NULL CHECK (terms IN ('sight','usance')),
  usance_days  integer,
  last_shipment date NOT NULL,
  expiry       date NOT NULL,
  incoterm     text NOT NULL DEFAULT 'CFR',
  port         text NOT NULL DEFAULT '',
  status       text NOT NULL CHECK (status IN ('Open','Documents received','Settled','Cancelled')),
  docs_on      date,
  docs_note    text,
  settled_on   date,
  bill_id      text,
  margin_used  numeric(18,2),
  paid_cash    numeric(18,2),
  tr_id        text,
  cancelled_on date,
  cancel_reason text,
  created_by   text,
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE UNIQUE INDEX lc_bank_ref ON letter_of_credit (company_id, lower(bank_ref)) WHERE status <> 'Cancelled';
CREATE TABLE trust_receipt (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  branch_id    text NOT NULL,
  lc_id        text,
  bank_account text NOT NULL,
  supplier_id  text NOT NULL,
  bill_id      text NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  rate_pct     numeric(6,2) NOT NULL CHECK (rate_pct BETWEEN 0 AND 30),
  days         integer NOT NULL CHECK (days BETWEEN 1 AND 360),
  due_date     date NOT NULL,
  repaid_on    date,
  interest     numeric(18,2),
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['material_request','material_request_line','rfq','rfq_line','rfq_offer','letter_of_credit','trust_receipt'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
