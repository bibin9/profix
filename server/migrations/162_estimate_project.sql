-- 22 Dec: winning an estimate creates its project (contract value from the selling price, cost budget from the cost),
-- and the estimate keeps the link to it. Estimates won before this stay as they are (no project).
ALTER TABLE estimate ADD COLUMN project_id text;
ALTER TABLE estimate ADD CONSTRAINT estimate_project_fk FOREIGN KEY (company_id, project_id) REFERENCES project(company_id, id);
