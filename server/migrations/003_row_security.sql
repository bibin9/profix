-- Row-level security: the database itself keeps each company's rows apart.
-- The API connects as a role that does not own the tables (see db/grants.sql), and every
-- request runs in a transaction with app.company_id set from the signed-in session.
-- Pattern adapted from SuperFixERP (db/migrations/001_platform.sql).

CREATE OR REPLACE FUNCTION app_company_id() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.company_id', true), '')
$$;

CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

ALTER TABLE company ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON company USING (id = app_company_id()) WITH CHECK (id = app_company_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branch','warehouse','role','app_user','user_branch','session','doc_series','audit_log',
                           'uom','tax_code','account','item','item_unit','item_barcode','party']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- Sign-in happens before the company is known: this function finds the user by email.
-- It runs with the owner's rights and returns only what the sign-in check needs.
CREATE OR REPLACE FUNCTION auth_find_user(p_email text)
RETURNS TABLE (company_id text, user_id text, password_hash text, locked_until timestamptz, active boolean, must_change_pw boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.company_id, u.id, u.password_hash, u.locked_until, u.active AND c.active, u.must_change_pw
    FROM app_user u JOIN company c ON c.id = u.company_id
   WHERE lower(u.email) = lower(p_email)
$$;

-- Resolve a session cookie (its SHA-256) to the user, role and branches, before the company is known.
CREATE OR REPLACE FUNCTION auth_session(p_token_hash text)
RETURNS TABLE (company_id text, user_id text, name text, email text, role_id text, perms jsonb, all_branches boolean, branches text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.company_id, s.user_id, u.name, u.email, u.role_id, r.perms, u.all_branches,
         (SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branch ub WHERE ub.company_id = u.company_id AND ub.user_id = u.id)
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
    JOIN role r ON r.company_id = u.company_id AND r.id = u.role_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
$$;

CREATE OR REPLACE FUNCTION auth_end_session(p_token_hash text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM session WHERE token_hash = p_token_hash
$$;
