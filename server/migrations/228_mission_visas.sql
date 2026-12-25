-- Acceptance test 25 Dec (QAF-109): a mission (temporary work) permit is for one project, 90 days, renewable once.
ALTER TABLE employee ADD COLUMN mission_project_id text, ADD COLUMN mission_start date, ADD COLUMN mission_renewed boolean NOT NULL DEFAULT false,
  ADD FOREIGN KEY (company_id, mission_project_id) REFERENCES project (company_id, id);
