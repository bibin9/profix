-- 25 Dec 2026 (client): every document line keeps its own item description. Blank = the item master's description is
-- shown, so nothing already saved changes. Quotations, orders, invoices, purchase orders, bills and receipts have it already.
ALTER TABLE enquiry_line          ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE deal_line             ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE transfer_line         ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE stock_adjustment_line ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE delivery_note_line    ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE credit_note_line      ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE purchase_return_line  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE material_request_line ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
ALTER TABLE rfq_line              ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
-- A price typed with tax is kept without it to 4 decimals (10.00 with 5% = 9.5238), on price lists as on documents.
-- compat: widening only (numeric(14,2) to numeric(18,4)): every stored price keeps its exact value, no view or index reads it.
ALTER TABLE price_list_price ALTER COLUMN price TYPE numeric(18,4);
