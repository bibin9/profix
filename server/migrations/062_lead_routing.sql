-- Lead assignment rules on the server (CRM > Lead Scoring & Assignment, full test 9 Dec): a new lead with no owner goes
-- to a salesperson by city, or in turn (round robin). One row per company; next moves on with each lead given out.
CREATE TABLE lead_routing (
  company_id  text NOT NULL REFERENCES company(id),
  mode        text NOT NULL CHECK (mode IN ('manual', 'round-robin', 'by-city')),
  owners      jsonb NOT NULL DEFAULT '[]',
  city_owners jsonb NOT NULL DEFAULT '{}',
  next        int NOT NULL DEFAULT 0 CHECK (next >= 0),
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id)
);
ALTER TABLE lead_routing ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON lead_routing USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
