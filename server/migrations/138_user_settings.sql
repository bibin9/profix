-- Per-person settings (20 Dec, from the ServiceDesk screens the user shared): each person's display choices (menu style,
-- dark mode, look, text size, table spacing, language), the columns and column order they chose on each list, their
-- saved report views and their own dashboards were kept in one browser only. They now follow the person's login to any
-- computer or phone, and two people sharing a computer no longer share them.
--
-- Additive only: one new table. A person reads and writes only their own rows (the routes check the user), and row
-- security keeps every row inside its company. Nothing here changes a record, a report or a permission.
CREATE TABLE user_setting (
  company_id  text NOT NULL REFERENCES company(id),
  user_id     text NOT NULL,
  key         text NOT NULL CHECK (key ~ '^[a-z][a-z0-9-]{0,30}(\.[a-z0-9-]{1,60})?$'),
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id, key)
);
ALTER TABLE user_setting ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON user_setting USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
