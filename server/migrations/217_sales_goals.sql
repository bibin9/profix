-- CRM stage 2b: targets beside each salesperson's monthly sales target. For a person, a team, a branch or the whole company; for a
-- month, a quarter or a year; on sales, gross profit, money collected, quantity of products or new customers. What is achieved is
-- never stored: it is read from the invoices and receipts. Additive only.
CREATE TABLE sales_goal (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  scope       text NOT NULL CHECK (scope IN ('person','team','branch','company')),
  scope_id    text NOT NULL DEFAULT '',
  metric      text NOT NULL CHECK (metric IN ('revenue','profit','collections','quantity','new_customers')),
  period      text NOT NULL CHECK (period IN ('month','quarter','year')),
  -- the first month of the period
  starts      text NOT NULL CHECK (starts ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- quantity: which products, by item or by category; neither is every product
  sku         text NOT NULL DEFAULT '',
  category    text NOT NULL DEFAULT '',
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  created_by  text,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, scope, scope_id, metric, period, starts, sku, category),
  CHECK ((scope = 'company') = (scope_id = '')),
  CHECK (metric = 'quantity' OR (sku = '' AND category = ''))
);

-- Commission plans: on what is collected (as before), on what is invoiced, or on gross profit, and an amount for each new customer.
ALTER TABLE commission_plan ADD COLUMN IF NOT EXISTS basis text NOT NULL DEFAULT 'collections' CHECK (basis IN ('collections','revenue','profit'));
ALTER TABLE commission_plan ADD COLUMN IF NOT EXISTS new_customer_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (new_customer_amount >= 0);
ALTER TABLE commission_run_line ADD COLUMN IF NOT EXISTS basis text NOT NULL DEFAULT 'collections', ADD COLUMN IF NOT EXISTS new_customers int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS incentive numeric(18,2) NOT NULL DEFAULT 0;
-- The sales manager agrees a month before Finance approves it (off unless switched on). It is agreed for the figures of that moment.
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS commission_agree boolean NOT NULL DEFAULT false;
CREATE TABLE commission_agreement (
  company_id text NOT NULL REFERENCES company(id),
  month      text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  total      numeric(18,2) NOT NULL,
  lines      jsonb NOT NULL,
  note       text NOT NULL DEFAULT '',
  agreed_by  text NOT NULL,
  agreed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, month)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['sales_goal','commission_agreement'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;
