-- Smart alerts and the AI Ask box (15 Dec, inspired by Zoho's Zia).
--
-- Phase 1, smart alerts: rule-based checks worked out from the books on every request (no AI, no tokens). Only the
-- thresholds are kept: each company may switch a rule off or change its limit (minimum margin, days without a sale,
-- how much above normal an expense must be, how far ahead bills count as due). Nothing here widens what a role sees:
-- every alert is filtered by the signed-in user's role and branches when it is worked out.
--
-- Phase 2, Ask: a plain-language question answered by Claude from the existing reports. It is a paid add-on, off by
-- default. The administrator sets the company's own Anthropic API key (kept encrypted; only its last four characters
-- are ever shown again) and a monthly token cap. Every question is logged with the tokens it used, so usage can be
-- shown and the cap enforced.
--
-- Additive only: three new tables, and the factory reset keeps the two settings tables and the usage log.

CREATE TABLE IF NOT EXISTS alert_settings (
  company_id  text PRIMARY KEY REFERENCES company(id),
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE alert_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON alert_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE IF NOT EXISTS ai_settings (
  company_id        text PRIMARY KEY REFERENCES company(id),
  enabled           boolean NOT NULL DEFAULT false,
  -- AES-256-GCM, base64 of iv | tag | ciphertext; never sent to a browser
  api_key_enc       text,
  key_hint          text,
  model             text NOT NULL DEFAULT 'claude-opus-5-5',
  monthly_token_cap integer NOT NULL DEFAULT 300000 CHECK (monthly_token_cap > 0),
  updated_by        text,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ai_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON ai_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE IF NOT EXISTS ai_usage (
  company_id    text NOT NULL REFERENCES company(id),
  id            bigserial,
  at            timestamptz NOT NULL DEFAULT now(),
  user_id       text NOT NULL,
  question      text NOT NULL,
  -- ok: answered; capped: refused, the monthly cap is used up; error: the AI service failed; refused: declined
  status        text NOT NULL CHECK (status IN ('ok', 'capped', 'error', 'refused')),
  input_tokens  integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  tools         text[] NOT NULL DEFAULT '{}',
  error         text,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS ai_usage_month ON ai_usage (company_id, at);
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON ai_usage USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Settings stay through a factory reset; the usage log stays too, so a reset cannot restart the month's cap.
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage']::text[]
$$;
