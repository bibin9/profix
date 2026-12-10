-- Undo of migration 076 (Process Setup). Run by hand, as the database owner, only to take the module out again.
-- It removes the setup, approval requests and notifications; no sales, purchase, stock or finance record is touched.
-- Deploy the application version from before Process Setup first: the newer code reads these tables.
BEGIN;
DROP FUNCTION IF EXISTS approval_companies_pending();
DROP TABLE IF EXISTS notification_outbox, notification, approval_delegate, approval_step, approval_request, process_snapshot, process_version, process_template CASCADE;
DROP FUNCTION IF EXISTS process_version_keep();
ALTER TABLE quotation      DROP COLUMN IF EXISTS process_snapshot_id;
ALTER TABLE sales_order    DROP COLUMN IF EXISTS process_snapshot_id;
ALTER TABLE purchase_order DROP COLUMN IF EXISTS process_snapshot_id;
ALTER TABLE transfer       DROP COLUMN IF EXISTS process_snapshot_id;
ALTER TABLE app_user       DROP COLUMN IF EXISTS department;
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal']::text[]
$$;
DELETE FROM schema_migration WHERE name LIKE '076_process_setup%';
COMMIT;
