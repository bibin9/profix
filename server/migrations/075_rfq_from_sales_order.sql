-- Supplier quotes from a sales order (10 Dec): a trading company has no material requests, so a request for quotation
-- can be raised straight from a sales order that is short of stock. The RFQ remembers the order, so the order shows
-- its quotes and stops offering the step once quotes are requested. Additive only: existing RFQs keep so_id empty.
ALTER TABLE rfq ADD COLUMN so_id text;
ALTER TABLE rfq ADD CONSTRAINT rfq_so_fk FOREIGN KEY (company_id, so_id) REFERENCES sales_order(company_id, id);
CREATE INDEX rfq_so_idx ON rfq (company_id, so_id) WHERE so_id IS NOT NULL;
