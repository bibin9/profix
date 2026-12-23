-- Workflow Studio 2G: publish a draft at a set date and time.
-- Only adds. A draft with no time set waits for someone to publish it, exactly as before.

-- The time, the note for the version history and who set it. `publish_problem` says why a set time passed without publishing.
ALTER TABLE process_version ADD COLUMN IF NOT EXISTS publish_at timestamptz;
ALTER TABLE process_version ADD COLUMN IF NOT EXISTS publish_by text;
ALTER TABLE process_version ADD COLUMN IF NOT EXISTS publish_problem text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS process_version_due ON process_version (publish_at) WHERE status = 'draft' AND publish_at IS NOT NULL;

-- The companies with a draft whose time has come, for the server's timer (it works on one company at a time after this).
CREATE OR REPLACE FUNCTION process_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM process_version WHERE status = 'draft' AND publish_at <= now()
$$;
