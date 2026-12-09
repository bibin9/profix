-- Recruitment (HR > Recruitment) on the server: job openings and an applicant pipeline (applied, screening, interview,
-- offer, hired or rejected). Hiring adds the applicant to Employees with the pay that was offered.
CREATE TABLE job_opening (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  department  text NOT NULL DEFAULT '' CHECK (length(department) <= 60),
  branch_id   text NOT NULL,
  positions   int NOT NULL CHECK (positions BETWEEN 1 AND 500),
  pay_min     numeric(18,2) NOT NULL DEFAULT 0 CHECK (pay_min >= 0),
  pay_max     numeric(18,2) NOT NULL CHECK (pay_max > 0 AND pay_max >= pay_min),
  min_years   int NOT NULL DEFAULT 0 CHECK (min_years BETWEEN 0 AND 60),
  skills      text[] NOT NULL DEFAULT '{}',
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  status      text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','On hold','Filled','Closed')),
  opened      date NOT NULL,
  created_by  text,
  version     int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
CREATE TABLE job_applicant (
  company_id   text NOT NULL,
  id           text NOT NULL,
  job_id       text NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  nationality  text NOT NULL DEFAULT '' CHECK (length(nationality) <= 60),
  email        text NOT NULL DEFAULT '' CHECK (length(email) <= 120),
  phone        text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  source       text NOT NULL CHECK (source IN ('Referral','LinkedIn','Job board','Walk-in','Agency')),
  applied      date NOT NULL,
  years        int NOT NULL DEFAULT 0 CHECK (years BETWEEN 0 AND 60),
  skills       text[] NOT NULL DEFAULT '{}',
  expected     numeric(18,2) NOT NULL DEFAULT 0 CHECK (expected >= 0),
  stage        text NOT NULL DEFAULT 'Applied' CHECK (stage IN ('Applied','Screening','Interview','Offer','Hired','Rejected')),
  iv_date      date,
  iv_with      text,
  iv_score     int CHECK (iv_score BETWEEN 1 AND 5),
  iv_note      text,
  offer_basic  numeric(18,2),
  offer_housing numeric(18,2),
  offer_transport numeric(18,2),
  offer_join   date,
  offer_sent   date,
  reject_reason text,
  emp_id       text,
  created_by   text,
  version      int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, job_id) REFERENCES job_opening(company_id, id),
  FOREIGN KEY (company_id, emp_id) REFERENCES employee(company_id, id)
);
CREATE UNIQUE INDEX job_applicant_email ON job_applicant (company_id, job_id, lower(email)) WHERE email <> '';
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['job_opening','job_applicant'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
