-- Budgets on the server (Finance > Budget vs Actual, full test 9 Dec): a yearly amount per income or expense account,
-- for the whole company ('all') or one cost centre. Each change is kept in budget_change.
CREATE TABLE budget (
  company_id text NOT NULL REFERENCES company(id),
  year       text NOT NULL CHECK (year ~ '^\d{4}$'),
  account    text NOT NULL,
  cc         text NOT NULL CHECK (length(cc) BETWEEN 1 AND 60),
  amount     numeric(18,2) NOT NULL CHECK (amount >= 0),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, year, account, cc)
);
ALTER TABLE budget ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON budget USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
