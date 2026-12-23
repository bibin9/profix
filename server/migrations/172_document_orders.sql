-- Workflow Studio 2A: the order of documents of each company, with a branch's own.
-- The choice itself lives in the setup versions (process_version.definition), as every other rule does; nothing to add there.
-- An invoice raised where payment comes before the goods keeps that, so a later change of the setup does not move it.
ALTER TABLE sales_invoice ADD COLUMN IF NOT EXISTS pay_first boolean NOT NULL DEFAULT false;
