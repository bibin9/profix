-- Appraisals on the server (HR > Appraisals, full test 9 Dec): a yearly review cycle; goals with weights for each person;
-- the employee scores themselves, then the manager; the weighted score gives a rating and a suggested pay rise, which HR
-- may apply to basic salary once.
CREATE TABLE appraisal_cycle (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  from_date   date NOT NULL,
  to_date     date NOT NULL CHECK (to_date >= from_date),
  status      text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Closed')),
  created_by  text,
  closed_by   text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE UNIQUE INDEX appraisal_cycle_one_open ON appraisal_cycle (company_id) WHERE status = 'Open';
CREATE TABLE appraisal (
  company_id   text NOT NULL,
  id           text NOT NULL,
  cycle_id     text NOT NULL,
  emp_id       text NOT NULL,
  reviewer     text NOT NULL,
  goals        jsonb NOT NULL,              -- [{ title, weight, self?, manager? }]
  status       text NOT NULL CHECK (status IN ('Goals set', 'Manager review', 'Completed')),
  self_note    text,
  manager_note text,
  score        numeric(4,2),
  rating       text,
  increment    numeric(5,2),
  applied_on   date,
  created_by   text,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, cycle_id, emp_id),
  FOREIGN KEY (company_id, cycle_id) REFERENCES appraisal_cycle(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['appraisal_cycle','appraisal'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
