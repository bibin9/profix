-- HR and payroll on the server (functionality list, item 7): employees and their documents, monthly attendance,
-- leave, the monthly payroll with its WPS salary file, end-of-service gratuity and the final settlement.

-- Accounts the payroll posts to. 2300 and 6400 are in the starting chart already without a purpose: give them one
-- where the company still has them, and add any that are missing.
UPDATE account a SET purpose = 'salaries_payable' WHERE a.code = '2300' AND a.purpose IS NULL
   AND NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = a.company_id AND x.purpose = 'salaries_payable');
UPDATE account a SET purpose = 'salaries_expense' WHERE a.code = '6400' AND a.purpose IS NULL
   AND NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = a.company_id AND x.purpose = 'salaries_expense');
INSERT INTO account (company_id, code, name, type, bank, system, purpose)
SELECT c.id, v.code, v.name, v.type, false, true, v.purpose FROM company c
  CROSS JOIN (VALUES ('2300', 'Salaries Payable', 'Liability', 'salaries_payable'),
                     ('6400', 'Salaries & Allowances', 'Expense', 'salaries_expense'),
                     ('2400', 'End-of-Service Provision', 'Liability', 'eosb_provision'),
                     ('6410', 'End-of-Service Gratuity', 'Expense', 'gratuity_expense'),
                     ('1290', 'Staff Advances', 'Asset', 'staff_advance')) AS v(code, name, type, purpose)
 WHERE NOT EXISTS (SELECT 1 FROM account x WHERE x.company_id = c.id AND x.purpose = v.purpose)
ON CONFLICT DO NOTHING;

CREATE TABLE employee (
  company_id      text NOT NULL REFERENCES company(id),
  id              text NOT NULL,
  emp_no          text NOT NULL,
  name            text NOT NULL,
  nationality     text NOT NULL DEFAULT '',
  department      text NOT NULL DEFAULT '',
  designation     text NOT NULL DEFAULT '',
  branch_id       text NOT NULL,
  join_date       date NOT NULL,
  status          text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Left')),
  left_on         date,
  leave_reason    text,
  email           text NOT NULL DEFAULT '',
  phone           text NOT NULL DEFAULT '',
  basic           numeric(18,2) NOT NULL CHECK (basic > 0),
  housing         numeric(18,2) NOT NULL DEFAULT 0 CHECK (housing >= 0),
  transport       numeric(18,2) NOT NULL DEFAULT 0 CHECK (transport >= 0),
  other           numeric(18,2) NOT NULL DEFAULT 0 CHECK (other >= 0),
  visa_type       text NOT NULL DEFAULT 'Employment',
  visa_expiry     date,
  eid_no          text NOT NULL DEFAULT '',
  eid_expiry      date,
  passport_no     text NOT NULL DEFAULT '',
  passport_expiry date,
  labor_card_no   text NOT NULL DEFAULT '',
  pay_method      text NOT NULL DEFAULT 'bank' CHECK (pay_method IN ('bank', 'card', 'cash')),
  bank_name       text NOT NULL DEFAULT '',
  iban            text NOT NULL DEFAULT '',
  routing_code    text NOT NULL DEFAULT '',
  leave_balance   numeric(8,2) NOT NULL DEFAULT 0,
  advance         numeric(18,2) NOT NULL DEFAULT 0 CHECK (advance >= 0),
  user_id         text,
  version         int NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, emp_no),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE UNIQUE INDEX employee_user ON employee (company_id, user_id) WHERE user_id IS NOT NULL;

-- Monthly attendance: days absent without leave, late arrivals and overtime hours. Locked once that month's payroll is approved.
CREATE TABLE attendance (
  company_id text NOT NULL REFERENCES company(id),
  emp_id     text NOT NULL,
  month      text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  absent     numeric(5,1) NOT NULL DEFAULT 0 CHECK (absent >= 0),
  late       int NOT NULL DEFAULT 0 CHECK (late >= 0),
  ot_hours   numeric(6,1) NOT NULL DEFAULT 0 CHECK (ot_hours >= 0),
  updated_by text,
  PRIMARY KEY (company_id, emp_id, month),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id)
);

CREATE TABLE leave_request (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  emp_id      text NOT NULL,
  type        text NOT NULL CHECK (type IN ('Annual', 'Sick', 'Unpaid')),
  from_date   date NOT NULL,
  to_date     date NOT NULL CHECK (to_date >= from_date),
  days        numeric(5,1) NOT NULL CHECK (days > 0),
  status      text NOT NULL DEFAULT 'Requested' CHECK (status IN ('Requested', 'Approved', 'Rejected', 'Cancelled')),
  note        text NOT NULL DEFAULT '',
  requested_by text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by  text,
  decided_at  timestamptz,
  decide_note text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id)
);

CREATE TABLE payroll_run (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  month        text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  status       text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Paid')),
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  approved_by  text,
  approved_on  date,
  paid_by      text,
  paid_on      date,
  bank_account text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  UNIQUE (company_id, month)
);
CREATE TABLE payroll_line (
  company_id        text NOT NULL REFERENCES company(id),
  run_id            text NOT NULL,
  emp_id            text NOT NULL,
  branch_id         text NOT NULL,
  basic             numeric(18,2) NOT NULL,
  housing           numeric(18,2) NOT NULL,
  transport         numeric(18,2) NOT NULL,
  other             numeric(18,2) NOT NULL,
  overtime          numeric(18,2) NOT NULL DEFAULT 0,
  commission        numeric(18,2) NOT NULL DEFAULT 0,
  unpaid_days       numeric(5,1) NOT NULL DEFAULT 0,
  absence_deduction numeric(18,2) NOT NULL DEFAULT 0,
  advance_deduction numeric(18,2) NOT NULL DEFAULT 0,
  gross             numeric(18,2) NOT NULL,
  net               numeric(18,2) NOT NULL,
  gratuity_accrual  numeric(18,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, run_id, emp_id),
  FOREIGN KEY (company_id, run_id) REFERENCES payroll_run(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id)
);

-- Approved sales commission is paid with payroll: the line remembers the payroll run that paid it.
ALTER TABLE commission_run_line ADD COLUMN paid_run_id text;

-- Salary advances given and the final settlement when someone leaves.
CREATE TABLE staff_advance (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  emp_id       text NOT NULL,
  amount       numeric(18,2) NOT NULL CHECK (amount > 0),
  bank_account text NOT NULL,
  note         text NOT NULL DEFAULT '',
  by_user      text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id)
);
CREATE TABLE final_settlement (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  doc_no        text NOT NULL,
  doc_date      date NOT NULL,
  emp_id        text NOT NULL,
  last_day      date NOT NULL,
  reason        text NOT NULL,
  years         numeric(8,2) NOT NULL,
  gratuity_days numeric(8,2) NOT NULL,
  gratuity      numeric(18,2) NOT NULL,
  leave_days    numeric(8,2) NOT NULL DEFAULT 0,
  leave_pay     numeric(18,2) NOT NULL DEFAULT 0,
  advance       numeric(18,2) NOT NULL DEFAULT 0,
  net           numeric(18,2) NOT NULL,
  bank_account  text NOT NULL,
  by_user       text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  UNIQUE (company_id, emp_id),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employee','attendance','leave_request','payroll_run','payroll_line','staff_advance','final_settlement'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
