-- Fixed customer prices (BR-103, client 20 Dec: "some customers buy an item at a set price. Whoever in the company sells
-- to that customer should get that price by default, and can then edit it on the sale. The price is locked for the
-- customer for a period.")
--
-- One row is one customer's price for one item and unit, from a date and (optionally) to a date. For any one date a
-- customer, item and unit has at most one price: the server refuses an overlapping period. A sales line takes, on the
-- document's date: this price, else the customer's price list, else the item's selling price. Ending a price sets its
-- last day; a price is never rewritten silently: every change is kept in customer_price_history.
--
-- Additive: two new tables. Nothing existing changes.
CREATE TABLE customer_price (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  customer_id text NOT NULL,
  sku         text NOT NULL,
  uom         text NOT NULL,
  price       numeric(18,4) NOT NULL CHECK (price > 0),
  currency    text NOT NULL,
  valid_from  date NOT NULL,
  valid_to    date,
  note        text NOT NULL DEFAULT '',
  set_by      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
CREATE INDEX customer_price_lookup ON customer_price (company_id, customer_id, sku, valid_from);
CREATE INDEX customer_price_ending ON customer_price (company_id, valid_to) WHERE valid_to IS NOT NULL;
ALTER TABLE customer_price ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON customer_price USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- what changed, from what to what, by whom and when: set, changed, ended, removed, imported
CREATE TABLE customer_price_history (
  id          bigserial PRIMARY KEY,
  company_id  text NOT NULL REFERENCES company(id),
  price_id    text NOT NULL,
  action      text NOT NULL,
  old_price   numeric(18,4),
  new_price   numeric(18,4),
  before      jsonb,
  after       jsonb,
  user_id     text,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_price_history_of ON customer_price_history (company_id, price_id, at);
ALTER TABLE customer_price_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON customer_price_history USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
