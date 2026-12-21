-- BR-108 (20 Dec), point 6: the subject and message of each kind of document's email, set once by an administrator
-- with fields such as the customer's name, the document number and the amount. No row: PROfix's standard wording.
CREATE TABLE IF NOT EXISTS mail_template (
  company_id text NOT NULL REFERENCES company(id),
  doc_type   text NOT NULL,
  subject    text NOT NULL,
  body       text NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, doc_type)
);
ALTER TABLE mail_template ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON mail_template;
CREATE POLICY company_scope ON mail_template USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
