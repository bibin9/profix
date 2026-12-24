-- CRM stage 4 (CRM BRD, CRM-11): suggestions worked out from the company's own records, each with its reason. Additive only.
-- Both switches start off: a sales manager turns the suggestions on in CRM Settings, an administrator the written help of
-- Claude (customer summaries and message drafts) beside AI Ask, on the same key, the same monthly cap and the same record of use.
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS suggestions boolean NOT NULL DEFAULT false;
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS crm_help boolean NOT NULL DEFAULT false;

-- "Not now": one person does not want to see one suggestion for a while. Everyone else still sees it.
CREATE TABLE crm_suggestion_hidden (
  company_id text NOT NULL REFERENCES company(id),
  user_id    text NOT NULL,
  kind       text NOT NULL,
  ref_id     text NOT NULL,
  until      date NOT NULL,
  PRIMARY KEY (company_id, user_id, kind, ref_id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user (company_id, id)
);
ALTER TABLE crm_suggestion_hidden ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON crm_suggestion_hidden USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
