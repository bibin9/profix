-- Undo of migration 130 (CT registration number and trade licence expiry on customers and suppliers). Run by hand, as the
-- database owner, only to take the change out again. Deploy the application version from before it first: the newer
-- code reads these columns. The numbers and dates typed into them are lost.
BEGIN;
ALTER TABLE party DROP COLUMN IF EXISTS ct_no, DROP COLUMN IF EXISTS trade_licence_expiry;
DELETE FROM schema_migration WHERE name = '130_party_ct_licence_expiry.sql';
COMMIT;
