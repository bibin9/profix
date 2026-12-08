-- Inter-branch clearing: a transfer received at another branch clears goods in transit on the sending branch,
-- with a clearing pair so each branch's books balance on their own (it nets to nil for the company).
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '1360', 'Inter-branch Clearing', 'Asset', false, true, 'inter_branch'
  FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'inter_branch')
ON CONFLICT DO NOTHING;

-- Goods sent back on a purchase order: in all, and the part sent back before it was billed (it comes off the bill).
ALTER TABLE purchase_order_line ADD COLUMN returned_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0);
ALTER TABLE purchase_order_line ADD COLUMN return_unbilled_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (return_unbilled_qty >= 0);

-- A purchase return (goods back to the supplier) with its debit note.
CREATE TABLE purchase_return (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  debit_note_no text NOT NULL,
  doc_date     date NOT NULL,
  po_id        text NOT NULL,
  supplier_id  text NOT NULL,
  wh           text NOT NULL,
  branch_id    text NOT NULL,
  reason       text NOT NULL,
  net          numeric(18,2) NOT NULL,
  vat          numeric(18,2) NOT NULL,
  total        numeric(18,2) NOT NULL,
  -- the part of the debit note set off against open bills (as settled on the bill, like a contra), and the part
  -- taken off goods not yet billed
  applied      numeric(18,2) NOT NULL DEFAULT 0,
  unbilled     numeric(18,2) NOT NULL DEFAULT 0,
  bill_id      text,
  posted_by    text,
  posted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, po_id) REFERENCES purchase_order(company_id, id),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id)
);
ALTER TABLE purchase_return ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON purchase_return USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE purchase_return_line (
  company_id   text NOT NULL,
  return_id    text NOT NULL,
  po_line_no   integer NOT NULL,
  sku          text NOT NULL,
  qty          numeric(18,4) NOT NULL CHECK (qty > 0),
  unbilled_qty numeric(18,4) NOT NULL DEFAULT 0,
  unit_price   numeric(18,4) NOT NULL,
  unit_cost    numeric(18,4) NOT NULL,
  value        numeric(18,2) NOT NULL,
  net          numeric(18,2) NOT NULL,
  vat          numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, return_id, po_line_no),
  FOREIGN KEY (company_id, return_id) REFERENCES purchase_return(company_id, id)
);
ALTER TABLE purchase_return_line ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON purchase_return_line USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- An advance (customer's in Advances from Customers, ours in Advances to Suppliers) applied to an invoice or bill.
CREATE TABLE advance_application (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('customer','supplier')),
  party_id     text NOT NULL,
  doc_id       text NOT NULL,
  doc_date     date NOT NULL,
  branch_id    text NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  posted_by    text,
  posted_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id)
);
CREATE INDEX advance_application_doc ON advance_application (company_id, doc_id);
ALTER TABLE advance_application ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON advance_application USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
