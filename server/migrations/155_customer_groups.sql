-- 22 Dec: customer groups for pricing. A group has a name, a discount % and a price list; every customer in it gets them on
-- new sales lines, unless the customer has their own. Price: the customer's own fixed price (144), their own price list, the
-- group's price list, the item's selling price. Discount: the customer's own default discount (145), else the group's.
-- A customer is in one group at most.
--
-- Additive: one new table and one new empty column on party. Nothing stored is changed or removed.
CREATE TABLE customer_group (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  name          text NOT NULL,
  note          text NOT NULL DEFAULT '',
  discount      numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount < 100),
  price_list_id text,
  version       integer NOT NULL DEFAULT 1,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, price_list_id) REFERENCES price_list(company_id, id)
);
CREATE UNIQUE INDEX customer_group_name ON customer_group (company_id, lower(name));
ALTER TABLE customer_group ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON customer_group USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE party ADD COLUMN IF NOT EXISTS customer_group_id text;
ALTER TABLE party ADD CONSTRAINT party_customer_group_fk FOREIGN KEY (company_id, customer_group_id) REFERENCES customer_group(company_id, id);
CREATE INDEX party_customer_group ON party (company_id, customer_group_id) WHERE customer_group_id IS NOT NULL;
