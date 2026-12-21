-- Undo of migration 147 (sales history imported from Tally). Run by hand, as the database owner, only to take the change
-- out again. Deploy the application version from before it first: the newer code reads this table. The imported Tally
-- sales history is lost (the Tally file can be imported again later); nothing else is touched.
BEGIN;
DROP TABLE IF EXISTS sales_history;
DELETE FROM schema_migration WHERE name = '147_sales_history.sql';
COMMIT;
