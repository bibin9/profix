-- Documents by role (16 Dec, owner's ask for the client demo: "role wise"). A role may be set to see only the sales
-- invoices and purchase bills posted by users who have that same role. Every existing role keeps seeing every document.
ALTER TABLE role ADD COLUMN IF NOT EXISTS role_docs_only boolean NOT NULL DEFAULT false;

-- The session carries the setting too, still in one read per request.
DROP FUNCTION IF EXISTS auth_session(text);
CREATE FUNCTION auth_session(p_token_hash text)
RETURNS TABLE (company_id text, user_id text, name text, email text, role_id text, perms jsonb, all_branches boolean, branches text[], must_change_pw boolean, username text, role_name text, role_docs_only boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.company_id, s.user_id, u.name, u.email, u.role_id, r.perms, u.all_branches,
         (SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branch ub WHERE ub.company_id = u.company_id AND ub.user_id = u.id),
         u.must_change_pw, u.username, r.name, r.role_docs_only
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
    JOIN role r ON r.company_id = u.company_id AND r.id = u.role_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
$$;
