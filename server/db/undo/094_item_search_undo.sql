-- Undo of migration 094 (item search text for the item picker). Run by hand, as the database owner, only to take the
-- server-side item search out again. No item, barcode or category is changed: only the search column, its triggers and
-- indexes go. Deploy the application version from before the item picker first: the newer code reads search_doc.
BEGIN;
DROP TRIGGER IF EXISTS item_search_fill ON item;
DROP TRIGGER IF EXISTS item_search_barcode ON item_barcode;
DROP TRIGGER IF EXISTS item_search_cat ON item_cat;
DROP FUNCTION IF EXISTS item_search_fill(), item_search_barcode(), item_search_cat();
DROP INDEX IF EXISTS item_search_trgm;
DROP INDEX IF EXISTS item_brand_lower;
ALTER TABLE item DROP COLUMN IF EXISTS search_doc;
DROP FUNCTION IF EXISTS item_search_text(item);
DELETE FROM schema_migration WHERE name LIKE '094_item_search%';
COMMIT;
