-- Round 8: the salesman chosen on a sales order is kept with the order, so the invoice raised from it carries the same
-- salesman, "Not tagged" (none) included, instead of the user who raised the order or posts the invoice.
--
-- Additive only: two new columns. salesman_set says the order was saved with a salesman choice (a salesman or none);
-- orders saved before this keep false, and their invoices keep the behaviour they had (the order's maker).
ALTER TABLE sales_order ADD COLUMN IF NOT EXISTS salesman_id text;
ALTER TABLE sales_order ADD COLUMN IF NOT EXISTS salesman_set boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  ALTER TABLE sales_order ADD CONSTRAINT sales_order_salesman FOREIGN KEY (company_id, salesman_id) REFERENCES app_user(company_id, id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
