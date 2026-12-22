-- Workflow Studio, step 1A (22 Dec): approvers by position (reporting manager, branch manager, department head) and by
-- group, withdraw and reassign on an approval request, and approval emails that are really sent.
-- Only adds: new nullable columns, new tables and one more status. Nothing here changes how a published setup behaves.

-- 1. Who manages whom. All optional: a rule that asks for a position nobody fills goes to the Owner, as an empty role does.
ALTER TABLE app_user ADD COLUMN manager_user_id text;
ALTER TABLE app_user ADD CONSTRAINT app_user_manager FOREIGN KEY (company_id, manager_user_id) REFERENCES app_user(company_id, id);
ALTER TABLE app_user ADD CONSTRAINT app_user_manager_other CHECK (manager_user_id IS NULL OR manager_user_id <> id);
ALTER TABLE branch ADD COLUMN manager_user_id text;
ALTER TABLE branch ADD CONSTRAINT branch_manager_user FOREIGN KEY (company_id, manager_user_id) REFERENCES app_user(company_id, id);
CREATE TABLE department_head (
  company_id text NOT NULL REFERENCES company(id),
  department text NOT NULL CHECK (length(btrim(department)) BETWEEN 1 AND 80),
  user_id    text NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, department),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);
CREATE UNIQUE INDEX department_head_name ON department_head (company_id, lower(department));

-- 2. Approver groups: a named list of people. A group in use is switched off, never deleted, so old requests still read.
CREATE TABLE approver_group (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  active     boolean NOT NULL DEFAULT true,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX approver_group_name ON approver_group (company_id, lower(name));
CREATE TABLE approver_group_member (
  company_id text NOT NULL,
  group_id   text NOT NULL,
  user_id    text NOT NULL,
  PRIMARY KEY (company_id, group_id, user_id),
  FOREIGN KEY (company_id, group_id) REFERENCES approver_group(company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);

-- 3. A request can be taken back by the person who sent it, or moved to someone else by an administrator.
ALTER TABLE approval_request DROP CONSTRAINT approval_request_status_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_status_check CHECK (status IN ('pending','approved','rejected','sent_back','cancelled','withdrawn'));
ALTER TABLE approval_request ADD COLUMN reassigned_to text;

-- 4. Emails: when to try next. Emails recorded before sending was connected are old news: they are marked as not sent,
--    so that nobody is suddenly told about approvals decided weeks ago.
ALTER TABLE notification_outbox ADD COLUMN next_try_at timestamptz NOT NULL DEFAULT now();
UPDATE notification_outbox SET status='failed', last_error='Not sent: recorded before PROfix could send approval emails.' WHERE status='queued';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['department_head','approver_group','approver_group_member']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- 5. Companies with an email due, for the server's timer (it has no company of its own). Only ids are given out.
CREATE OR REPLACE FUNCTION outbox_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT o.company_id FROM notification_outbox o JOIN mail_settings m ON m.company_id = o.company_id AND m.enabled
   WHERE o.status = 'queued' AND o.next_try_at <= now()
$$;

-- 6. A factory reset keeps the process setup, as migration 076 meant it to (later versions of this list had left its three
--    tables out), and the approver setup with it.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings',
               'process_template','process_version','approval_delegate','department_head','approver_group','approver_group_member']::text[]
$$;
