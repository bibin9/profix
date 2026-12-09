-- Amortization (Finance > Amortization): a cost paid in advance (rent, insurance, licences) held in Prepaid Expenses
-- and charged to the P&L in equal monthly parts, the last month taking the rounding. Each month is posted once.
CREATE TABLE amortization (
  company_id       text NOT NULL,
  id               text NOT NULL,
  doc_no           text NOT NULL,
  name             text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  expense_account  text NOT NULL,
  prepaid_account  text NOT NULL,
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  start_month      text NOT NULL CHECK (start_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  months           integer NOT NULL CHECK (months BETWEEN 2 AND 120),
  branch_id        text NOT NULL,          -- the branch its journals post in
  cost_centre      text,                   -- a branch's id when charged to that branch; null: Head Office
  paid_from        text,
  open_journal_no  text,
  created_on       date NOT NULL,
  created_by       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE TABLE amortization_post (
  company_id       text NOT NULL,
  amortization_id  text NOT NULL,
  month            text NOT NULL,
  amount           numeric(18,2) NOT NULL CHECK (amount > 0),
  journal_no       text,
  posted_by        text,
  posted_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, amortization_id, month),
  FOREIGN KEY (company_id, amortization_id) REFERENCES amortization(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['amortization','amortization_post'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;
