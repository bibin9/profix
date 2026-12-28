-- Sales Commission Management (28 Dec): commission rules that each company sets up itself, with their versions, the commission
-- earned on every sale, approval sheets, settlements and settings. Only adds: the monthly plans of Sales Commissions
-- (commission_plan, commission_run) stay as they are, and a sale already approved there is never counted again here.
-- To undo: drop the tables below, put the approval_request check of 194 back and drop payroll_line's new use of settlements.

-- how the company books and pays commission; one row per company, made with the first change
CREATE TABLE commission_setting (
  company_id       text PRIMARY KEY REFERENCES company(id),
  expense_account  text,                       -- empty: the account with the purpose commission_expense
  payable_account  text,                       -- empty: the account with the purpose commission_payable
  stage            text NOT NULL DEFAULT 'approved' CHECK (stage IN ('earned','approved','settled')),
  settle_by        text NOT NULL DEFAULT 'payroll' CHECK (settle_by IN ('payroll','payment')),
  auto_calculate   boolean NOT NULL DEFAULT true,
  last_run_at      timestamptz,
  version          integer NOT NULL DEFAULT 1,
  updated_by       text,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, expense_account) REFERENCES account(company_id, code),
  FOREIGN KEY (company_id, payable_account) REFERENCES account(company_id, code)
);

CREATE TABLE commission_policy (
  company_id     text NOT NULL REFERENCES company(id),
  id             text NOT NULL,
  code           text NOT NULL,
  status         text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Active','Inactive')),
  inactive_from  date,                         -- sales from this date on are left out while it is inactive
  version_no     integer NOT NULL DEFAULT 1,   -- the latest version
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, code)
);

-- every rule of a policy as it stood: a change is a new version, and what was approved stays with the version it was worked out on
CREATE TABLE commission_policy_version (
  company_id     text NOT NULL,
  policy_id      text NOT NULL,
  version_no     integer NOT NULL,
  name           text NOT NULL,
  priority       integer NOT NULL,
  effective_from date NOT NULL,
  effective_to   date,
  applies_from   date NOT NULL,                -- the first period that starts on or after this day uses the version
  config         jsonb NOT NULL,
  reason         text NOT NULL DEFAULT '',
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, policy_id, version_no),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (company_id, policy_id) REFERENCES commission_policy(company_id, id) ON DELETE CASCADE
);

-- a period with approved commission stays on the version it was approved on, until someone recalculates it with a reason
CREATE TABLE commission_period_version (
  company_id    text NOT NULL,
  policy_id     text NOT NULL,
  period_start  date NOT NULL,
  version_no    integer NOT NULL,
  reason        text NOT NULL DEFAULT '',
  set_by        text,
  set_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, policy_id, period_start),
  FOREIGN KEY (company_id, policy_id, version_no) REFERENCES commission_policy_version(company_id, policy_id, version_no)
);

-- several salesmen on one invoice, each with a share; without rows the invoice is its salesman's alone
CREATE TABLE commission_invoice_share (
  company_id  text NOT NULL,
  invoice_id  text NOT NULL,
  user_id     text NOT NULL,
  percent     numeric(6,3) NOT NULL CHECK (percent > 0 AND percent <= 100),
  set_by      text,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, invoice_id, user_id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);

-- what one salesman earns under one policy on one sale (or by hand). Each amount is where the row stands now: worked out, released by
-- the policy's condition, approved, settled, and booked as an expense. Only the difference to what is approved goes for approval.
CREATE TABLE commission_earning (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  policy_id     text,                          -- empty for an adjustment made by hand
  version_no    integer,
  period_start  date NOT NULL,
  period_end    date NOT NULL,
  user_id       text NOT NULL,                 -- who is paid
  seller_id     text NOT NULL,                 -- who sold (another person when the policy shares it)
  kind          text NOT NULL CHECK (kind IN ('invoice','credit','adjustment')),
  ref_id        text NOT NULL,                 -- the invoice, the credit note, or the adjustment itself
  doc_no        text NOT NULL,
  doc_date      date NOT NULL,
  customer_id   text,
  branch_id     text NOT NULL,
  sales         numeric(18,2) NOT NULL DEFAULT 0,
  profit        numeric(18,2) NOT NULL DEFAULT 0,
  collected     numeric(18,2) NOT NULL DEFAULT 0,
  quantity      numeric(18,4) NOT NULL DEFAULT 0,
  calculated    numeric(18,2) NOT NULL DEFAULT 0,
  released      numeric(18,2) NOT NULL DEFAULT 0,
  approved      numeric(18,2) NOT NULL DEFAULT 0,
  settled       numeric(18,2) NOT NULL DEFAULT 0,
  booked        numeric(18,2) NOT NULL DEFAULT 0,   -- the expense in the ledger
  refused       numeric(18,2),                      -- the amount turned down; it is not sent again until it changes or is sent back
  waits         text NOT NULL DEFAULT '',           -- what the release still waits for
  reason        text NOT NULL DEFAULT '',
  detail        jsonb NOT NULL DEFAULT '{}',
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  CHECK ((kind = 'adjustment') = (policy_id IS NULL)),
  CHECK (kind <> 'adjustment' OR reason <> ''),
  FOREIGN KEY (company_id, policy_id, version_no) REFERENCES commission_policy_version(company_id, policy_id, version_no),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id),
  FOREIGN KEY (company_id, seller_id) REFERENCES app_user(company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
-- the same sale is never counted twice for one person under one policy in one period
CREATE UNIQUE INDEX commission_earning_once ON commission_earning (company_id, policy_id, period_start, user_id, seller_id, kind, ref_id) WHERE policy_id IS NOT NULL;
CREATE INDEX commission_earning_user ON commission_earning (company_id, user_id, period_start);
CREATE INDEX commission_earning_ref ON commission_earning (company_id, ref_id);

-- an approval sheet: one salesman's commission sent for approval (Draft, Submitted, Approved, Rejected)
CREATE TABLE commission_sheet (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  doc_no        text NOT NULL,
  doc_date      date NOT NULL,
  user_id       text NOT NULL,
  status        text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Submitted','Approved','Rejected')),
  total         numeric(18,2) NOT NULL,
  note          text NOT NULL DEFAULT '',
  reason        text NOT NULL DEFAULT '',
  version       integer NOT NULL DEFAULT 1,
  process_snapshot_id text,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  submitted_by  text,
  submitted_at  timestamptz,
  decided_by    text,
  decided_at    timestamptz,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);
CREATE TABLE commission_sheet_line (
  company_id  text NOT NULL,
  sheet_id    text NOT NULL,
  earning_id  text NOT NULL,
  amount      numeric(18,2) NOT NULL,
  version_no  integer,
  open        boolean NOT NULL DEFAULT true,   -- false once the sheet is approved or rejected
  PRIMARY KEY (company_id, sheet_id, earning_id),
  FOREIGN KEY (company_id, sheet_id) REFERENCES commission_sheet(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, earning_id) REFERENCES commission_earning(company_id, id)
);
-- one open sheet at a time for the same commission
CREATE UNIQUE INDEX commission_sheet_line_open ON commission_sheet_line (company_id, earning_id) WHERE open;

-- what is paid to one salesman, by payment voucher or with payroll (Draft, Submitted, Paid, Cancelled)
CREATE TABLE commission_settlement (
  company_id       text NOT NULL REFERENCES company(id),
  id               text NOT NULL,
  doc_no           text NOT NULL,
  doc_date         date NOT NULL,
  user_id          text NOT NULL,
  method           text NOT NULL CHECK (method IN ('payroll','payment')),
  status           text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Submitted','Paid','Cancelled')),
  total            numeric(18,2) NOT NULL CHECK (total > 0),
  bank_account     text,
  reference        text NOT NULL DEFAULT '',
  note             text NOT NULL DEFAULT '',
  reason           text NOT NULL DEFAULT '',
  payable_account  text,                       -- the account it was owed on, for payroll to clear
  paid_run_id      text,
  created_by       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  submitted_by     text,
  submitted_at     timestamptz,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK (method = 'payroll' OR bank_account IS NOT NULL),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id),
  FOREIGN KEY (company_id, paid_run_id) REFERENCES payroll_run(company_id, id)
);
CREATE TABLE commission_settlement_line (
  company_id     text NOT NULL,
  settlement_id  text NOT NULL,
  earning_id     text NOT NULL,
  amount         numeric(18,2) NOT NULL,
  open           boolean NOT NULL DEFAULT true,  -- false once submitted or cancelled
  PRIMARY KEY (company_id, settlement_id, earning_id),
  FOREIGN KEY (company_id, settlement_id) REFERENCES commission_settlement(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, earning_id) REFERENCES commission_earning(company_id, id)
);
CREATE UNIQUE INDEX commission_settlement_line_open ON commission_settlement_line (company_id, earning_id) WHERE open;

-- each calculation, automatic or by hand
CREATE TABLE commission_calculation (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  how          text NOT NULL CHECK (how IN ('automatic','manual','recalculation')),
  period_from  date,
  period_to    date,
  reason       text NOT NULL DEFAULT '',
  sales        integer NOT NULL DEFAULT 0,
  changed      integer NOT NULL DEFAULT 0,
  total        numeric(18,2) NOT NULL DEFAULT 0,
  run_by       text,
  run_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['commission_setting','commission_policy','commission_policy_version','commission_period_version','commission_invoice_share',
    'commission_earning','commission_sheet','commission_sheet_line','commission_settlement','commission_settlement_line','commission_calculation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- the companies whose commission is due to be worked out again (the timer of src/index.ts): once an hour, while a policy has been in use
CREATE FUNCTION commission_companies_due() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT p.company_id FROM commission_policy p LEFT JOIN commission_setting s ON s.company_id = p.company_id
   WHERE p.status <> 'Draft' AND COALESCE(s.auto_calculate, true) AND COALESCE(s.last_run_at, '-infinity') < now() - interval '55 minutes'
$$;

-- an approval sheet can wait for the approvals of Process Setup first, like payroll
ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return',
                      'delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost',
                      'material_request','expense_claim','leave','payroll','commission','customer','supplier','item'));
