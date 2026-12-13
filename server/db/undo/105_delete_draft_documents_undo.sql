-- Undo of migration 105 (draft purchase orders and transfers deletable). Run by hand, as the database owner, only after
-- the application version from before it is deployed. Documents already deleted stay deleted (each is in the audit log).
BEGIN;
DROP FUNCTION IF EXISTS delete_draft_document(text, text);
DELETE FROM schema_migration WHERE name LIKE '105_delete_draft_documents%';
COMMIT;
