-- Projects on the server (Projects > Projects, Tasks and Timesheets, full test 9 Dec): a job for a customer, billed by
-- the hour (time and materials) or as stages of a fixed contract; its tasks; and the hours people log against it.
-- Billing raises an ordinary sales invoice, so the hours billed carry its id and are never billed twice.
CREATE TABLE project (
  company_id     text NOT NULL REFERENCES company(id),
  id             text NOT NULL,
  doc_no         text NOT NULL,
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  customer_id    text NOT NULL,
  branch_id      text NOT NULL,
  manager_id     text,
  start_date     date NOT NULL,
  end_date       date NOT NULL CHECK (end_date >= start_date),
  billing        text NOT NULL CHECK (billing IN ('time', 'fixed')),
  rate           numeric(18,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  contract_value numeric(18,2) NOT NULL DEFAULT 0 CHECK (contract_value >= 0),
  budget_cost    numeric(18,2) NOT NULL DEFAULT 0 CHECK (budget_cost >= 0),
  status         text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'On hold', 'Completed')),
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK ((billing = 'time' AND rate > 0) OR (billing = 'fixed' AND contract_value > 0))
);
CREATE TABLE project_task (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  project_id  text NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  emp_id      text,
  due_date    date NOT NULL,
  est_hours   numeric(8,2) NOT NULL DEFAULT 0 CHECK (est_hours >= 0),
  status      text NOT NULL DEFAULT 'To do' CHECK (status IN ('To do', 'In progress', 'Done')),
  created_by  text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, project_id) REFERENCES project(company_id, id)
);
CREATE TABLE time_entry (
  company_id  text NOT NULL,
  id          text NOT NULL,
  project_id  text NOT NULL,
  task_id     text,
  emp_id      text NOT NULL,
  work_date   date NOT NULL,
  hours       numeric(5,2) NOT NULL CHECK (hours > 0 AND hours <= 16),
  billable    boolean NOT NULL,
  note        text NOT NULL DEFAULT '',
  invoice_id  text,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, project_id) REFERENCES project(company_id, id),
  FOREIGN KEY (company_id, task_id) REFERENCES project_task(company_id, id)
);
CREATE INDEX time_entry_emp_day ON time_entry (company_id, emp_id, work_date);
CREATE INDEX time_entry_project ON time_entry (company_id, project_id);
-- each invoice raised from a project: the hours it billed, or the stage of the contract
CREATE TABLE project_bill (
  company_id  text NOT NULL,
  project_id  text NOT NULL,
  invoice_id  text NOT NULL,
  hours       numeric(10,2),
  percent     numeric(5,2),
  net         numeric(18,2) NOT NULL,
  billed_by   text,
  PRIMARY KEY (company_id, invoice_id),
  FOREIGN KEY (company_id, project_id) REFERENCES project(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['project','project_task','time_entry','project_bill'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
