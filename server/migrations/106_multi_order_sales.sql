-- BRD v1.2 D14 (answered yes, customer-wise): several open sales orders of one customer can go out on one delivery note,
-- and be billed on one tax invoice, the way several purchase orders of one supplier go on one goods receipt (BR-40).
-- Each line now says which order it belongs to. Rows already posted keep NULL here and still follow their header's
-- order, so nothing that exists changes meaning. Additive only: no row is rewritten.

-- 1. Delivery note lines: the order each line went out against (NULL: the delivery note's own order, as before).
ALTER TABLE delivery_note_line ADD COLUMN so_id text;
ALTER TABLE delivery_note_line ADD CONSTRAINT delivery_note_line_so_fk FOREIGN KEY (company_id, so_id) REFERENCES sales_order(company_id, id);
DROP INDEX delivery_note_line_so;
CREATE UNIQUE INDEX delivery_note_line_so ON delivery_note_line (company_id, delivery_id, COALESCE(so_id, ''), so_line_no) WHERE invoice_line_no IS NULL;
CREATE INDEX delivery_note_line_order ON delivery_note_line (company_id, so_id) WHERE so_id IS NOT NULL;

-- 2. Invoice lines: the order each line bills (NULL: the invoice's own order, as before).
ALTER TABLE sales_invoice_line ADD COLUMN so_id text;
ALTER TABLE sales_invoice_line ADD CONSTRAINT sales_invoice_line_so_fk FOREIGN KEY (company_id, so_id) REFERENCES sales_order(company_id, id);
CREATE INDEX sales_invoice_line_order ON sales_invoice_line (company_id, so_id) WHERE so_id IS NOT NULL;

-- 3. Which delivered goods each invoice line bills: the order too, since one delivery note can now carry line 1 of two orders.
ALTER TABLE delivery_invoice ADD COLUMN so_id text;
ALTER TABLE delivery_invoice DROP CONSTRAINT delivery_invoice_pkey;
CREATE UNIQUE INDEX delivery_invoice_key ON delivery_invoice (company_id, delivery_id, COALESCE(so_id, ''), so_line_no, invoice_id);
CREATE INDEX delivery_invoice_order ON delivery_invoice (company_id, so_id) WHERE so_id IS NOT NULL;
