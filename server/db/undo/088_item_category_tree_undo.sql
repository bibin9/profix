-- Undo of migration 088 (item category tree and attributes). Run by hand, as the database owner, only to take the
-- catalogue out again. Stock categories, stock groups, brands and every item stay as they are: the tree only ever
-- filled them in. Deploy the application version from before the item catalogue first: the newer code reads these tables.
BEGIN;
ALTER TABLE item DROP CONSTRAINT IF EXISTS item_cat_fk;
DROP INDEX IF EXISTS item_cat_items;
ALTER TABLE item DROP COLUMN IF EXISTS cat_id;
ALTER TABLE item DROP COLUMN IF EXISTS spec;
DROP FUNCTION IF EXISTS item_cat_seed(text);
DROP TABLE IF EXISTS item_cat_attr, item_cat;
DELETE FROM schema_migration WHERE name LIKE '088_item_category_tree%';
COMMIT;
