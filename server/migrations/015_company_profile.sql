-- The company's letterhead and contact details, and companies in one group (multi-company, like WB ERP's
-- tenant with several companies). Each company still keeps its own books, users and numbering.

ALTER TABLE company
  ADD COLUMN legal_name text,
  ADD COLUMN address    text,
  ADD COLUMN phone      text,
  ADD COLUMN email      text,
  -- A data URI (PNG, JPEG, GIF, WebP, SVG) or an https URL. Held in the row, not on disk, because a
  -- container's disk does not survive a deploy. About 400 KB of image at most.
  ADD COLUMN logo_url   text CHECK (logo_url IS NULL OR length(logo_url) <= 560000),
  ADD COLUMN group_id   text,
  ADD COLUMN version    integer NOT NULL DEFAULT 1;
UPDATE company SET group_id = id WHERE group_id IS NULL;
ALTER TABLE company ALTER COLUMN group_id SET NOT NULL;

-- An Owner adds a sister company to their group. The application role may not insert companies itself
-- (db/grants.sql), so this narrow function does it after checking the session belongs to an active Owner.
-- The rest of the new company (roles, its first Owner, defaults) is written by the application in the same
-- transaction, scoped to the new company by row-level security.
CREATE OR REPLACE FUNCTION company_create(p_token_hash text, p_id text, p_name text, p_trn text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g text;
BEGIN
  SELECT c.group_id INTO g
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
   WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND u.role_id = 'owner';
  IF g IS NULL THEN RAISE EXCEPTION 'Only an Owner can add a company.' USING ERRCODE = '42501'; END IF;
  IF p_id !~ '^[a-z][a-z0-9-]{1,39}$' THEN RAISE EXCEPTION 'Company id is not valid.' USING ERRCODE = '22023'; END IF;
  INSERT INTO company (id, name, trn, group_id) VALUES (p_id, p_name, p_trn, g);
  RETURN g;
END $$;

-- The companies in the signed-in user's group: name and logo only, for the company list and switcher.
CREATE OR REPLACE FUNCTION company_group(p_token_hash text)
RETURNS TABLE (id text, name text, logo_url text, active boolean, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c2.id, c2.name, c2.logo_url, c2.active, c2.created_at
    FROM session s
    JOIN company c ON c.id = s.company_id
    JOIN company c2 ON c2.group_id = c.group_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
   ORDER BY c2.created_at, c2.id
$$;
