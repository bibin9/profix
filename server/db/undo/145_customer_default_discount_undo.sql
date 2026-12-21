-- Undo of migration 145 (customer default discount %). Run by hand, as the database owner, only to take the change out
-- again. Deploy the application version from before it first: the newer code reads it. The default discounts typed in are lost.
BEGIN;
ALTER TABLE party DROP COLUMN IF EXISTS default_discount;
DELETE FROM schema_migration WHERE name = '145_customer_default_discount.sql';
COMMIT;
