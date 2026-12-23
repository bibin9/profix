-- Workflow Studio 2D: reminders before an approval is late, and working hours and holidays for counting that time.
-- Only adds. A company that sets nothing here has no reminders and counts every hour of every day, exactly as before.

-- 1. Working hours: one row for the company (branch_id ''), and one for each branch that keeps its own. `hours` has seven
--    entries, Sunday first: null for a day off, or {"from":"09:00","to":"18:00"}. On the company's row, `active` switches
--    counting in working hours on for everyone.
CREATE TABLE work_calendar (
  company_id text NOT NULL REFERENCES company(id),
  branch_id  text NOT NULL DEFAULT '',
  active     boolean NOT NULL DEFAULT false,
  hours      jsonb NOT NULL CHECK (jsonb_typeof(hours) = 'array' AND jsonb_array_length(hours) = 7),
  version    integer NOT NULL DEFAULT 1,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, branch_id)
);

-- 2. Holidays: for every branch (branch_id null) or for one.
CREATE TABLE work_holiday (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  from_date  date NOT NULL,
  to_date    date NOT NULL,
  branch_id  text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id),
  CHECK (to_date >= from_date AND to_date <= from_date + 60)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['work_calendar','work_holiday']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- 3. The reminders sent for the approvals a request waits at: { "<level_no>": { n, since } }. A count is good only while the
--    approval still waits since that moment, so a new level or a reassignment starts again.
ALTER TABLE approval_request ADD COLUMN IF NOT EXISTS reminders jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 4. The server's timer also looks at requests that are escalated but still have reminders to send.
CREATE OR REPLACE FUNCTION approval_companies_pending() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM approval_request
   WHERE status = 'pending' AND (NOT escalated OR jsonb_path_exists(rule, '$.levels[*].remindAfterHours'))
$$;

-- 5. A factory reset keeps the working hours and holidays: they are setup, like the approvers.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings',
               'process_template','process_version','approval_delegate','department_head','approver_group','approver_group_member',
               'work_calendar','work_holiday']::text[]
$$;
