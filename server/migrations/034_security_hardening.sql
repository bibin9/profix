-- Security review 8 Dec (A5): the session lookup also says whether the starting password must still be changed, so the
-- API can refuse everything else until it is (one query per request, as before).
DROP FUNCTION IF EXISTS auth_session(text);
CREATE FUNCTION auth_session(p_token_hash text)
RETURNS TABLE (company_id text, user_id text, name text, email text, role_id text, perms jsonb, all_branches boolean, branches text[], must_change_pw boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.company_id, s.user_id, u.name, u.email, u.role_id, r.perms, u.all_branches,
         (SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branch ub WHERE ub.company_id = u.company_id AND ub.user_id = u.id),
         u.must_change_pw
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
    JOIN role r ON r.company_id = u.company_id AND r.id = u.role_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
$$;

-- Security review 8 Dec (A11): someone who manages users can give a person who forgot their password a new starting
-- one. One person keeps one password across the group, so it is set on their rows in every company of the group,
-- they must change it at the next sign-in, and every session they had ends. Who may do it is checked by the API; this
-- only refuses an Owner's row anywhere in the group unless the caller is an Owner.
CREATE OR REPLACE FUNCTION auth_admin_reset_password(p_company text, p_user text, p_hash text, p_by_owner boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; v_email text; v_group text;
BEGIN
  SELECT lower(u.email), c.group_id INTO v_email, v_group
    FROM app_user u JOIN company c ON c.id = u.company_id WHERE u.company_id = p_company AND u.id = p_user;
  IF v_email IS NULL THEN RETURN 0; END IF;
  IF NOT p_by_owner AND EXISTS (SELECT 1 FROM app_user u JOIN company c ON c.id = u.company_id
       WHERE lower(u.email) = v_email AND (u.company_id = p_company OR c.group_id = v_group) AND u.role_id = 'owner') THEN
    RAISE EXCEPTION 'owner_row' USING ERRCODE = 'P0001';
  END IF;
  UPDATE app_user u SET password_hash = p_hash, must_change_pw = true, failed_logins = 0, locked_until = NULL
   WHERE lower(u.email) = v_email
     AND (u.company_id = p_company OR u.company_id IN (SELECT id FROM company WHERE group_id = v_group));
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM session s USING app_user u
   WHERE u.company_id = s.company_id AND u.id = s.user_id AND lower(u.email) = v_email
     AND (u.company_id = p_company OR u.company_id IN (SELECT id FROM company WHERE group_id = v_group));
  RETURN n;
END $$;
