-- Undo of 156_group_prices.sql: the prices set for customer groups are lost; customers' own prices stay. Run before the undo of 155.
-- Run by hand, as the database owner, after deploying the application version from before it.
BEGIN;
DELETE FROM customer_price WHERE customer_group_id IS NOT NULL;
DROP INDEX IF EXISTS customer_price_group;
ALTER TABLE customer_price DROP CONSTRAINT IF EXISTS customer_price_for_one;
ALTER TABLE customer_price DROP COLUMN IF EXISTS customer_group_id;
ALTER TABLE customer_price ALTER COLUMN customer_id SET NOT NULL;
DELETE FROM schema_migration WHERE name = '156_group_prices.sql';
COMMIT;
