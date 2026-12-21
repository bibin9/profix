-- Undo of migration 143 (customer special rates and default discount %). Run by hand, as the database owner, only to take
-- the change out again. Deploy the application version from before it first: the newer code reads these. The special rates
-- and default discounts typed in are lost.
BEGIN;
DROP TABLE IF EXISTS customer_rate;
ALTER TABLE party DROP COLUMN IF EXISTS default_discount;
DELETE FROM schema_migration WHERE name = '144_customer_rates_discount.sql';
COMMIT;
