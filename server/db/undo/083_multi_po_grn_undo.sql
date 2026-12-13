-- Undo of migration 083 (several orders on one goods receipt). Run by hand, as the database owner, only after the
-- application version from before it is deployed. Refused while any receipt combines more than one order.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM goods_receipt g JOIN goods_receipt_line gl ON gl.company_id=g.company_id AND gl.receipt_id=g.id
              WHERE gl.po_id IS NOT NULL AND gl.po_id IS DISTINCT FROM g.po_id) THEN
    RAISE EXCEPTION 'Some goods receipts combine several orders; they cannot be taken back to one order each.';
  END IF;
END $$;
DROP VIEW IF EXISTS goods_receipt_order;
DROP INDEX IF EXISTS goods_receipt_line_order;
ALTER TABLE goods_receipt_line DROP CONSTRAINT IF EXISTS goods_receipt_line_po_named;
DROP INDEX IF EXISTS goods_receipt_line_po;
CREATE UNIQUE INDEX goods_receipt_line_po ON goods_receipt_line (company_id, receipt_id, po_line_no) WHERE po_line_no IS NOT NULL;
ALTER TABLE goods_receipt_line DROP COLUMN po_id;
DELETE FROM schema_migration WHERE name LIKE '083_multi_po_grn%';
COMMIT;
