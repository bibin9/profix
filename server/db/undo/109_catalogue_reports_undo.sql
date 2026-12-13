-- Undo of migration 109 (category and brand reports). Run by hand, as the database owner. Only indexes go; no data is touched.
BEGIN;
DROP INDEX IF EXISTS sales_invoice_date;
DROP INDEX IF EXISTS sales_invoice_line_sku;
DROP INDEX IF EXISTS credit_note_date;
DROP INDEX IF EXISTS credit_note_line_sku;
DELETE FROM schema_migration WHERE name LIKE '109_catalogue_reports%';
COMMIT;
