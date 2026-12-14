-- Compound units on every buying and selling line (UAT 14 Dec): a line keeps the unit it was entered in (40 CTN) or that
-- it was entered in mixed units (2 CTN 10 PKT), so the saved document, its view and its print show the quantity the way
-- it was typed, with the stock-unit total underneath.
--
-- The quantity on every line stays in the item's stock unit, as before, and so do prices, stock moves and postings.
-- Only how the quantity was entered is kept beside it, the same way purchase lines already keep uom and uom_factor
-- (migration 082).
--
-- Additive only: new columns with defaults. Existing lines read exactly as before (the stock unit, a factor of 1, not mixed).

-- Sales: enquiries, quotations and orders, and invoices
ALTER TABLE enquiry_line       ADD COLUMN IF NOT EXISTS uom text;
ALTER TABLE enquiry_line       ADD COLUMN IF NOT EXISTS uom_factor numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0);
ALTER TABLE enquiry_line       ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;
ALTER TABLE sales_line         ADD COLUMN IF NOT EXISTS uom text;
ALTER TABLE sales_line         ADD COLUMN IF NOT EXISTS uom_factor numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0);
ALTER TABLE sales_line         ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;
ALTER TABLE sales_invoice_line ADD COLUMN IF NOT EXISTS uom text;
ALTER TABLE sales_invoice_line ADD COLUMN IF NOT EXISTS uom_factor numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0);
ALTER TABLE sales_invoice_line ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;

-- Purchases: orders, receipts and bills already keep a single unit; now also mixed units
ALTER TABLE purchase_order_line ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;
ALTER TABLE goods_receipt_line  ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;
ALTER TABLE purchase_bill_line  ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;
