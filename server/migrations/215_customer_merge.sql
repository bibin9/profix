-- CRM stage 1, customer 360: one customer entered twice is merged into the other. The one merged away is switched off and says
-- where it went; its quotations, orders, invoices, receipts and ledger entries stay as they were posted. Additive only.
ALTER TABLE party ADD COLUMN IF NOT EXISTS merged_into text, ADD COLUMN IF NOT EXISTS merged_on date, ADD COLUMN IF NOT EXISTS merged_by text;
ALTER TABLE party ADD CONSTRAINT party_merged_into FOREIGN KEY (company_id, merged_into) REFERENCES party(company_id, id);
ALTER TABLE party ADD CONSTRAINT party_merged_off CHECK (merged_into IS NULL OR (kind = 'customer' AND NOT active AND merged_into <> id));
CREATE INDEX IF NOT EXISTS party_merged ON party (company_id, merged_into) WHERE merged_into IS NOT NULL;
