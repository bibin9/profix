-- Process Setup (11 Dec): each company (and, where it wants, each branch or department) sets up its own process flow
-- without code changes: which steps are mandatory, optional or switched off, which documents need approval and by
-- whom, the business rules (credit limit, part deliveries, numbering) and who is told about each step.
-- Additive only: new tables and nullable columns. No existing row or column is changed. Every existing company gets a
-- default template per flow whose definition is empty, which means "exactly as the flows work today".

-- 1. Templates: one per company, flow and scope (the company, one branch or one department).
CREATE TABLE process_template (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  flow       text NOT NULL CHECK (flow IN ('sales','purchase','transfer')),
  scope_kind text NOT NULL CHECK (scope_kind IN ('company','branch','department')),
  branch_id  text,
  department text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id),
  CHECK ((scope_kind = 'company' AND branch_id IS NULL AND department IS NULL)
      OR (scope_kind = 'branch' AND branch_id IS NOT NULL AND department IS NULL)
      OR (scope_kind = 'department' AND department IS NOT NULL AND length(department) BETWEEN 1 AND 80))
);
CREATE UNIQUE INDEX process_template_scope ON process_template (company_id, flow, scope_kind, COALESCE(branch_id, ''), COALESCE(department, ''));

-- 2. Versions: the setup of a template. A change is a new version; a published version is never edited.
--    definition holds only what this scope sets itself; anything it leaves out comes from the scope above it.
CREATE TABLE process_version (
  company_id   text NOT NULL,
  id           text NOT NULL,
  template_id  text NOT NULL,
  version_no   integer NOT NULL CHECK (version_no > 0),
  status       text NOT NULL CHECK (status IN ('draft','published','retired')),
  definition   jsonb NOT NULL DEFAULT '{}'::jsonb,
  note         text NOT NULL DEFAULT '',
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_by text,
  published_at timestamptz,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, template_id, version_no),
  FOREIGN KEY (company_id, template_id) REFERENCES process_template(company_id, id) ON DELETE CASCADE
);
-- one live version and at most one draft per template
CREATE UNIQUE INDEX process_version_live ON process_version (company_id, template_id) WHERE status = 'published';
CREATE UNIQUE INDEX process_version_draft ON process_version (company_id, template_id) WHERE status = 'draft';
-- a published or retired version keeps its definition for good
CREATE OR REPLACE FUNCTION process_version_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'a published process version cannot be deleted'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (NEW.definition IS DISTINCT FROM OLD.definition OR NEW.version_no <> OLD.version_no OR NEW.template_id <> OLD.template_id) THEN
    RAISE EXCEPTION 'a published process version cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER process_version_keep BEFORE UPDATE OR DELETE ON process_version FOR EACH ROW EXECUTE FUNCTION process_version_keep();

-- 3. Snapshots: the whole setup that applied when a document was started (company, branch and department merged).
--    A document keeps its snapshot, so a later change to the setup does not move documents already in progress.
CREATE TABLE process_snapshot (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  flow       text NOT NULL,
  hash       text NOT NULL,
  definition jsonb NOT NULL,
  sources    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, flow, hash)
);
CREATE TRIGGER process_snapshot_append_only BEFORE UPDATE OR DELETE ON process_snapshot FOR EACH ROW EXECUTE FUNCTION forbid_change();

ALTER TABLE quotation      ADD COLUMN process_snapshot_id text;
ALTER TABLE sales_order    ADD COLUMN process_snapshot_id text;
ALTER TABLE purchase_order ADD COLUMN process_snapshot_id text;
ALTER TABLE transfer       ADD COLUMN process_snapshot_id text;

-- 4. Approval requests and the decisions on them.
CREATE TABLE approval_request (
  company_id       text NOT NULL REFERENCES company(id),
  id               text NOT NULL,
  doc_type         text NOT NULL CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer')),
  doc_id           text NOT NULL,
  doc_no           text NOT NULL,
  doc_version      integer NOT NULL,
  gate             text NOT NULL,
  branch_id        text NOT NULL,
  party_name       text NOT NULL DEFAULT '',
  amount           numeric(18,2) NOT NULL DEFAULT 0,
  rule             jsonb NOT NULL,
  reasons          text[] NOT NULL DEFAULT '{}',
  status           text NOT NULL CHECK (status IN ('pending','approved','rejected','sent_back','cancelled')),
  current_level    integer NOT NULL DEFAULT 1 CHECK (current_level > 0),
  level_started_at timestamptz NOT NULL DEFAULT now(),
  escalated        boolean NOT NULL DEFAULT false,
  note             text NOT NULL DEFAULT '',
  requested_by     text NOT NULL,
  requested_at     timestamptz NOT NULL DEFAULT now(),
  decided_at       timestamptz,
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX approval_request_open ON approval_request (company_id, doc_type, doc_id) WHERE status = 'pending';
CREATE INDEX approval_request_doc ON approval_request (company_id, doc_type, doc_id, requested_at DESC);
CREATE INDEX approval_request_pending ON approval_request (company_id) WHERE status = 'pending';

CREATE TABLE approval_step (
  company_id  text NOT NULL,
  id          bigserial,
  request_id  text NOT NULL,
  level_no    integer NOT NULL,
  approver_id text NOT NULL,
  acting_for  text,
  decision    text NOT NULL CHECK (decision IN ('approved','rejected','sent_back')),
  reason      text NOT NULL DEFAULT '',
  escalated   boolean NOT NULL DEFAULT false,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, request_id) REFERENCES approval_request(company_id, id),
  -- rejecting or sending back always says why
  CHECK (decision = 'approved' OR length(btrim(reason)) >= 3)
);
CREATE INDEX approval_step_request ON approval_step (company_id, request_id);
CREATE TRIGGER approval_step_append_only BEFORE UPDATE OR DELETE ON approval_step FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- 5. Delegation: while a user is away, their delegate decides for them.
CREATE TABLE approval_delegate (
  company_id  text NOT NULL,
  id          text NOT NULL,
  user_id     text NOT NULL,
  delegate_id text NOT NULL,
  from_date   date NOT NULL,
  to_date     date NOT NULL,
  note        text NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id),
  FOREIGN KEY (company_id, delegate_id) REFERENCES app_user(company_id, id),
  CHECK (user_id <> delegate_id),
  CHECK (to_date >= from_date)
);
CREATE INDEX approval_delegate_user ON approval_delegate (company_id, user_id) WHERE active;

-- 6. Notifications: the in-app inbox, and the queue of e-mails waiting for a mail service.
CREATE TABLE notification (
  company_id text NOT NULL REFERENCES company(id),
  id         bigserial,
  user_id    text NOT NULL,
  event      text NOT NULL,
  doc_type   text,
  doc_id     text,
  doc_no     text,
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE INDEX notification_user ON notification (company_id, user_id, id DESC);
CREATE TABLE notification_outbox (
  company_id      text NOT NULL REFERENCES company(id),
  id              bigserial,
  notification_id bigint,
  channel         text NOT NULL CHECK (channel IN ('email')),
  to_address      text NOT NULL,
  subject         text NOT NULL,
  body            text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','failed')),
  attempts        integer NOT NULL DEFAULT 0,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX notification_outbox_queued ON notification_outbox (company_id, id) WHERE status = 'queued';

-- 7. Department on a user, for department-level templates. Filled from the linked employee where there is one.
ALTER TABLE app_user ADD COLUMN department text NOT NULL DEFAULT '' CHECK (length(department) <= 80);
UPDATE app_user u SET department = e.department FROM employee e
 WHERE e.company_id = u.company_id AND e.user_id = u.id AND e.department <> '' AND u.department = '';

-- 8. Row security: every new table shows and accepts only the signed-in company's rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['process_template','process_version','process_snapshot','approval_request','approval_step','approval_delegate','notification','notification_outbox']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- 9. Backfill: every existing company gets its default template for each flow, published as version 1 with an empty
--    definition (nothing set = today's behaviour). Companies created later get theirs the first time the setup is read.
INSERT INTO process_template (company_id, id, flow, scope_kind)
  SELECT c.id, 'pt-' || f.flow, f.flow, 'company' FROM company c CROSS JOIN (VALUES ('sales'),('purchase'),('transfer')) AS f(flow)
  ON CONFLICT DO NOTHING;
INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, note, published_at)
  SELECT t.company_id, 'pv-' || t.flow || '-1', t.id, 1, 'published', '{}'::jsonb, 'Default: the flows as they worked before Process Setup', now()
    FROM process_template t WHERE t.scope_kind = 'company'
  ON CONFLICT DO NOTHING;

-- 10. Companies with approvals waiting past their escalation time, for the server's timer (it has no company of its own).
CREATE OR REPLACE FUNCTION approval_companies_pending() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM approval_request WHERE status = 'pending' AND NOT escalated
$$;

-- 11. A factory reset keeps the process setup (it is setup, like roles and branches); approval requests, snapshots and
--     notifications go with the documents they belong to.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal',
               'process_template','process_version','approval_delegate']::text[]
$$;
