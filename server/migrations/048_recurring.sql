-- Recurring transactions (Finance > Recurring): an invoice, bill or journal that repeats on a schedule. Each run makes a
-- real document through the same posting as the screens (sales invoice, expense bill, manual journal) and is kept
-- once per scheduled date, so nothing is created twice for one date.
CREATE TABLE recurring_profile (
  company_id   text NOT NULL,
  id           text NOT NULL,
  doc_no       text NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind         text NOT NULL CHECK (kind IN ('invoice','bill','journal')),
  frequency    text NOT NULL CHECK (frequency IN ('Weekly','Monthly','Quarterly','Half-yearly','Yearly')),
  start_date   date NOT NULL,
  end_date     date,
  next_run     date NOT NULL,
  status       text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Paused','Ended')),
  branch_id    text NOT NULL,
  memo         text NOT NULL DEFAULT '' CHECK (length(memo) <= 300),
  customer_id  text,
  supplier_id  text,
  account      text,
  net          numeric(18,2),
  supplier_ref text NOT NULL DEFAULT '' CHECK (length(supplier_ref) <= 40),
  lines        jsonb,      -- invoice: [{ sku, description, qty, price }]
  journal      jsonb,      -- journal: [{ account, debit, credit }]
  version      integer NOT NULL DEFAULT 1,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK (end_date IS NULL OR end_date >= start_date),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id)
);
CREATE TABLE recurring_run (
  company_id   text NOT NULL,
  profile_id   text NOT NULL,
  for_date     date NOT NULL,   -- the scheduled date it stands for
  doc_date     date NOT NULL,   -- the document's own date (earlier when created ahead of time)
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done')),
  doc_id       text,
  doc_no       text,
  total        numeric(18,2),
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, profile_id, for_date),
  FOREIGN KEY (company_id, profile_id) REFERENCES recurring_profile(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['recurring_profile','recurring_run'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
