-- 21 Dec (stationery wholesaler's checklist, points 2.2 and 2.6):
-- * a special rate for one customer and one item, which wins over the customer's price list and the item's selling price;
-- * a default discount % on a customer, filled on each new sales line and still changeable there.
-- Additive only: one new table and one new column with a zero default. Nothing stored is changed or removed.
CREATE TABLE IF NOT EXISTS customer_rate (
  company_id text NOT NULL REFERENCES company(id),
  party_id   text NOT NULL,
  sku        text NOT NULL,
  price      numeric(14,2) NOT NULL CHECK (price > 0),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, party_id, sku),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
ALTER TABLE customer_rate ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON customer_rate;
CREATE POLICY company_scope ON customer_rate USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
ALTER TABLE party ADD COLUMN IF NOT EXISTS default_discount numeric(5,2) NOT NULL DEFAULT 0 CHECK (default_discount >= 0 AND default_discount < 100);
