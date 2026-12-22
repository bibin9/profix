-- Undo of 170_workflow_approvers.sql: managers, department heads and approver groups are lost. Withdrawn requests read as
-- cancelled. Run by hand, as the database owner, after deploying the application version from before it. It refuses while a
-- live or draft setup uses positions or groups, because the older version cannot read those rules: change them first.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM process_version WHERE status IN ('published','draft') AND (definition::text ~ '"(positions|groups|when|separate|ownerSelf|min)":'))
     OR EXISTS (SELECT 1 FROM approval_request WHERE status='pending' AND (reassigned_to IS NOT NULL OR rule::text ~ '"(positions|groups|when|separate|ownerSelf|min)":'))
  THEN RAISE EXCEPTION 'a setup or a waiting approval still uses the newer rules: change or decide them first'; END IF;
END $$;
DROP FUNCTION IF EXISTS outbox_companies_due();
ALTER TABLE notification_outbox DROP COLUMN IF EXISTS next_try_at;
UPDATE approval_request SET status='cancelled' WHERE status='withdrawn';
ALTER TABLE approval_request DROP CONSTRAINT approval_request_status_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_status_check CHECK (status IN ('pending','approved','rejected','sent_back','cancelled'));
ALTER TABLE approval_request DROP COLUMN IF EXISTS reassigned_to;
DROP TABLE IF EXISTS approver_group_member;
DROP TABLE IF EXISTS approver_group;
DROP TABLE IF EXISTS department_head;
ALTER TABLE branch DROP CONSTRAINT IF EXISTS branch_manager_user;
ALTER TABLE branch DROP COLUMN IF EXISTS manager_user_id;
ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_manager;
ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_manager_other;
ALTER TABLE app_user DROP COLUMN IF EXISTS manager_user_id;
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings']::text[]
$$;
DELETE FROM schema_migration WHERE name = '170_workflow_approvers.sql';
COMMIT;
