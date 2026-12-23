-- Factory reset clears brands, units and lists too (23 Dec): units and compound units, the company's own lists with
-- their values, and every value on the built-in lists that a new company would not have (brands, divisions, item types,
-- customer types, added cities and so on). Kept, because the setup that a reset keeps depends on them or a new company
-- starts with them: currencies, the standard countries, cities, titles and landed cost charges, the cost centres of
-- the head office and of each branch, and the cities of the branches. The unit PCS stays too: projects and service
-- visits make their items in it.
-- The two functions are those of migration 180, and the kept list that of migration 174 (working hours and holidays
-- stay), with only that changed.

CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session','branch','warehouse',
               'role','app_user','user_branch','account','account_group','bank_account','tax_code','uom',
               'list_value','ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings','process_template','process_version','approval_delegate',
               'department_head','approver_group','approver_group_member',
               'work_calendar','work_holiday']::text[]
$$;

-- The list values a reset clears for a company. The standard ones are DEFAULT_LIST_VALUES in server/src/lists.ts.
CREATE OR REPLACE FUNCTION factory_reset_list_values(cid text) RETURNS SETOF list_value LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT v.* FROM list_value v
   WHERE v.company_id = cid AND v.list <> 'currency'
     AND NOT (v.list = 'country' AND v.code IN ('AE','SA','OM','QA','KW','BH','IN','PK','CN','TR','EG','GB','DE','IT','US','JP','KR'))
     AND NOT (v.list = 'city' AND v.code IN ('Dubai','Abu Dhabi','Sharjah','Ajman','Umm Al Quwain','Ras Al Khaimah','Fujairah','Al Ain','Jebel Ali'))
     AND NOT (v.list = 'title' AND v.code IN ('Mr','Mrs','Ms','Miss','Dr','Eng'))
     AND NOT (v.list = 'landed_charge' AND v.code IN ('Freight','Customs duty','Clearing and forwarding','Transport','Insurance','Handling'))
     AND NOT (v.list = 'cost_centre' AND v.code = 'HO')
     AND NOT EXISTS (SELECT 1 FROM branch b WHERE b.company_id = cid
                       AND ((v.list = 'cost_centre' AND v.code = upper(b.code)) OR (v.list = 'city' AND lower(b.city) IN (lower(v.code), lower(v.name)))))
$$;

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
  -- everything else on the lists that goes (brands, own lists and so on)
  SELECT count(*) INTO n FROM factory_reset_list_values(cid) v WHERE v.list NOT IN ('item_category', 'item_group');
  IF n > 0 THEN out := out || jsonb_build_object('list_value', n); END IF;
  SELECT count(*) INTO n FROM uom WHERE company_id = cid AND code <> 'PCS';
  IF n > 0 THEN out := out || jsonb_build_object('uom', n); END IF;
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
  EXECUTE 'LOCK TABLE ' || (SELECT string_agg(quote_ident(x), ', ') FROM unnest(todo || ARRAY['list_value', 'uom']) x) || ' IN ACCESS EXCLUSIVE MODE';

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
  DELETE FROM uom WHERE company_id = cid AND code <> 'PCS';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN deleted := deleted || jsonb_build_object('uom', n); END IF;
  DELETE FROM list_value v USING factory_reset_list_values(cid) g WHERE v.company_id = g.company_id AND v.list = g.list AND v.code = g.code;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN deleted := deleted || jsonb_build_object('list_value', n); END IF;
  FOR t IN SELECT factory_reset_tables() LOOP EXECUTE format('ALTER TABLE %I ENABLE TRIGGER USER', t); END LOOP;

  -- the books start again: no closed period
  UPDATE company SET books_closed_through = NULL, version = version + 1 WHERE id = cid;
  INSERT INTO audit_log (company_id, user_id, action, entity, entity_id, before, after)
    VALUES (cid, uid, 'factory_reset', 'company', cid, counts, jsonb_build_object('backup', p_backup_id, 'deleted', deleted));
  RETURN jsonb_build_object('backupId', p_backup_id, 'deleted', deleted);
END $$;
