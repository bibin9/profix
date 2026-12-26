-- Report step 4 (21 Dec): a setup checklist for a new company, on its Home page, for its Owner.
-- One row per company that has the checklist. A company made before this migration has no row, so nothing changes for
-- it (Marwa Coast and every other existing company see their Home exactly as before). A company made from now on gets a
-- row in its "open" state when it is created. The steps tick themselves from the company's own records; the row keeps
-- only what a person chose: steps put off for later, steps marked done by hand, and whether the Owner hid the checklist.
CREATE TABLE setup_checklist (
  company_id   text PRIMARY KEY REFERENCES company(id),
  state        text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'hidden')),
  later        text[] NOT NULL DEFAULT '{}',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text
);
ALTER TABLE setup_checklist ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON setup_checklist USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
