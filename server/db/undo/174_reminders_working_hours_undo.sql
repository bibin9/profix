-- Undo of 174_reminders_working_hours.sql: working hours and holidays are lost, and late time counts every hour again. Run by
-- hand, as the database owner, after deploying the application version from before it. It refuses while a setup in force or
-- waiting has reminders, because the older version cannot read those rules: take them off first.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM process_version WHERE status IN ('published','draft')
       AND (jsonb_path_exists(definition, '$.approvals[*].levels[*].remindAfterHours') OR jsonb_path_exists(definition, '$.notifications[*] ? (@.event == "approval.reminder")')))
  THEN RAISE EXCEPTION 'a setup still has reminders: take them off first'; END IF;
END $$;
CREATE OR REPLACE FUNCTION approval_companies_pending() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM approval_request WHERE status = 'pending' AND NOT escalated
$$;
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings',
               'process_template','process_version','approval_delegate','department_head','approver_group','approver_group_member']::text[]
$$;
ALTER TABLE approval_request DROP COLUMN IF EXISTS reminders;
DROP TABLE IF EXISTS work_holiday;
DROP TABLE IF EXISTS work_calendar;
DELETE FROM schema_migration WHERE name = '174_reminders_working_hours.sql';
COMMIT;
