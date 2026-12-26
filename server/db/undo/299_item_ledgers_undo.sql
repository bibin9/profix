-- Undo of migration 299 (an item's own ledger accounts). Run by hand, as the database owner, only to take the change out again.
-- Deploy the application version from before it first. It stops, changing nothing, while an item still has its own account:
-- the older version would post that item to the usual accounts and leave its stock value on the item's own one.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM item WHERE ledgers <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Items still have their own ledger accounts. Set them back to the usual accounts on the items first.';
  END IF;
END $$;
DROP TABLE IF EXISTS item_ledger_change;
ALTER TABLE account DROP COLUMN IF EXISTS item_use;
ALTER TABLE item DROP COLUMN IF EXISTS ledgers;
DELETE FROM schema_migration WHERE name = '299_item_ledgers.sql';
COMMIT;
