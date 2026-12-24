-- CRM stage 1, deals: the currency a deal is discussed in, its competitor and contact, the people working on it beside the
-- owner, the quotation made from it, and the units its lines were entered in. Additive only.
--
-- Amounts and line prices stay in the company's own currency, as on quotations; currency and fx_rate say what the customer
-- is told, and are empty for a deal in the company's currency.
ALTER TABLE deal ADD COLUMN IF NOT EXISTS currency text CHECK (currency ~ '^[A-Z]{3}$'), ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6) CHECK (fx_rate > 0),
                 ADD COLUMN IF NOT EXISTS competitor text NOT NULL DEFAULT '' CHECK (length(competitor) <= 120),
                 ADD COLUMN IF NOT EXISTS contact_id text, ADD COLUMN IF NOT EXISTS quote_id text,
                 ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1, ADD COLUMN IF NOT EXISTS updated_on date;
CREATE INDEX IF NOT EXISTS deal_quote ON deal (company_id, quote_id) WHERE quote_id IS NOT NULL;
ALTER TABLE deal_line ADD COLUMN IF NOT EXISTS uom text, ADD COLUMN IF NOT EXISTS uom_factor numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0),
                      ADD COLUMN IF NOT EXISTS uom_mix boolean NOT NULL DEFAULT false;

-- who works on a deal beside its owner: they see it, and its activities, whatever their role or branch would show them
CREATE TABLE deal_member (
  company_id text NOT NULL,
  deal_id    text NOT NULL,
  user_id    text NOT NULL,
  PRIMARY KEY (company_id, deal_id, user_id),
  FOREIGN KEY (company_id, deal_id) REFERENCES deal(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id) ON DELETE CASCADE
);
CREATE INDEX deal_member_user ON deal_member (company_id, user_id);
ALTER TABLE deal_member ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON deal_member USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- the company's own CRM limits; a company without a row uses the defaults
CREATE TABLE crm_setting (
  company_id    text PRIMARY KEY REFERENCES company(id),
  inactive_days int NOT NULL DEFAULT 14 CHECK (inactive_days BETWEEN 1 AND 365)
);
ALTER TABLE crm_setting ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON crm_setting USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
