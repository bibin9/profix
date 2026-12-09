-- Factory reset (for test companies): an Owner clears every transaction and the masters that go with them from
-- their own company, after a backup of everything is kept here. The server only offers it where FACTORY_RESET
-- allows it (src/routes/factoryreset.ts); production keeps it off.
--
-- Kept: the company and its settings, branches, warehouses, users, roles, sign-ins, the chart of accounts and bank
-- accounts, tax codes, units, list values, e-invoicing / corporate tax / Tally settings, lead routing, POS tills,
-- and the audit trail (append-only, so the reset itself is recorded in it).
-- Cleared: every other table that carries company_id, for this company only.

CREATE TABLE company_backup (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  kind        text NOT NULL DEFAULT 'factory_reset',
  taken_at    timestamptz NOT NULL DEFAULT now(),
  taken_by    text,
  row_counts  jsonb NOT NULL,
  data        jsonb NOT NULL,
  PRIMARY KEY (company_id, id)
);
ALTER TABLE company_backup ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON company_backup USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The tables a factory reset keeps (setup, not business data).
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal']::text[]
$$;

-- The tables a factory reset clears: every other table with a company_id column.
CREATE OR REPLACE FUNCTION factory_reset_tables() RETURNS SETOF text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT c.relname::text
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r'
     AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped)
     AND c.relname <> ALL (factory_reset_kept())
   ORDER BY 1
$$;

-- Rows per table that a reset would clear, for the confirmation screen. Owner of an active session only.
CREATE OR REPLACE FUNCTION factory_reset_preview(p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE cid text; t text; n bigint; out jsonb := '{}'::jsonb;
BEGIN
  SELECT s.company_id INTO cid
    FROM session s JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
   WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND u.role_id = 'owner';
  IF cid IS NULL THEN RAISE EXCEPTION 'Only an Owner can reset the company.' USING ERRCODE = '42501'; END IF;
  FOR t IN SELECT factory_reset_tables() LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE company_id = $1', t) INTO n USING cid;
    IF n > 0 THEN out := out || jsonb_build_object(t, n); END IF;
  END LOOP;
  RETURN out;
END $$;

-- The reset itself, in one transaction: check the Owner and the typed company name, keep a backup of every row the
-- company has (kept tables too), then clear. Append-only guards are switched off for the moment of the delete only;
-- the tables are locked meanwhile, so no other request can write to them, and the guards are back on before commit.
CREATE OR REPLACE FUNCTION factory_reset(p_token_hash text, p_confirm_name text, p_backup_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid text; uid text; cname text; t text; n bigint; rows jsonb; counts jsonb := '{}'::jsonb; data jsonb := '{}'::jsonb;
  todo text[]; left_over text[]; pass int := 0; deleted jsonb := '{}'::jsonb;
BEGIN
  SELECT s.company_id, s.user_id, c.name INTO cid, uid, cname
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
   WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND u.role_id = 'owner';
  IF cid IS NULL THEN RAISE EXCEPTION 'Only an Owner can reset the company.' USING ERRCODE = '42501'; END IF;
  IF lower(btrim(coalesce(p_confirm_name, ''))) <> lower(btrim(cname)) THEN
    RAISE EXCEPTION 'Type the company name exactly as shown to confirm.' USING ERRCODE = '22023';
  END IF;

  todo := ARRAY(SELECT factory_reset_tables());
  -- lock everything first (one statement), so a busy server fails fast instead of deadlocking
  SET LOCAL lock_timeout = '15s';
  EXECUTE 'LOCK TABLE ' || (SELECT string_agg(quote_ident(x), ', ') FROM unnest(todo) x) || ' IN ACCESS EXCLUSIVE MODE';

  -- the backup: every table with company_id, kept ones included, plus the company row
  FOR t IN SELECT c.relname::text FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
            WHERE ns.nspname = 'public' AND c.relkind = 'r' AND c.relname NOT IN ('company_backup', 'session')
              AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped)
            ORDER BY 1 LOOP
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM %I x WHERE company_id = $1', t) INTO rows USING cid;
    IF jsonb_array_length(rows) > 0 THEN
      data := data || jsonb_build_object(t, rows);
      counts := counts || jsonb_build_object(t, jsonb_array_length(rows));
    END IF;
  END LOOP;
  data := data || jsonb_build_object('company', (SELECT jsonb_agg(to_jsonb(c)) FROM company c WHERE c.id = cid));
  INSERT INTO company_backup (company_id, id, taken_by, row_counts, data) VALUES (cid, p_backup_id, uid, counts, data);

  FOREACH t IN ARRAY todo LOOP EXECUTE format('ALTER TABLE %I DISABLE TRIGGER USER', t); END LOOP;
  -- delete until nothing is left: a table still referenced by another is retried after that one is cleared
  LOOP
    pass := pass + 1;
    left_over := ARRAY[]::text[];
    FOREACH t IN ARRAY todo LOOP
      BEGIN
        EXECUTE format('DELETE FROM %I WHERE company_id = $1', t) USING cid;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN deleted := deleted || jsonb_build_object(t, coalesce((deleted->>t)::bigint, 0) + n); END IF;
      EXCEPTION WHEN foreign_key_violation THEN
        left_over := left_over || t;
      END;
    END LOOP;
    EXIT WHEN cardinality(left_over) = 0;
    IF pass > 40 OR cardinality(left_over) = cardinality(todo) THEN
      RAISE EXCEPTION 'Factory reset could not clear: %', array_to_string(left_over, ', ');
    END IF;
    todo := left_over;
  END LOOP;
  FOR t IN SELECT factory_reset_tables() LOOP EXECUTE format('ALTER TABLE %I ENABLE TRIGGER USER', t); END LOOP;

  -- the books start again: no closed period
  UPDATE company SET books_closed_through = NULL, version = version + 1 WHERE id = cid;
  INSERT INTO audit_log (company_id, user_id, action, entity, entity_id, before, after)
    VALUES (cid, uid, 'factory_reset', 'company', cid, counts, jsonb_build_object('backup', p_backup_id, 'deleted', deleted));
  RETURN jsonb_build_object('backupId', p_backup_id, 'deleted', deleted);
END $$;
