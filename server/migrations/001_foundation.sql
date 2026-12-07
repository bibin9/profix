-- PROfix production foundation: companies, branches, warehouses, users, roles,
-- sessions, document numbering and the audit trail.
-- Every business table carries company_id. The server checks it on every request.

CREATE TABLE company (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  trn           text,
  country       text NOT NULL DEFAULT 'AE',
  base_currency text NOT NULL DEFAULT 'AED',
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branch (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  code       text NOT NULL,
  name       text NOT NULL,
  city       text NOT NULL DEFAULT '',
  active     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, code)
);

CREATE TABLE warehouse (
  company_id text NOT NULL,
  id         text NOT NULL,
  code       text NOT NULL,
  name       text NOT NULL,
  branch_id  text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, code),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);

-- Roles hold permissions per module as a list of actions: view, create, post, export.
CREATE TABLE role (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  locked      boolean NOT NULL DEFAULT false,
  perms       jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (company_id, id)
);

CREATE TABLE app_user (
  company_id      text NOT NULL REFERENCES company(id),
  id              text NOT NULL,
  email           text NOT NULL,
  name            text NOT NULL,
  role_id         text NOT NULL,
  all_branches    boolean NOT NULL DEFAULT false,
  password_hash   text NOT NULL,
  active          boolean NOT NULL DEFAULT true,
  failed_logins   integer NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  must_change_pw  boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, role_id) REFERENCES role(company_id, id)
);
-- An email signs in to one company.
CREATE UNIQUE INDEX app_user_email ON app_user (lower(email));

CREATE TABLE user_branch (
  company_id text NOT NULL,
  user_id    text NOT NULL,
  branch_id  text NOT NULL,
  PRIMARY KEY (company_id, user_id, branch_id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);

-- Server-side sessions. The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE session (
  token_hash  text PRIMARY KEY,
  company_id  text NOT NULL,
  user_id     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id) ON DELETE CASCADE
);
CREATE INDEX session_by_user ON session (company_id, user_id);

-- Gapless document numbers per company, document type and year (INV-2026-00001).
CREATE TABLE doc_series (
  company_id text NOT NULL REFERENCES company(id),
  doc_type   text NOT NULL,
  year       integer NOT NULL,
  prefix     text NOT NULL,
  next_no    integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, doc_type, year)
);

-- Append-only audit trail: who did what, when, to which record, with before and after.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  company_id  text NOT NULL,
  user_id     text,
  at          timestamptz NOT NULL DEFAULT now(),
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text NOT NULL,
  before      jsonb,
  after       jsonb,
  ip          text
);
CREATE INDEX audit_entity ON audit_log (company_id, entity, entity_id);

CREATE OR REPLACE FUNCTION audit_log_no_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_no_change();
