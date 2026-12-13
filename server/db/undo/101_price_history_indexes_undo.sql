-- Undo of migration 101 (price history indexes). Run by hand, as the database owner. Only lookup indexes are dropped:
-- no data is lost, and price history keeps working, only slower.
BEGIN;
DROP INDEX IF EXISTS sales_invoice_line_sku;
DROP INDEX IF EXISTS purchase_order_line_sku;
DROP INDEX IF EXISTS purchase_bill_line_sku;
DELETE FROM schema_migration WHERE name LIKE '101_price_history%';
COMMIT;
