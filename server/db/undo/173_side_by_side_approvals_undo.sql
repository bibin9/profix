-- Undo of 173_side_by_side_approvals.sql. Run by hand, as the database owner, after deploying the application version from before it.
-- It refuses while a setup in force or waiting asks approvals at the same time, or a document waits at such a step, because the
-- older version would not hold them: change the setup and finish those approvals first.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM process_version WHERE status IN ('published','draft') AND jsonb_path_exists(definition, '$.approvals[*].levels[*].with'))
     OR EXISTS (SELECT 1 FROM approval_request WHERE status = 'pending' AND jsonb_path_exists(rule, '$.levels[*].with'))
  THEN RAISE EXCEPTION 'a setup or a waiting document still asks approvals at the same time: change or finish them first'; END IF;
END $$;
ALTER TABLE approval_request DROP COLUMN IF EXISTS sides;
DELETE FROM schema_migration WHERE name = '173_side_by_side_approvals.sql';
COMMIT;
