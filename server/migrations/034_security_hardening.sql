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
