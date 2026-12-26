-- 26 Dec 2026 (client): landed costs go on a receipt of several purchase orders, and on one without an order, too.
-- The voucher's order is empty when the receipt has none. Each spread line says which order it is for (two orders can both
-- have a line 1), or its own line number on the receipt when it is on no order. Vouchers already posted keep their values.
ALTER TABLE landed_voucher ALTER COLUMN po_id DROP NOT NULL;
ALTER TABLE landed_voucher_alloc ADD COLUMN IF NOT EXISTS po_id text;
ALTER TABLE landed_voucher_alloc ADD COLUMN IF NOT EXISTS line_no integer;
ALTER TABLE landed_voucher_alloc DISABLE TRIGGER landed_voucher_alloc_append_only;
UPDATE landed_voucher_alloc a SET po_id = v.po_id FROM landed_voucher v WHERE v.company_id = a.company_id AND v.id = a.voucher_id AND a.po_id IS NULL;
ALTER TABLE landed_voucher_alloc ENABLE TRIGGER landed_voucher_alloc_append_only;
-- one row per receipt line: the old key held only the order's line number
ALTER TABLE landed_voucher_alloc DROP CONSTRAINT IF EXISTS landed_voucher_alloc_pkey;
ALTER TABLE landed_voucher_alloc ALTER COLUMN po_line_no DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS landed_voucher_alloc_order_line ON landed_voucher_alloc (company_id, voucher_id, po_id, po_line_no) WHERE po_line_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS landed_voucher_alloc_own_line ON landed_voucher_alloc (company_id, voucher_id, line_no) WHERE line_no IS NOT NULL;
ALTER TABLE landed_voucher_alloc ADD CONSTRAINT landed_voucher_alloc_line CHECK (po_line_no IS NOT NULL OR line_no IS NOT NULL);
