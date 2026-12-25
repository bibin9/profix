-- Acceptance test 25 Dec (QAF-015): goods issued for a job, or brought back from it, name the project, so its cost and margin
-- take in the materials with the hours.
ALTER TABLE stock_adjustment ADD COLUMN project_id text;
ALTER TABLE stock_adjustment ADD FOREIGN KEY (company_id, project_id) REFERENCES project (company_id, id);
CREATE INDEX stock_adjustment_project ON stock_adjustment (company_id, project_id) WHERE project_id IS NOT NULL;
