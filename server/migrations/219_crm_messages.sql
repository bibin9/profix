-- CRM stage 3a and 3b (CRM BRD, CRM-06 and CRM-09): who agreed to marketing and how, campaigns that really go out by email or
-- WhatsApp from a queue, message templates, and every message to and from a customer or a lead in one place. Additive only.
-- Nothing is sent by this change: a campaign marked as sent before it stays as it is.

-- when and how someone agreed or asked us to stop; the full history is in crm_consent
ALTER TABLE crm_contact ADD COLUMN IF NOT EXISTS consent_on date, ADD COLUMN IF NOT EXISTS consent_how text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS opted_out boolean NOT NULL DEFAULT false;
ALTER TABLE crm_lead ADD COLUMN IF NOT EXISTS opt_in boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS consent_on date, ADD COLUMN IF NOT EXISTS consent_how text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS opted_out boolean NOT NULL DEFAULT false;
CREATE TABLE crm_consent (
  company_id text NOT NULL REFERENCES company(id),
  id         bigserial,
  kind       text NOT NULL CHECK (kind IN ('contact','lead')),
  rec_id     text NOT NULL,
  agreed     boolean NOT NULL,
  how        text NOT NULL,
  message_id text,
  by_user    text,
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE INDEX crm_consent_rec ON crm_consent (company_id, kind, rec_id);

-- who a campaign goes to beyond the stage and the city, its subject, and its WhatsApp template
ALTER TABLE crm_campaign ADD COLUMN IF NOT EXISTS subject text NOT NULL DEFAULT '' CHECK (length(subject) <= 200), ADD COLUMN IF NOT EXISTS template_id text,
                         ADD COLUMN IF NOT EXISTS segment jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(segment) = 'object');
CREATE TABLE crm_template (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  channel    text NOT NULL CHECK (channel IN ('Email','WhatsApp')),
  subject    text NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  -- WhatsApp: the name and language Meta approved the template under
  wa_name    text NOT NULL DEFAULT '' CHECK (length(wa_name) <= 512),
  wa_lang    text NOT NULL DEFAULT '' CHECK (length(wa_lang) <= 20),
  active     boolean NOT NULL DEFAULT true,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX crm_template_name ON crm_template (company_id, channel, lower(name));

-- every message to or from a contact or a lead: the queue of what still has to go out, and the conversation
CREATE TABLE crm_message (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  seq         bigserial,
  channel     text NOT NULL CHECK (channel IN ('Email','WhatsApp')),
  direction   text NOT NULL CHECK (direction IN ('out','in')),
  -- out: queued, sending, sent (the service took it), delivered, read, failed, stopped (opted out or the campaign was stopped),
  -- opened (put into the user's own WhatsApp), noted (sent some other way and written down). in: received
  status      text NOT NULL CHECK (status IN ('queued','sending','sent','delivered','read','failed','stopped','opened','noted','received')),
  address     text NOT NULL,
  person      text NOT NULL DEFAULT '',
  subject     text NOT NULL DEFAULT '',
  body        text NOT NULL,
  template    jsonb,
  marketing   boolean NOT NULL DEFAULT false,
  contact_id  text,
  party_id    text,
  lead_id     text,
  deal_id     text,
  quote_id    text,
  campaign_id text,
  -- the opt-out link of this message, and the address of PROfix it was made with
  token       text,
  base_url    text NOT NULL DEFAULT '',
  provider_id text,
  attempts    int NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  tried_at    timestamptz,
  error       text,
  -- in: when someone answered it or marked it as needing no answer
  handled_at  timestamptz,
  created_by  text,
  at          timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  delivered_at timestamptz,
  read_at     timestamptz,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX crm_message_queue ON crm_message (company_id, next_try_at) WHERE status IN ('queued','sending');
CREATE INDEX crm_message_party ON crm_message (company_id, party_id, seq) WHERE party_id IS NOT NULL;
CREATE INDEX crm_message_lead ON crm_message (company_id, lead_id, seq) WHERE lead_id IS NOT NULL;
CREATE INDEX crm_message_deal ON crm_message (company_id, deal_id, seq) WHERE deal_id IS NOT NULL;
CREATE INDEX crm_message_campaign ON crm_message (company_id, campaign_id) WHERE campaign_id IS NOT NULL;
CREATE INDEX crm_message_address ON crm_message (company_id, address, seq);
CREATE INDEX crm_message_tried ON crm_message (company_id, tried_at) WHERE tried_at IS NOT NULL;
CREATE UNIQUE INDEX crm_message_provider ON crm_message (company_id, provider_id) WHERE provider_id IS NOT NULL;
CREATE UNIQUE INDEX crm_message_token ON crm_message (token) WHERE token IS NOT NULL;

-- the company's own WhatsApp Business number (Meta Cloud API). Token and app secret are sealed, as the mail password is.
CREATE TABLE wa_settings (
  company_id    text PRIMARY KEY REFERENCES company(id),
  enabled       boolean NOT NULL DEFAULT false,
  number        text NOT NULL DEFAULT '',
  phone_number_id text NOT NULL DEFAULT '',
  waba_id       text NOT NULL DEFAULT '',
  token_enc     text, token_hint text,
  secret_enc    text, secret_hint text,
  verify_token  text NOT NULL DEFAULT '',
  heard_at      timestamptz,
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_settings_phone ON wa_settings (phone_number_id) WHERE phone_number_id <> '';

-- how many campaign messages go out in a minute, and whether only a sales manager may send a campaign
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS send_per_minute int NOT NULL DEFAULT 20 CHECK (send_per_minute BETWEEN 1 AND 600), ADD COLUMN IF NOT EXISTS campaign_managers boolean NOT NULL DEFAULT false;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['crm_consent','crm_template','crm_message','wa_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- For the server's timer and for the two public addresses, which have no signed-in company: each gives back only an id.
CREATE OR REPLACE FUNCTION crm_message_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM crm_message WHERE status IN ('queued','sending') AND next_try_at <= now()
$$;
CREATE OR REPLACE FUNCTION crm_message_of_token(t text) RETURNS TABLE (company_id text, id text) LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT m.company_id, m.id FROM crm_message m WHERE m.token = t
$$;
CREATE OR REPLACE FUNCTION wa_companies_of(phone text) RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM wa_settings WHERE phone_number_id = phone AND phone <> '' AND enabled
$$;
CREATE OR REPLACE FUNCTION wa_verify_known(t text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM wa_settings WHERE verify_token = t AND t <> '')
$$;

-- A factory reset keeps the message templates and the WhatsApp number: they are setup, like the mail account.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session','branch','warehouse',
               'role','app_user','user_branch','account','account_group','bank_account','tax_code','uom',
               'list_value','ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings','process_template','process_version','approval_delegate',
               'department_head','approver_group','approver_group_member',
               'work_calendar','work_holiday',
               'crm_stage','crm_team','crm_team_member','crm_setting','crm_template','wa_settings']::text[]
$$;
