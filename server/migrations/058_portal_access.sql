-- Customer portal access on the server (Sales > Customer Portal, full test 9 Dec): who at each customer is invited to
-- sign in, kept with who invited them and when; removing access keeps the row with who removed it.
CREATE TABLE portal_access (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  customer_id  text NOT NULL,
  email        text NOT NULL CHECK (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  invited_on   date NOT NULL,
  invited_by   text,
  revoked_on   date,
  revoked_by   text,
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX portal_access_customer ON portal_access (company_id, customer_id) WHERE revoked_on IS NULL;
CREATE UNIQUE INDEX portal_access_email ON portal_access (company_id, lower(email)) WHERE revoked_on IS NULL;
ALTER TABLE portal_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON portal_access USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
