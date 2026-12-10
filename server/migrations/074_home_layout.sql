-- Personal Home dashboard (home redesign 10 Dec): which KPI cards and widgets a user shows on Home, in what order, size,
-- chart type and colour. One row per user per company. It holds only layout choices, never figures: every figure is
-- still worked out from the books with the user's own permissions, so a saved layout can never show more than the
-- role may see.
CREATE TABLE user_home_layout (
  company_id  text NOT NULL REFERENCES company(id),
  user_id     text NOT NULL,
  layout      jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id)
);
ALTER TABLE user_home_layout ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON user_home_layout USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
