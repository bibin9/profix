-- Undo of migration 082 (purchase discounts and line units). Run by hand, as the database owner, only after the
-- application version from before it is deployed. Discounts already given stay inside each line's net amount and
-- postings; only the split (line, document) and the unit chosen are dropped.
BEGIN;
ALTER TABLE purchase_order_line DROP COLUMN IF EXISTS net_unit;
ALTER TABLE purchase_order_line DROP COLUMN IF EXISTS discount_pct, DROP COLUMN IF EXISTS line_discount, DROP COLUMN IF EXISTS doc_discount, DROP COLUMN IF EXISTS uom, DROP COLUMN IF EXISTS uom_factor;
ALTER TABLE purchase_order DROP COLUMN IF EXISTS doc_discount;
ALTER TABLE goods_receipt_line DROP COLUMN IF EXISTS uom, DROP COLUMN IF EXISTS uom_factor;
ALTER TABLE purchase_bill_line DROP COLUMN IF EXISTS discount_pct, DROP COLUMN IF EXISTS line_discount, DROP COLUMN IF EXISTS doc_discount, DROP COLUMN IF EXISTS uom, DROP COLUMN IF EXISTS uom_factor;
ALTER TABLE purchase_bill DROP COLUMN IF EXISTS doc_discount;
DELETE FROM schema_migration WHERE name LIKE '082_purchase_discounts_units%';
COMMIT;
