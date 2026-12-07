-- Sign in with a short username (such as "admin") as well as an email.
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS username text;
CREATE UNIQUE INDEX IF NOT EXISTS app_user_username ON app_user (lower(username)) WHERE username IS NOT NULL;

-- The sample company's admin signs in as "admin".
UPDATE app_user SET username = 'admin'
 WHERE company_id = 'marwa' AND id = 'u-admin' AND username IS NULL
   AND NOT EXISTS (SELECT 1 FROM app_user WHERE lower(username) = 'admin');

-- Sign-in: every row of this email or username, the company used last first.
CREATE OR REPLACE FUNCTION auth_find_user(p_email text)
RETURNS TABLE (company_id text, user_id text, password_hash text, locked_until timestamptz, active boolean, must_change_pw boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.company_id, u.id, u.password_hash, u.locked_until, u.active AND c.active, u.must_change_pw
    FROM app_user u JOIN company c ON c.id = u.company_id
   WHERE lower(u.email) = lower(p_email) OR lower(u.username) = lower(p_email)
   ORDER BY (u.active AND c.active) DESC, u.last_login_at DESC NULLS LAST, u.created_at, u.company_id
$$;
