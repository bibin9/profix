-- Account groups (Tally style) and compound units on the server.

-- Your own account groups and sub-groups. The primary groups (Current Assets, Sundry Debtors, Indirect Expenses …)
-- are fixed and live in the code; a group here sits under a primary group or under another of your groups,
-- and takes its nature (Asset, Liability, Equity, Income, Expense) from the primary group at the top.
CREATE TABLE account_group (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL,
  parent_id  text NOT NULL,
  type       text NOT NULL CHECK (type IN ('Asset','Liability','Equity','Income','Expense')),
  version    integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX account_group_name ON account_group (company_id, lower(name));
ALTER TABLE account_group ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON account_group USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
-- The group an account is filed under: a primary group id (g-…) or one of the company's groups. Blank: by its code.
ALTER TABLE account ADD COLUMN group_id text;

-- Compound units: one `first` unit holds `factor` of the `second`, e.g. DZN of 12 PCS. Both are units of the company.
CREATE TABLE uom_compound (
  company_id text NOT NULL REFERENCES company(id),
  code       text NOT NULL,
  first      text NOT NULL,
  factor     numeric(18,6) NOT NULL CHECK (factor > 1),
  second     text NOT NULL CHECK (second <> first),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, code),
  UNIQUE (company_id, first, second, factor),
  FOREIGN KEY (company_id, first) REFERENCES uom(company_id, code),
  FOREIGN KEY (company_id, second) REFERENCES uom(company_id, code)
);
ALTER TABLE uom_compound ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON uom_compound USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The units the screens offer that companies did not have yet: dozen and pallet.
INSERT INTO uom (company_id, code, name, decimals) SELECT id, 'DZN', 'Dozen', 0 FROM company ON CONFLICT DO NOTHING;
INSERT INTO uom (company_id, code, name, decimals) SELECT id, 'PLT', 'Pallet', 0 FROM company ON CONFLICT DO NOTHING;
