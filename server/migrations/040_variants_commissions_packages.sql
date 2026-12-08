-- Item variants, sales commissions, and packages and shipments on the server (functionality list, item 6).

-- A template item carries its attributes (such as Wattage and Colour, each with values and a price surcharge); each
-- combination is its own item pointing back at the template, with its attribute values. The template is never stocked or sold.
ALTER TABLE item ADD COLUMN has_variants boolean NOT NULL DEFAULT false;
ALTER TABLE item ADD COLUMN variant_attributes jsonb;
ALTER TABLE item ADD COLUMN variant_of text;
ALTER TABLE item ADD COLUMN variant_values jsonb;
ALTER TABLE item ADD CONSTRAINT item_variant_of FOREIGN KEY (company_id, variant_of) REFERENCES item(company_id, sku);
CREATE INDEX item_variant_of_idx ON item (company_id, variant_of) WHERE variant_of IS NOT NULL;

-- Commission: accrued when a month is approved, paid with payroll later.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '6450', 'Sales Commission', 'Expense', false, true, 'commission_expense' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'commission_expense')
ON CONFLICT DO NOTHING;
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, '2190', 'Commissions Payable', 'Liability', false, true, 'commission_payable' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = 'commission_payable')
ON CONFLICT DO NOTHING;

-- A salesman's plan: a rate on money collected (VAT taken out) up to a monthly target, a higher rate above it.
CREATE TABLE commission_plan (
  company_id text NOT NULL REFERENCES company(id),
  user_id    text NOT NULL,
  rate       numeric(6,3) NOT NULL CHECK (rate BETWEEN 0 AND 20),
  target     numeric(18,2) NOT NULL DEFAULT 0 CHECK (target >= 0),
  bonus_rate numeric(6,3) NOT NULL CHECK (bonus_rate BETWEEN 0 AND 20),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id),
  CHECK (bonus_rate >= rate)
);
-- A month's commissions, approved once.
CREATE TABLE commission_run (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  month       text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  doc_date    date NOT NULL,
  total       numeric(18,2) NOT NULL,
  approved_by text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  UNIQUE (company_id, month)
);
CREATE TABLE commission_run_line (
  company_id text NOT NULL,
  run_id     text NOT NULL,
  user_id    text NOT NULL,
  collected  numeric(18,2) NOT NULL,
  commission numeric(18,2) NOT NULL,
  detail     jsonb NOT NULL,
  PRIMARY KEY (company_id, run_id, user_id),
  FOREIGN KEY (company_id, run_id) REFERENCES commission_run(company_id, id)
);

-- After a delivery note is posted: packed into boxes, shipped by van or courier, signed for. Stock and accounts are not touched.
CREATE TABLE package (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  delivery_id  text NOT NULL,
  invoice_id   text NOT NULL,
  customer_id  text NOT NULL,
  wh           text NOT NULL,
  branch_id    text NOT NULL,
  boxes        integer NOT NULL CHECK (boxes >= 1),
  weight_kg    numeric(12,2) NOT NULL CHECK (weight_kg > 0),
  dims         text NOT NULL DEFAULT '',
  notes        text NOT NULL DEFAULT '',
  status       text NOT NULL CHECK (status IN ('Packed','Shipped','Delivered')),
  ship_no      text,
  ship_date    date,
  carrier      text,
  tracking     text,
  charge       numeric(18,2),
  expected     date,
  driver       text,
  delivered_on date,
  received_by  text,
  delivered_note text,
  by_user      text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  UNIQUE (company_id, delivery_id),
  FOREIGN KEY (company_id, delivery_id) REFERENCES delivery_note(company_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['commission_plan','commission_run','commission_run_line','package'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
