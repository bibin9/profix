-- Masters: cost centres, the company's own lists (dynamic masters), and bank accounts.

-- Lists a company defines for itself, such as Warranty or Season. Values live in list_value under the
-- list's code ('u_' + a slug). applies_to says which masters show it as a field: item, customer, supplier.
CREATE TABLE list_def (
  company_id text NOT NULL REFERENCES company(id),
  list       text NOT NULL CHECK (list ~ '^u_[a-z0-9_]{1,40}$'),
  label      text NOT NULL,
  applies_to text[] NOT NULL DEFAULT '{}',
  active     boolean NOT NULL DEFAULT true,
  version    integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, list)
);
CREATE UNIQUE INDEX list_def_label ON list_def (company_id, lower(label));
ALTER TABLE list_def ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON list_def USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Cost centre on every master that drives postings, and on each journal line. Values from the cost_centre list.
ALTER TABLE item ADD COLUMN cost_centre text;
ALTER TABLE party ADD COLUMN cost_centre text;
ALTER TABLE journal_line ADD COLUMN cost_centre text;
CREATE INDEX journal_line_cc ON journal_line (company_id, cost_centre) WHERE cost_centre IS NOT NULL;
-- Values of the company's own lists on items and parties: { "u_warranty": "1 year" }.
ALTER TABLE item ADD COLUMN attrs jsonb NOT NULL DEFAULT '{}';
ALTER TABLE party ADD COLUMN attrs jsonb NOT NULL DEFAULT '{}';

-- A bank account master: the bank's details behind a bank ledger account.
CREATE TABLE bank_account (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  account      text NOT NULL,
  bank_name    text NOT NULL,
  account_name text NOT NULL DEFAULT '',
  account_no   text NOT NULL DEFAULT '',
  iban         text,
  swift        text,
  bank_branch  text NOT NULL DEFAULT '',
  currency     text NOT NULL DEFAULT 'AED',
  branch_id    text,
  cost_centre  text,
  active       boolean NOT NULL DEFAULT true,
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, account),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);
CREATE UNIQUE INDEX bank_account_iban ON bank_account (company_id, iban) WHERE iban IS NOT NULL;
ALTER TABLE bank_account ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON bank_account USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Existing companies: a cost centre for head office and each branch; brands, divisions, departments
-- and item types already typed on items become list values.
INSERT INTO list_value (company_id, list, code, name)
  SELECT id, 'cost_centre', 'HO', 'Head Office' FROM company ON CONFLICT DO NOTHING;
INSERT INTO list_value (company_id, list, code, name)
  SELECT company_id, 'cost_centre', code, name FROM branch ON CONFLICT DO NOTHING;
INSERT INTO list_value (company_id, list, code, name)
  SELECT DISTINCT company_id, 'brand', brand, brand FROM item WHERE brand <> '' ON CONFLICT DO NOTHING;
INSERT INTO list_value (company_id, list, code, name)
  SELECT DISTINCT company_id, 'division', division, division FROM item WHERE division <> '' ON CONFLICT DO NOTHING;
INSERT INTO list_value (company_id, list, code, name)
  SELECT DISTINCT company_id, 'department', department, department FROM item WHERE department <> '' ON CONFLICT DO NOTHING;
INSERT INTO list_value (company_id, list, code, name)
  SELECT DISTINCT company_id, 'item_type', item_type, item_type FROM item WHERE item_type <> '' ON CONFLICT DO NOTHING;
-- The bank ledger accounts companies already have get a bank master of their own.
INSERT INTO bank_account (company_id, id, account, bank_name, account_name)
  SELECT company_id, 'BA-' || code, code, name, name FROM account WHERE bank AND purpose IS DISTINCT FROM 'cash' AND purpose IS DISTINCT FROM 'till'
  ON CONFLICT DO NOTHING;
