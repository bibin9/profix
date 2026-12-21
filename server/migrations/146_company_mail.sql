-- 21 Dec (stationery wholesaler's checklist, point 8.8): email a quotation, invoice or statement from PROfix with its PDF
-- attached, through the company's own mail account (SMTP). Until an administrator sets the account up, nothing changes:
-- the Email popup still opens the user's own email program, as before.
-- Additive only: two new tables. The mail password is stored sealed (AES-256-GCM, as the AI Ask key), never in plain text.
CREATE TABLE IF NOT EXISTS mail_settings (
  company_id   text PRIMARY KEY REFERENCES company(id),
  enabled      boolean NOT NULL DEFAULT false,
  host         text NOT NULL DEFAULT '',
  port         integer NOT NULL DEFAULT 587 CHECK (port BETWEEN 1 AND 65535),
  -- true: TLS from the start (port 465); false: STARTTLS when the server offers it (port 587 or 25)
  secure       boolean NOT NULL DEFAULT false,
  username     text NOT NULL DEFAULT '',
  password_enc text,
  pass_hint    text,
  from_name    text NOT NULL DEFAULT '',
  from_email   text NOT NULL DEFAULT '',
  reply_to     text NOT NULL DEFAULT '',
  -- a copy of every email to this address (the company's own sent-mail record), when set
  bcc          text NOT NULL DEFAULT '',
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mail_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON mail_settings;
CREATE POLICY company_scope ON mail_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- every email sent from PROfix (or tried): what, to whom, by whom and whether the mail server took it
CREATE TABLE IF NOT EXISTS mail_log (
  company_id text NOT NULL REFERENCES company(id),
  id         bigserial,
  at         timestamptz NOT NULL DEFAULT now(),
  user_id    text,
  doc_type   text NOT NULL CHECK (doc_type IN ('quotation','invoice','statement','test')),
  doc_id     text NOT NULL DEFAULT '',
  doc_no     text NOT NULL DEFAULT '',
  recipients text NOT NULL,
  subject    text NOT NULL,
  attachment text NOT NULL DEFAULT '',
  status     text NOT NULL CHECK (status IN ('sent','failed')),
  error      text,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS mail_log_doc ON mail_log (company_id, doc_type, doc_id);
ALTER TABLE mail_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON mail_log;
CREATE POLICY company_scope ON mail_log USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The mail account is setup: it stays through a factory reset, with everything kept before. The record of emails sent
-- goes with the documents it names.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings']::text[]
$$;
