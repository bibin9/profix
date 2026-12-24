-- Which tables a transaction changed (server/src/changes.ts): after a save the screens read again only the lists made from
-- a table that changed, instead of every list of the company. One row per table and transaction, kept for two days.
-- "company" is empty for a change that no one company is set for (creating a company, signing in), which counts for all.
CREATE TABLE change_log (
  xid     xid8 NOT NULL,
  company text NOT NULL,
  tbl     text NOT NULL,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX change_log_company ON change_log (company, xid);
CREATE INDEX change_log_at ON change_log (at);
ALTER TABLE change_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY change_log_read ON change_log FOR SELECT USING (company = app_company_id() OR company = '');

-- Runs with the owner's rights, so the application can add notes only by changing a table. A table already noted in this
-- transaction is not noted again: the setting below is undone with the transaction (and with a savepoint, like the note).
CREATE FUNCTION note_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE noted text := COALESCE(current_setting('app.noted', true), '');
        co text := CASE WHEN TG_TABLE_NAME IN ('company', 'app_user') THEN '' ELSE COALESCE(current_setting('app.company_id', true), '') END;
        mark text := co || '/' || TG_TABLE_NAME || ',';
BEGIN
  IF position(',' || mark IN ',' || noted) = 0 THEN
    INSERT INTO change_log (xid, company, tbl) VALUES (pg_current_xact_id(), co, TG_TABLE_NAME);
    PERFORM set_config('app.noted', noted || mark, true);
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION change_log_trim() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS
$$ DELETE FROM change_log WHERE at < now() - interval '2 days' $$;
