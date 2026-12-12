-- Undo of migration 098 (item pictures). Run by hand, as the database owner, only to take item pictures out again.
-- Every uploaded picture is deleted with the table. Deploy the application version from before item pictures first.
BEGIN;
ALTER TABLE company DROP COLUMN IF EXISTS item_pictures_in_reports;
DROP TABLE IF EXISTS item_picture;
DELETE FROM schema_migration WHERE name LIKE '098_item_pictures%';
COMMIT;
