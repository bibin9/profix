-- CRM stage 1, leads: whether the lead is a company or a person, its TRN, the products it asked about, and merging two
-- leads that turn out to be the same. A merged lead stays stored with the lead it went into; its number still finds that lead.
ALTER TABLE crm_lead ADD COLUMN IF NOT EXISTS party_type text NOT NULL DEFAULT 'company' CHECK (party_type IN ('company','individual')),
                     ADD COLUMN IF NOT EXISTS trn text NOT NULL DEFAULT '' CHECK (length(trn) <= 20),
                     ADD COLUMN IF NOT EXISTS merged_into text, ADD COLUMN IF NOT EXISTS merged_on date, ADD COLUMN IF NOT EXISTS merged_by text;
CREATE INDEX IF NOT EXISTS crm_lead_merged ON crm_lead (company_id, merged_into) WHERE merged_into IS NOT NULL;
-- finding the same person again: the last nine digits of the number, however it was typed (+971 50 ..., 050 ...)
CREATE INDEX IF NOT EXISTS crm_lead_email ON crm_lead (company_id, lower(email)) WHERE email <> '';
CREATE INDEX IF NOT EXISTS crm_lead_phone ON crm_lead (company_id, right(regexp_replace(phone, '\D', '', 'g'), 9)) WHERE phone <> '';
CREATE INDEX IF NOT EXISTS crm_lead_trn ON crm_lead (company_id, trn) WHERE trn <> '';

CREATE TABLE crm_lead_item (
  company_id text NOT NULL,
  lead_id    text NOT NULL,
  line_no    int  NOT NULL,
  sku        text NOT NULL,
  qty        numeric(18,4) NOT NULL DEFAULT 1 CHECK (qty > 0),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  PRIMARY KEY (company_id, lead_id, line_no),
  FOREIGN KEY (company_id, lead_id) REFERENCES crm_lead(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku) ON UPDATE CASCADE
);
ALTER TABLE crm_lead_item ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON crm_lead_item USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
