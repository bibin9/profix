-- Undo of 155_customer_groups.sql: the customer groups and who is in them are lost; customers' own prices and discounts stay.
-- Run by hand, as the database owner, after deploying the application version from before it.
BEGIN;
ALTER TABLE party DROP CONSTRAINT IF EXISTS party_customer_group_fk;
DROP INDEX IF EXISTS party_customer_group;
ALTER TABLE party DROP COLUMN IF EXISTS customer_group_id;
DROP TABLE IF EXISTS customer_group;
DELETE FROM schema_migration WHERE name = '155_customer_groups.sql';
COMMIT;
