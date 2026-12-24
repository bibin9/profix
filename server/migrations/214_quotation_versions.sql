-- CRM stage 1, quotations: a new version of a quotation already with the customer (or expired). The old one stays as it was
-- sent, marked revised, and can no longer be accepted. Additive only: a quotation nobody revises is as before.
ALTER TABLE quotation DROP CONSTRAINT IF EXISTS quotation_status_check;
ALTER TABLE quotation ADD CONSTRAINT quotation_status_check CHECK (status IN ('draft','ready','sent','accepted','lost','revised'));
-- root_id: the first version, on every later one; revision: 0 for the first, then 1, 2, ...
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS root_id text, ADD COLUMN IF NOT EXISTS revision int NOT NULL DEFAULT 0 CHECK (revision >= 0);
CREATE UNIQUE INDEX IF NOT EXISTS quotation_versions ON quotation (company_id, root_id, revision) WHERE root_id IS NOT NULL;
-- who at the customer accepted it and when, if it was noted (their purchase order number is on the sales order)
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS accepted_by text, ADD COLUMN IF NOT EXISTS accepted_on date;
