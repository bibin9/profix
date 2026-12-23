-- Client list 23 Dec (DA-02 to DA-06): customer deposits set against invoices automatically (a rule in Workflow Studio,
-- off until switched on), and an allocation taken back or moved to another invoice. Both tables stay append-only: taking
-- one back adds a row of the opposite amount that names the row it reverses, so every sum over them stays right.
ALTER TABLE party_advance_use DROP CONSTRAINT IF EXISTS party_advance_use_kind_check;
ALTER TABLE party_advance_use DROP CONSTRAINT IF EXISTS party_advance_use_amount_check;
ALTER TABLE party_advance_use DROP CONSTRAINT IF EXISTS party_advance_use_check;
ALTER TABLE party_advance_use DROP CONSTRAINT IF EXISTS party_advance_use_vat_check;
ALTER TABLE party_advance_use ADD COLUMN IF NOT EXISTS reverses text;
ALTER TABLE party_advance_use ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false;
ALTER TABLE party_advance_use ADD CONSTRAINT party_advance_use_kind_check CHECK (
  (kind = 'apply' AND doc_id IS NOT NULL AND amount > 0 AND vat >= 0 AND reverses IS NULL)
  OR (kind = 'refund' AND bank_account IS NOT NULL AND amount > 0 AND vat >= 0 AND reverses IS NULL)
  OR (kind = 'release' AND doc_id IS NOT NULL AND amount < 0 AND vat <= 0 AND reverses IS NOT NULL));
-- one allocation is taken back once
CREATE UNIQUE INDEX IF NOT EXISTS party_advance_use_reverses ON party_advance_use (company_id, reverses) WHERE reverses IS NOT NULL;
CREATE INDEX IF NOT EXISTS party_advance_use_doc ON party_advance_use (company_id, doc_id);
ALTER TABLE advance_application DROP CONSTRAINT IF EXISTS advance_application_amount_check;
ALTER TABLE advance_application ADD COLUMN IF NOT EXISTS reverses text;
ALTER TABLE advance_application ADD CONSTRAINT advance_application_amount_check CHECK ((amount > 0 AND reverses IS NULL) OR (amount < 0 AND reverses IS NOT NULL));
