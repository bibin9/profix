-- Corporate tax on the server (Finance > Corporate Tax, full test 9 Dec): the yearly adjustments Finance enters, and
-- the provision booked to the ledger (Dr Corporate Tax, Cr Corporate Tax Payable) as the estimate changes.
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, v.code, v.name, v.type, false, true, v.purpose FROM company c
 CROSS JOIN (VALUES ('2500','Corporate Tax Payable','Liability','ct_payable'), ('6900','Corporate Tax','Expense','ct_expense')) AS v(code, name, type, purpose)
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = v.purpose)
ON CONFLICT DO NOTHING;
CREATE TABLE ct_settings (
  company_id     text NOT NULL REFERENCES company(id),
  year           text NOT NULL CHECK (year ~ '^\d{4}$'),
  entertainment  numeric(18,2) NOT NULL DEFAULT 0 CHECK (entertainment >= 0),
  fines          numeric(18,2) NOT NULL DEFAULT 0 CHECK (fines >= 0),
  exempt_income  numeric(18,2) NOT NULL DEFAULT 0 CHECK (exempt_income >= 0),
  loss_bf        numeric(18,2) NOT NULL DEFAULT 0 CHECK (loss_bf >= 0),
  sbr            boolean NOT NULL DEFAULT false,
  updated_by     text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, year)
);
ALTER TABLE ct_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON ct_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
