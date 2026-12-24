-- CRM stage 1, activities: visits and emails beside tasks, calls and meetings; repeating ones; a reminder before one is due;
-- and telling the team's manager when one stays open too long after its date. Additive only: the list of types gets longer.
ALTER TABLE crm_activity DROP CONSTRAINT IF EXISTS crm_activity_type_check;
ALTER TABLE crm_activity ADD CONSTRAINT crm_activity_type_check CHECK (type IN ('Task','Call','Meeting','Visit','Email'));
-- repeat_from is the first date: the next one is counted from it, so the 31st of a month stays the 31st where there is one
ALTER TABLE crm_activity ADD COLUMN IF NOT EXISTS repeat text CHECK (repeat IN ('Daily','Weekly','Monthly')), ADD COLUMN IF NOT EXISTS repeat_from date, ADD COLUMN IF NOT EXISTS repeat_until date,
                         ADD COLUMN IF NOT EXISTS remind_min int CHECK (remind_min BETWEEN 0 AND 10080), ADD COLUMN IF NOT EXISTS reminded_at timestamptz,
                         ADD COLUMN IF NOT EXISTS escalated_on date;
CREATE INDEX IF NOT EXISTS crm_activity_open ON crm_activity (company_id, due) WHERE status = 'Open';
-- how many days after its date an open activity is reported to the owner's team manager; 0: never
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS escalate_days int NOT NULL DEFAULT 2 CHECK (escalate_days BETWEEN 0 AND 90);

-- For the server's timer, which has no company of its own: companies with a reminder that is due, or with something overdue
-- whose owner has a team manager to tell.
CREATE OR REPLACE FUNCTION crm_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM crm_activity WHERE status='Open' AND remind_min IS NOT NULL AND reminded_at IS NULL AND due <= current_date + 9
  UNION
  SELECT a.company_id FROM crm_activity a JOIN crm_team_member m ON m.company_id=a.company_id AND m.user_id=a.owner_id JOIN crm_team t ON t.company_id=m.company_id AND t.id=m.team_id AND t.active
   WHERE a.status='Open' AND a.escalated_on IS NULL AND a.due < current_date
$$;

-- A factory reset keeps the CRM settings: they are setup, like the roles and the branches.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session','branch','warehouse',
               'role','app_user','user_branch','account','account_group','bank_account','tax_code','uom',
               'list_value','ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings','process_template','process_version','approval_delegate',
               'department_head','approver_group','approver_group_member',
               'work_calendar','work_holiday',
               'crm_stage','crm_team','crm_team_member','crm_setting']::text[]
$$;
