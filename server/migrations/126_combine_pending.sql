-- Combine pending documents of one party (14 Dec): one supplier bill for goods received on several purchase orders of
-- the same supplier, and one sales order made from several quotations of the same customer.
--
-- Additive only. purchase_bill_line.po_id names the order a line bills; it stays NULL on every bill saved before this
-- and on bills of one order, where the bill's own po_id is the line's order (readers use COALESCE(l.po_id, b.po_id)).
-- quotation.merged_into_so is the sales order a quotation went into together with others; the order's own
-- quotation_id still names the first one, as before.
ALTER TABLE purchase_bill_line ADD COLUMN IF NOT EXISTS po_id text;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS merged_into_so text;
CREATE INDEX IF NOT EXISTS purchase_bill_line_po ON purchase_bill_line (company_id, po_id) WHERE po_id IS NOT NULL;
