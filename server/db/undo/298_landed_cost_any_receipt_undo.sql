-- Undo of migration 298 (landed costs on receipts of several orders or none). Run by hand, as the database owner, only to
-- take the change out again. Deploy the application version from before it first. It stops, changing nothing, once a landed
-- cost was posted on a receipt the older version could not hold (several orders, or none).
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM landed_voucher WHERE po_id IS NULL) OR EXISTS (SELECT 1 FROM landed_voucher_alloc a JOIN landed_voucher v ON v.company_id = a.company_id AND v.id = a.voucher_id
       WHERE a.po_line_no IS NULL OR a.po_id IS DISTINCT FROM v.po_id) THEN
    RAISE EXCEPTION 'Landed costs are already posted on receipts of several orders or without one. This change cannot be undone.';
  END IF;
END $$;
ALTER TABLE landed_voucher_alloc DROP CONSTRAINT IF EXISTS landed_voucher_alloc_line;
DROP INDEX IF EXISTS landed_voucher_alloc_order_line;
DROP INDEX IF EXISTS landed_voucher_alloc_own_line;
ALTER TABLE landed_voucher_alloc ALTER COLUMN po_line_no SET NOT NULL;
ALTER TABLE landed_voucher_alloc DROP COLUMN IF EXISTS line_no;
ALTER TABLE landed_voucher_alloc DROP COLUMN IF EXISTS po_id;
ALTER TABLE landed_voucher_alloc ADD PRIMARY KEY (company_id, voucher_id, po_line_no);
ALTER TABLE landed_voucher ALTER COLUMN po_id SET NOT NULL;
DELETE FROM schema_migration WHERE name = '298_landed_cost_any_receipt.sql';
COMMIT;
