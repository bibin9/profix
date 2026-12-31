-- The commission logic builder (31 Dec): figures a company enters itself (a customer rating, an attendance score), for its own
-- commission rules, and commission of a period without a sale. Only adds.
-- To undo: drop the two tables, delete the earnings of kind 'period' and put the kind check of 330 back.
CREATE TABLE commission_figure (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  name        text NOT NULL,                    -- formulas use the name, so it stays as it is
  unit        text NOT NULL CHECK (unit IN ('amount','percent','number')),
  over        text NOT NULL DEFAULT 'sum' CHECK (over IN ('sum','average')),   -- how the months of a quarter or year come together
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX commission_figure_name ON commission_figure (company_id, lower(name));

-- one value for a salesman and month; a percentage is kept as typed, 85 for 85%
CREATE TABLE commission_figure_value (
  company_id  text NOT NULL,
  figure_id   text NOT NULL,
  user_id     text NOT NULL,
  month       text NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  value       numeric(18,4) NOT NULL,
  set_by      text,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, figure_id, user_id, month),
  FOREIGN KEY (company_id, figure_id) REFERENCES commission_figure(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['commission_figure','commission_figure_value'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

ALTER TABLE commission_earning DROP CONSTRAINT commission_earning_kind_check;
ALTER TABLE commission_earning ADD CONSTRAINT commission_earning_kind_check CHECK (kind IN ('invoice','credit','adjustment','period'));
