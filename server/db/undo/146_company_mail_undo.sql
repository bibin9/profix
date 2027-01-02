-- Undo of migration 146 (email from PROfixs). Run by hand, as the database owner, only to take the change out again.
-- Deploy the application version from before it first: the newer code reads these. The mail account settings and the
-- record of emails sent are lost.
BEGIN;
DROP TABLE IF EXISTS mail_log;
DROP TABLE IF EXISTS mail_settings;
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage']::text[]
$$;
DELETE FROM schema_migration WHERE name = '146_company_mail.sql';
COMMIT;
