-- Report attributes the sales reports group by: a customer's business type, customer type and slab (A to D),
-- and an item's brand, division, department and item type. Optional; blank when not used.
ALTER TABLE party ADD COLUMN category text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN customer_type text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN slab text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN brand text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN division text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN department text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN item_type text NOT NULL DEFAULT '';

-- Salesmen: a salesman is a user (invoices already record the user credited with the sale). The profile adds what
-- the salesman reports group by and measure against: code, area or route, branch, standing monthly target.
CREATE TABLE salesman_profile (
  company_id  text NOT NULL,
  user_id     text NOT NULL,
  code        text NOT NULL DEFAULT '',
  area        text NOT NULL DEFAULT '',
  branch_id   text,
  phone       text NOT NULL DEFAULT '',
  target      numeric(18,2) NOT NULL DEFAULT 0 CHECK (target >= 0),
  active      boolean NOT NULL DEFAULT true,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);
-- A target for one month, over the standing target.
CREATE TABLE salesman_target (
  company_id  text NOT NULL,
  user_id     text NOT NULL,
  month       text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  amount      numeric(18,2) NOT NULL CHECK (amount >= 0),
  set_by      text,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id, month),
  FOREIGN KEY (company_id, user_id) REFERENCES app_user(company_id, id)
);
ALTER TABLE salesman_profile ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON salesman_profile USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
ALTER TABLE salesman_target ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON salesman_target USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
