-- Report Builder on the server (20 Dec, from the ServiceDesk screens the user shared). A report made in the Report
-- Builder was kept only in the browser's demo books, so on the server Save said "not connected to the server yet".
-- Saved reports and the folders they are filed in are now kept for the company: for everyone, or for the person who
-- made them only. A saved report is only its layout (source, columns, filters, grouping, chart); whoever opens it sees
-- only the figures their own role may see.
--
-- Additive only: two new tables. Nothing existing changes.
CREATE TABLE report_folder (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  visibility  text NOT NULL DEFAULT 'global' CHECK (visibility IN ('global','private')),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id)
);
ALTER TABLE report_folder ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON report_folder USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE custom_report (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  source      text NOT NULL,
  spec        jsonb NOT NULL,
  visibility  text NOT NULL DEFAULT 'global' CHECK (visibility IN ('global','private')),
  folder_id   text,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX custom_report_folder ON custom_report (company_id, folder_id);
ALTER TABLE custom_report ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON custom_report USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
