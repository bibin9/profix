-- Every data import (such as a Tally export) is recorded once with its file's fingerprint, so the same
-- file cannot be posted twice. Opening invoices and bills from an import are marked as opening documents.
CREATE TABLE data_import (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  source      text NOT NULL,
  file_sha256 text NOT NULL,
  summary     jsonb NOT NULL,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, file_sha256)
);
ALTER TABLE data_import ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON data_import USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER data_import_append_only BEFORE UPDATE OR DELETE ON data_import FOR EACH ROW EXECUTE FUNCTION forbid_change();
ALTER TABLE sales_invoice ADD COLUMN opening boolean NOT NULL DEFAULT false;
ALTER TABLE purchase_bill ADD COLUMN opening boolean NOT NULL DEFAULT false;
