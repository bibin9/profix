-- 22 Dec: a fixed price for a whole customer group, for a period. A row of customer_price (144) is now one customer's price or one
-- customer group's price (155), never both. A sales line takes, on the document's date: the customer's own fixed price, their own
-- price list, their group's fixed price, their group's price list, the item's selling price.
--
-- Additive: one new empty column and a check; customer_id may be empty on the new rows only. Every stored price stays as it is.
ALTER TABLE customer_price ADD COLUMN customer_group_id text;
ALTER TABLE customer_price ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE customer_price ADD CONSTRAINT customer_price_for_one CHECK ((customer_id IS NULL) <> (customer_group_id IS NULL));
ALTER TABLE customer_price ADD CONSTRAINT customer_price_group_fk FOREIGN KEY (company_id, customer_group_id) REFERENCES customer_group(company_id, id);
CREATE INDEX customer_price_group ON customer_price (company_id, customer_group_id, sku, valid_from) WHERE customer_group_id IS NOT NULL;
