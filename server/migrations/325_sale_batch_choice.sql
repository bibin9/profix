-- 27 Dec 2026 (client): the seller chooses which batch a line is sold from (the soonest to expire is offered first).
-- The choice is kept on the order line, or on the line of an invoice whose goods follow, until the goods go out; the
-- delivery note keeps the batches that did go out. Each is a list of { batchNo, qty, expiryDate }. Empty: no choice was
-- made, and the batch nearest its expiry goes out first, as before.
ALTER TABLE sales_line ADD COLUMN IF NOT EXISTS batch_choice jsonb;
ALTER TABLE sales_invoice_line ADD COLUMN IF NOT EXISTS batch_choice jsonb;
ALTER TABLE delivery_note_line ADD COLUMN IF NOT EXISTS batches jsonb;
