-- Price lists and payment terms on the server (functionality list, item 1).
-- A price list is a selling price per item for a group of customers (wholesale, contractor, VIP); a customer buys on
-- one list, or on the item's standard selling price. Payment terms split an invoice or bill into instalments, each
-- with its own due date; a customer or supplier can have default terms, and their new invoices or bills follow them.

CREATE TABLE price_list (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL,
  note       text NOT NULL DEFAULT '',
  active     boolean NOT NULL DEFAULT true,
  version    integer NOT NULL DEFAULT 1,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX price_list_name ON price_list (company_id, lower(name));
ALTER TABLE price_list ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON price_list USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE price_list_price (
  company_id text NOT NULL,
  list_id    text NOT NULL,
  sku        text NOT NULL,
  price      numeric(14,2) NOT NULL CHECK (price > 0),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, list_id, sku),
  FOREIGN KEY (company_id, list_id) REFERENCES price_list(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
ALTER TABLE price_list_price ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON price_list_price USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE payment_terms (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL,
  -- [{ "label": "On invoice", "pct": "40", "days": 0 }, …] in date order, adding up to 100
  lines      jsonb NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  version    integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX payment_terms_name ON payment_terms (company_id, lower(name));
ALTER TABLE payment_terms ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON payment_terms USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE party ADD COLUMN price_list_id text;
ALTER TABLE party ADD CONSTRAINT party_price_list FOREIGN KEY (company_id, price_list_id) REFERENCES price_list(company_id, id);
ALTER TABLE party ADD COLUMN payment_terms_id text;
ALTER TABLE party ADD CONSTRAINT party_payment_terms FOREIGN KEY (company_id, payment_terms_id) REFERENCES payment_terms(company_id, id);
ALTER TABLE sales_invoice ADD COLUMN terms_id text;
ALTER TABLE sales_invoice ADD CONSTRAINT sales_invoice_terms FOREIGN KEY (company_id, terms_id) REFERENCES payment_terms(company_id, id);
ALTER TABLE purchase_bill ADD COLUMN terms_id text;
ALTER TABLE purchase_bill ADD CONSTRAINT purchase_bill_terms FOREIGN KEY (company_id, terms_id) REFERENCES payment_terms(company_id, id);

-- The sample company (UAT): the demo's two price lists and three payment terms, so the screens have something to show.
-- No customer is moved onto them; that stays a user's choice. A fresh sample company gets the same from src/sample.ts.
INSERT INTO price_list (company_id, id, name, note)
  SELECT 'marwa', v.id, v.name, v.note FROM company c, (VALUES ('pl-wholesale', 'Wholesale', 'Distributors and resellers: 10% under standard'),
    ('pl-contractor', 'Contractor', 'Fit-out and MEP contractors: 5% under standard')) AS v(id, name, note) WHERE c.id = 'marwa'
  ON CONFLICT DO NOTHING;
INSERT INTO price_list_price (company_id, list_id, sku, price)
  SELECT i.company_id, l.id, i.sku, round(i.sale_price * l.f, 2) FROM item i
    JOIN (VALUES ('pl-wholesale', 0.90), ('pl-contractor', 0.95)) AS l(id, f) ON true
   WHERE i.company_id = 'marwa' AND i.sale_price > 0 AND EXISTS (SELECT 1 FROM price_list x WHERE x.company_id = 'marwa' AND x.id = l.id)
  ON CONFLICT DO NOTHING;
INSERT INTO payment_terms (company_id, id, name, lines)
  SELECT 'marwa', v.id, v.name, v.lines::jsonb FROM company c, (VALUES
    ('pt-net30', 'Net 30', '[{"label":"Full amount","pct":"100","days":30}]'),
    ('pt-contract', 'Contract 40 / 50 / 10 retention', '[{"label":"On invoice","pct":"40","days":0},{"label":"Second payment","pct":"50","days":60},{"label":"Retention","pct":"10","days":180}]'),
    ('pt-supplier5050', 'Supplier 50 / 50', '[{"label":"First half","pct":"50","days":15},{"label":"Second half","pct":"50","days":60}]')) AS v(id, name, lines)
   WHERE c.id = 'marwa'
  ON CONFLICT DO NOTHING;
