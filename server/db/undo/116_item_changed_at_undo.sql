-- Undo of migration 116 (when each item last changed). Run by hand, as the database owner. Safe at any time: the screens
-- then read the whole item list again after each save, as before. Deploy the application version from before it first.
BEGIN;
DROP TRIGGER IF EXISTS item_touch_picture ON item_picture;
DROP TRIGGER IF EXISTS item_touch_unit ON item_unit;
DROP TRIGGER IF EXISTS item_touch ON item;
DROP FUNCTION IF EXISTS item_touch_from();
DROP FUNCTION IF EXISTS item_touch();
DROP INDEX IF EXISTS item_changed_at;
ALTER TABLE item DROP COLUMN IF EXISTS changed_at;
DELETE FROM schema_migration WHERE name LIKE '116_item_changed_at%';
COMMIT;
