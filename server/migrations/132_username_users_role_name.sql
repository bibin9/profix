-- Screen-level access (16 Dec, owner's ask for a client demo user, built like WB ERP's RBAC). A role's perms may now
-- carry screen keys such as "sales:invoices" beside the module keys, each with its own actions; that needs no schema
-- change, since perms is already jsonb. Every existing role keeps its module rights as they are.

-- A user may sign in with a username alone, with no email (same ask). The email stays unique per company when given;
-- a username is unique everywhere (migration 022). Every existing user keeps their email.
ALTER TABLE app_user ALTER COLUMN email DROP NOT NULL;
ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_email_or_username;
ALTER TABLE app_user ADD CONSTRAINT app_user_email_or_username CHECK (email IS NOT NULL OR username IS NOT NULL);

-- The session also carries the username and the role's name, still in one read per request (a user without Settings
-- does not read the role list, so a role made in the company is named from here).
DROP FUNCTION IF EXISTS auth_session(text);
CREATE FUNCTION auth_session(p_token_hash text)
RETURNS TABLE (company_id text, user_id text, name text, email text, role_id text, perms jsonb, all_branches boolean, branches text[], must_change_pw boolean, username text, role_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.company_id, s.user_id, u.name, u.email, u.role_id, r.perms, u.all_branches,
         (SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branch ub WHERE ub.company_id = u.company_id AND ub.user_id = u.id),
         u.must_change_pw, u.username, r.name
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
    JOIN role r ON r.company_id = u.company_id AND r.id = u.role_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
$$;

-- A new starting password for someone who forgot theirs: a person with no email has one row, so only that row changes.
CREATE OR REPLACE FUNCTION auth_admin_reset_password(p_company text, p_user text, p_hash text, p_by_owner boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; v_email text; v_group text; v_found boolean;
BEGIN
  SELECT lower(u.email), c.group_id, true INTO v_email, v_group, v_found
    FROM app_user u JOIN company c ON c.id = u.company_id WHERE u.company_id = p_company AND u.id = p_user;
  IF v_found IS NULL THEN RETURN 0; END IF;
  IF v_email IS NULL THEN
    IF NOT p_by_owner AND EXISTS (SELECT 1 FROM app_user u WHERE u.company_id = p_company AND u.id = p_user AND u.role_id = 'owner') THEN
      RAISE EXCEPTION 'owner_row' USING ERRCODE = 'P0001';
    END IF;
    UPDATE app_user u SET password_hash = p_hash, must_change_pw = true, failed_logins = 0, locked_until = NULL
     WHERE u.company_id = p_company AND u.id = p_user;
    GET DIAGNOSTICS n = ROW_COUNT;
    DELETE FROM session s WHERE s.company_id = p_company AND s.user_id = p_user;
    RETURN n;
  END IF;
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
