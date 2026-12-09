-- Bank rules and bank statement lines on the server. A rule books a statement line whose narrative holds all its words
-- to one account (VAT split out if ticked); rules are tried in priority order. Statement lines come from an imported
-- bank file; each is matched once, to a book entry, a new receipt, a rule's journal or a bank charge.
CREATE TABLE bank_rule (
  company_id text NOT NULL,
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  contains   text[] NOT NULL CHECK (cardinality(contains) BETWEEN 1 AND 10),
  direction  text NOT NULL CHECK (direction IN ('Money out','Money in','Either')),
  account    text NOT NULL,
  vat        boolean NOT NULL DEFAULT false,
  memo       text NOT NULL DEFAULT '' CHECK (length(memo) <= 140),
  active     boolean NOT NULL DEFAULT true,
  priority   int NOT NULL,
  used       int NOT NULL DEFAULT 0,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  version    int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);

CREATE TABLE bank_feed_line (
  company_id  text NOT NULL,
  id          text NOT NULL,
  account     text NOT NULL,
  line_date   date NOT NULL,
  narrative   text NOT NULL CHECK (length(narrative) <= 120),
  amount      numeric(18,2) NOT NULL CHECK (amount <> 0),
  format      text NOT NULL DEFAULT '',
  matched_kind text CHECK (matched_kind IN ('ledger','receipt','charge','rule')),
  matched_key  text,
  matched_doc  text,
  matched_by   text,
  matched_at   timestamptz,
  imported_by text,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code),
  CHECK ((matched_kind IS NULL) = (matched_key IS NULL))
);
CREATE INDEX bank_feed_line_acc ON bank_feed_line (company_id, account, line_date);
CREATE UNIQUE INDEX bank_feed_line_key ON bank_feed_line (company_id, account, matched_key) WHERE matched_key IS NOT NULL;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['bank_rule','bank_feed_line'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
