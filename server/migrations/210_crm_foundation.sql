-- CRM foundation (CRM BRD, stage 0, 24 Dec): every lead, deal, activity and enquiry belongs to a branch and to a user, a
-- role may be limited to its own or its team's CRM records, and the stages of a deal are the company's own.
--
-- Additive only. `owner` keeps the name that is shown; owner_id says which user it is. Records whose branch or user cannot
-- be told for certain stay as they are (no branch: every branch sees them, as before), and Settings of the CRM lists the
-- names still to be matched. Every existing role sees every record of its branches, as before.
ALTER TABLE crm_lead     ADD COLUMN IF NOT EXISTS branch_id text, ADD COLUMN IF NOT EXISTS owner_id text, ADD COLUMN IF NOT EXISTS owner_before text;
ALTER TABLE deal         ADD COLUMN IF NOT EXISTS branch_id text, ADD COLUMN IF NOT EXISTS owner_id text, ADD COLUMN IF NOT EXISTS owner_before text;
ALTER TABLE crm_activity ADD COLUMN IF NOT EXISTS branch_id text, ADD COLUMN IF NOT EXISTS owner_id text, ADD COLUMN IF NOT EXISTS owner_before text;
ALTER TABLE enquiry      ADD COLUMN IF NOT EXISTS branch_id text, ADD COLUMN IF NOT EXISTS owner_id text, ADD COLUMN IF NOT EXISTS owner_before text;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_lead','deal','crm_activity','enquiry'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)', t, t || '_branch_fk');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id, owner_id) REFERENCES app_user(company_id, id)', t, t || '_owner_fk');
    EXECUTE format('CREATE INDEX %I ON %I (company_id, owner_id)', t || '_owner_idx', t);
    EXECUTE format('CREATE INDEX %I ON %I (company_id, branch_id)', t || '_branch_idx', t);
  END LOOP;
END $$;

-- Teams: a manager and the users whose records the manager's role may see.
CREATE TABLE crm_team (
  company_id text NOT NULL,
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  manager_id text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  version    int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, manager_id) REFERENCES app_user(company_id, id)
);
CREATE UNIQUE INDEX crm_team_name ON crm_team (company_id, lower(name));
CREATE TABLE crm_team_member (
  company_id text NOT NULL,
  team_id    text NOT NULL,
  user_id    text NOT NULL,
  PRIMARY KEY (company_id, team_id, user_id),
  FOREIGN KEY (company_id, team_id) REFERENCES crm_team(company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);

-- The company's own deal stages. No rows: the four stages there always were (Lead, Qualified, Proposal, Negotiation).
-- Won and Lost always exist and are not kept here. `key` is what deals store and never changes; `label` is what is shown.
CREATE TABLE crm_stage (
  company_id  text NOT NULL,
  key         text NOT NULL CHECK (length(key) BETWEEN 1 AND 40),
  label       text NOT NULL CHECK (length(label) BETWEEN 1 AND 40),
  probability int  NOT NULL CHECK (probability BETWEEN 0 AND 100),
  position    int  NOT NULL,
  committed   boolean NOT NULL DEFAULT false,
  active      boolean NOT NULL DEFAULT true,
  PRIMARY KEY (company_id, key)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['crm_team','crm_team_member','crm_stage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
-- a deal's stage is checked by the server against the company's own stages from now on
ALTER TABLE deal DROP CONSTRAINT IF EXISTS deal_stage_check;

-- Which CRM records a role sees: all of its branches, its team's, or its own.
ALTER TABLE role ADD COLUMN IF NOT EXISTS crm_scope text NOT NULL DEFAULT 'all' CHECK (crm_scope IN ('all','team','own'));
DROP FUNCTION IF EXISTS auth_session(text);
CREATE FUNCTION auth_session(p_token_hash text)
RETURNS TABLE (company_id text, user_id text, name text, email text, role_id text, perms jsonb, all_branches boolean, branches text[], must_change_pw boolean, username text, role_name text, role_docs_only boolean, crm_scope text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.company_id, s.user_id, u.name, u.email, u.role_id, r.perms, u.all_branches,
         (SELECT array_agg(ub.branch_id ORDER BY ub.branch_id) FROM user_branch ub WHERE ub.company_id = u.company_id AND ub.user_id = u.id),
         u.must_change_pw, u.username, r.name, r.role_docs_only, r.crm_scope
    FROM session s
    JOIN app_user u ON u.company_id = s.company_id AND u.id = s.user_id AND u.active
    JOIN company c ON c.id = s.company_id AND c.active
    JOIN role r ON r.company_id = u.company_id AND r.id = u.role_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now()
$$;

-- Existing records: the owner is a user only when exactly one active user has that full name, or, for a single word, exactly
-- one has that first name (the forms suggested first names). The name as it was typed is kept in owner_before.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_lead','deal','crm_activity','enquiry'] LOOP
    EXECUTE format($q$
      UPDATE %I x SET owner_id = m.id, owner = left(m.name, 80), owner_before = CASE WHEN x.owner <> left(m.name, 80) THEN x.owner END
        FROM (SELECT company_id, owner, min(id) AS id, min(name) AS name
                FROM (SELECT DISTINCT o.company_id, o.owner, u.id, u.name
                        FROM (SELECT DISTINCT company_id, owner FROM %I WHERE owner_id IS NULL AND btrim(owner) NOT IN ('', 'Unassigned')) o
                        JOIN app_user u ON u.company_id = o.company_id AND u.active
                         AND (lower(btrim(u.name)) = lower(btrim(o.owner)) OR (btrim(o.owner) !~ '\s' AND lower(split_part(btrim(u.name), ' ', 1)) = lower(btrim(o.owner))))) c
               GROUP BY company_id, owner HAVING count(*) = 1) m
       WHERE x.company_id = m.company_id AND x.owner = m.owner AND x.owner_id IS NULL$q$, t, t);
  END LOOP;
END $$;

-- The branch: the store's, else the owner's own branch (as a salesman, or the only one they work in), else the same of the
-- user who recorded it. Follow-ups take the branch of the lead or deal they are about first.
CREATE FUNCTION pg_temp.home_branch(c text, u text) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT s.branch_id FROM salesman_profile s JOIN branch b ON b.company_id = s.company_id AND b.id = s.branch_id WHERE s.company_id = c AND s.user_id = u),
                  (SELECT min(ub.branch_id) FROM user_branch ub JOIN app_user a ON a.company_id = ub.company_id AND a.id = ub.user_id AND NOT a.all_branches
                    WHERE ub.company_id = c AND ub.user_id = u HAVING count(*) = 1))
$$;
UPDATE deal x SET branch_id = COALESCE((SELECT w.branch_id FROM warehouse w WHERE w.company_id = x.company_id AND w.id = x.wh), pg_temp.home_branch(x.company_id, x.owner_id), pg_temp.home_branch(x.company_id, x.created_by)) WHERE x.branch_id IS NULL;
UPDATE enquiry x SET branch_id = COALESCE((SELECT w.branch_id FROM warehouse w WHERE w.company_id = x.company_id AND w.id = x.wh), pg_temp.home_branch(x.company_id, x.owner_id), pg_temp.home_branch(x.company_id, x.created_by)) WHERE x.branch_id IS NULL;
UPDATE crm_lead x SET branch_id = COALESCE((SELECT d.branch_id FROM deal d WHERE d.company_id = x.company_id AND d.id = x.deal_id), pg_temp.home_branch(x.company_id, x.owner_id), pg_temp.home_branch(x.company_id, x.created_by)) WHERE x.branch_id IS NULL;
UPDATE crm_activity x SET branch_id = COALESCE(
  CASE x.rel_kind WHEN 'lead' THEN (SELECT l.branch_id FROM crm_lead l WHERE l.company_id = x.company_id AND l.id = x.rel_id)
                  WHEN 'deal' THEN (SELECT d.branch_id FROM deal d WHERE d.company_id = x.company_id AND d.id = x.rel_id) END,
  pg_temp.home_branch(x.company_id, x.owner_id), pg_temp.home_branch(x.company_id, x.created_by)) WHERE x.branch_id IS NULL;
DROP FUNCTION pg_temp.home_branch(text, text);
