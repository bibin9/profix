-- Undo of migration 296 (a customer's allowed currencies). Run by hand, as the database owner, only to take the change out
-- again. Deploy the application version from before it first: the newer code reads it. The lists picked on customers are lost.
BEGIN;
ALTER TABLE party DROP COLUMN IF EXISTS allowed_currencies;
DELETE FROM schema_migration WHERE name = '296_customer_currencies.sql';
COMMIT;
