-- Factory reset clears the item categories and subcategories too (22 Dec). The category tree (item_cat) was cleared, but
-- its first two levels are also values on the item_category and item_group lists, which were kept, and the tree was filled
-- from them again the next time it was opened. Every other list (brands, cities, currencies and so on) is kept as before.
-- Both functions are those of migration 070 with only that added.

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
  -- categories and subcategories on the lists; one that is in the category tree too is counted once, there
  SELECT count(*) INTO n FROM list_value v
   WHERE v.company_id = cid AND v.list IN ('item_category', 'item_group')
     AND NOT EXISTS (SELECT 1 FROM item_cat c WHERE c.company_id = cid AND c.list_code = v.code AND (c.parent_id IS NULL) = (v.list = 'item_category'));
  IF n > 0 THEN out := out || jsonb_build_object('item_category_list', n); END IF;
  RETURN out;
END $$;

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
  EXECUTE 'LOCK TABLE ' || (SELECT string_agg(quote_ident(x), ', ') FROM unnest(todo || 'list_value'::text) x) || ' IN ACCESS EXCLUSIVE MODE';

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
  -- the categories and subcategories on the lists go with the items; left there, the category tree is filled from them again
  DELETE FROM list_value WHERE company_id = cid AND list IN ('item_category', 'item_group');
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN deleted := deleted || jsonb_build_object('item_category_list', n); END IF;
  FOR t IN SELECT factory_reset_tables() LOOP EXECUTE format('ALTER TABLE %I ENABLE TRIGGER USER', t); END LOOP;

  -- the books start again: no closed period
  UPDATE company SET books_closed_through = NULL, version = version + 1 WHERE id = cid;
  INSERT INTO audit_log (company_id, user_id, action, entity, entity_id, before, after)
    VALUES (cid, uid, 'factory_reset', 'company', cid, counts, jsonb_build_object('backup', p_backup_id, 'deleted', deleted));
  RETURN jsonb_build_object('backupId', p_backup_id, 'deleted', deleted);
END $$;
