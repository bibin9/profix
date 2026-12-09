-- HR time on the server (HR > Check-in, Site Muster and Punching Machines, full test 9 Dec): the day each person clocks
-- in and out, the foreman's daily roll call on a project site, and the biometric devices whose logs become check-ins.
-- The month's check-ins and approved musters update the attendance that payroll reads; site hours become timesheet entries.
ALTER TABLE employee ADD COLUMN IF NOT EXISTS punch_id text CHECK (punch_id IS NULL OR punch_id ~ '^[A-Za-z0-9-]{1,12}$');

CREATE TABLE punch_device (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  model      text NOT NULL,
  serial     text NOT NULL CHECK (length(serial) BETWEEN 1 AND 60),
  ip         text,
  branch_id  text,
  project_id text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  CHECK ((branch_id IS NULL) <> (project_id IS NULL))
);
CREATE UNIQUE INDEX punch_device_serial ON punch_device (company_id, lower(serial));

CREATE TABLE checkin (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  emp_id        text NOT NULL,
  work_date     date NOT NULL,
  time_in       text NOT NULL CHECK (time_in ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  time_out      text CHECK (time_out IS NULL OR time_out ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  project_id    text,
  source        text NOT NULL CHECK (source IN ('Device', 'Mobile', 'Manual')),
  device_id     text,
  note          text NOT NULL DEFAULT '',
  time_entry_id text,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, emp_id, work_date)
);

CREATE TABLE muster_sheet (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  project_id   text NOT NULL,
  work_date    date NOT NULL,
  status       text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Submitted', 'Approved')),
  created_by   text,
  submitted_by text,
  submitted_on date,
  approved_by  text,
  approved_on  date,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  UNIQUE (company_id, project_id, work_date),
  FOREIGN KEY (company_id, project_id) REFERENCES project(company_id, id)
);
CREATE TABLE muster_line (
  company_id    text NOT NULL,
  sheet_id      text NOT NULL,
  emp_id        text NOT NULL,
  mark          text NOT NULL CHECK (mark IN ('P', 'H', 'A')),
  ot            numeric(4,1) NOT NULL DEFAULT 0 CHECK (ot >= 0 AND ot <= 8),
  note          text NOT NULL DEFAULT '',
  from_device   boolean NOT NULL DEFAULT false,
  time_entry_id text,
  PRIMARY KEY (company_id, sheet_id, emp_id),
  FOREIGN KEY (company_id, sheet_id) REFERENCES muster_sheet(company_id, id),
  CHECK (mark = 'P' OR ot = 0)
);

CREATE TABLE punch_import (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  device_id   text NOT NULL,
  file        text NOT NULL,
  punches     int NOT NULL,
  created     int NOT NULL,
  updated     int NOT NULL,
  duplicates  int NOT NULL,
  skipped     int NOT NULL,
  unknown_ids text[] NOT NULL DEFAULT '{}',
  imported_by text,
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, device_id) REFERENCES punch_device(company_id, id)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['punch_device','checkin','muster_sheet','muster_line','punch_import'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
