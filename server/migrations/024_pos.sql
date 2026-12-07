-- Point of sale on the server: tills tied to a store, shifts with an opening float and a counted close,
-- and till sales (each one a tax invoice delivered at once, paid in cash and/or card).
CREATE TABLE pos_terminal (
  company_id text NOT NULL,
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(trim(name)) > 0),
  wh         text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);
CREATE TABLE pos_shift (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  terminal_id text NOT NULL,
  opened_by   text NOT NULL,
  opened_on   date NOT NULL,
  float       numeric(18,2) NOT NULL CHECK (float >= 0),
  status      text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Closed')),
  closed_on   date,
  closed_by   text,
  counted     numeric(18,2),
  expected    numeric(18,2),
  variance    numeric(18,2),
  note        text,
  journal_no  text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, terminal_id) REFERENCES pos_terminal(company_id, id)
);
-- one open shift per till
CREATE UNIQUE INDEX pos_shift_one_open ON pos_shift (company_id, terminal_id) WHERE status = 'Open';
CREATE TABLE pos_sale (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  shift_id    text NOT NULL,
  sale_date   date NOT NULL,
  invoice_id  text NOT NULL,
  customer_id text NOT NULL,
  net         numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  total       numeric(18,2) NOT NULL,
  cash        numeric(18,2) NOT NULL DEFAULT 0 CHECK (cash >= 0),
  card        numeric(18,2) NOT NULL DEFAULT 0 CHECK (card >= 0),
  change      numeric(18,2) NOT NULL DEFAULT 0 CHECK (change >= 0),
  card_ref    text,
  sold_by     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, shift_id) REFERENCES pos_shift(company_id, id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);
CREATE TABLE pos_sale_line (
  company_id text NOT NULL,
  sale_id    text NOT NULL,
  line_no    integer NOT NULL,
  sku        text NOT NULL,
  qty        numeric(18,4) NOT NULL CHECK (qty > 0),
  price      numeric(18,4) NOT NULL CHECK (price >= 0),
  disc_pct   numeric(6,2) NOT NULL DEFAULT 0 CHECK (disc_pct >= 0 AND disc_pct <= 100),
  net        numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, sale_id, line_no),
  FOREIGN KEY (company_id, sale_id) REFERENCES pos_sale(company_id, id)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_terminal','pos_shift','pos_sale','pos_sale_line']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- The till drawer (cash until the shift is banked) and cash over / short at the count.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '1130', 'Till Cash (POS)', 'Asset', true, true, 'till' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND (a.code = '1130' OR a.purpose = 'till'));
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '6610', 'Cash Over / Short', 'Expense', false, true, 'cash_over_short' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND (a.code = '6610' OR a.purpose = 'cash_over_short'));
