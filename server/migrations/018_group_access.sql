-- Group of companies with one sign-in (like WB ERP's company memberships): the same person can have a user
-- row in several companies of one group, each with its own role and branches, and switch between them
-- without signing in again. The password is the person's, so it is kept the same on all their rows.
-- An email still belongs to one group only: it cannot sign in to companies of two different groups.

DROP INDEX IF EXISTS app_user_email;
CREATE UNIQUE INDEX app_user_company_email ON app_user (company_id, lower(email));
ALTER TABLE app_user ADD COLUMN last_login_at timestamptz;

-- One email, one group. Raised as a unique violation named like the old index, so callers keep their message.
CREATE OR REPLACE FUNCTION app_user_one_group() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM app_user u JOIN company c ON c.id = u.company_id
              WHERE lower(u.email) = lower(NEW.email) AND u.company_id <> NEW.company_id
                AND c.group_id <> (SELECT group_id FROM company WHERE id = NEW.company_id)) THEN
    RAISE EXCEPTION 'That email already signs in to another group of companies.' USING ERRCODE = '23505', CONSTRAINT = 'app_user_email';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_user_one_group BEFORE INSERT OR UPDATE OF email ON app_user FOR EACH ROW EXECUTE FUNCTION app_user_one_group();

-- Sign-in: every row of this email, the company used last first.
DROP FUNCTION IF EXISTS auth_find_user(text);
CREATE FUNCTION auth_find_user(p_email text)
RETURNS TABLE (company_id text, user_id text, password_hash text, locked_until timestamptz, active boolean, must_change_pw boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.company_id, u.id, u.password_hash, u.locked_until, u.active AND c.active, u.must_change_pw
    FROM app_user u JOIN company c ON c.id = u.company_id
   WHERE lower(u.email) = lower(p_email)
   ORDER BY (u.active AND c.active) DESC, u.last_login_at DESC NULLS LAST, u.created_at, u.company_id
$$;

-- The companies the signed-in person may switch to: an active row of theirs in an active company of the group.
CREATE OR REPLACE FUNCTION auth_companies(p_token_hash text)
RETURNS TABLE (company_id text, name text, logo_url text, user_id text, role_id text, role_name text, perms jsonb, current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c2.id, c2.name, c2.logo_url, u2.id, u2.role_id, r2.name, r2.perms, c2.id = s.company_id
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id
    JOIN company c2 ON c2.group_id = c.group_id AND c2.active
    JOIN app_user u2 ON u2.company_id = c2.id AND lower(u2.email) = lower(u.email) AND u2.active
    JOIN role r2 ON r2.company_id = u2.company_id AND r2.id = u2.role_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
   ORDER BY c2.created_at, c2.id
$$;

-- Switch company: a new session in the target company for the same person; the old session ends.
CREATE OR REPLACE FUNCTION auth_switch(p_token_hash text, p_company text, p_new_hash text, p_expires timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE target text;
BEGIN
  SELECT a.user_id INTO target FROM auth_companies(p_token_hash) a WHERE a.company_id = p_company;
  IF target IS NULL THEN RAISE EXCEPTION 'You do not have access to that company.' USING ERRCODE = '42501'; END IF;
  INSERT INTO session (token_hash, company_id, user_id, expires_at) VALUES (p_new_hash, p_company, target, p_expires);
  UPDATE app_user SET last_login_at = now() WHERE company_id = p_company AND id = target;
  DELETE FROM session WHERE token_hash = p_token_hash;
  RETURN target;
END $$;

-- The password hash of a person who already signs in to another company of this group, so the row added
-- for them here uses the same password. Only for someone allowed to add users (checked by the caller's role).
CREATE OR REPLACE FUNCTION group_user_hash(p_token_hash text, p_email text)
RETURNS TABLE (password_hash text, must_change_pw boolean, company_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u2.password_hash, u2.must_change_pw, c2.name
    FROM session s
    JOIN company c ON c.id = s.company_id
    JOIN company c2 ON c2.group_id = c.group_id
    JOIN app_user u2 ON u2.company_id = c2.id AND lower(u2.email) = lower(p_email)
   WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND c2.id <> s.company_id
   ORDER BY u2.active DESC, u2.last_login_at DESC NULLS LAST
   LIMIT 1
$$;

-- A new password (or the first sign-in change) applies to all of the person's rows in the group.
CREATE OR REPLACE FUNCTION auth_set_group_password(p_token_hash text, p_hash text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  UPDATE app_user u2 SET password_hash = p_hash, must_change_pw = false
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id
    JOIN company c ON c.id = s.company_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
     AND lower(u2.email) = lower(u.email)
     AND u2.company_id IN (SELECT id FROM company WHERE group_id = c.group_id);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Record the company signed in to, so the next sign-in opens it again.
CREATE OR REPLACE FUNCTION auth_mark_login(p_company text, p_user text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE app_user SET last_login_at = now() WHERE company_id = p_company AND id = p_user
$$;
