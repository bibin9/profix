-- Multi-currency: the books stay in the company's base currency (AED). A document may be made in another currency:
-- it keeps that currency and the rate (base currency for 1 unit) on the day; its amounts are stored in AED.
-- Receipts and payments in a foreign currency keep the foreign amount, the day's rate and the realised difference.
CREATE TABLE fx_rate (
  company_id text NOT NULL,
  currency   text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  rate_date  date NOT NULL,
  rate       numeric(18,6) NOT NULL CHECK (rate > 0),
  set_by     text,
  set_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, currency, rate_date),
  FOREIGN KEY (company_id) REFERENCES company(id)
);
ALTER TABLE fx_rate ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON fx_rate USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotation','sales_order','sales_invoice','purchase_order','purchase_bill','journal']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS currency text CHECK (currency ~ ''^[A-Z]{3}$'')', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6) CHECK (fx_rate > 0)', t);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ((currency IS NULL) = (fx_rate IS NULL))', t, t || '_fx_pair');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['customer_receipt','supplier_payment']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS currency text CHECK (currency ~ ''^[A-Z]{3}$'')', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6) CHECK (fx_rate > 0)', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS fx_amount numeric(18,2)', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS fx_diff numeric(18,2)', t);
  END LOOP;
END $$;

-- Month-end revaluation of open foreign balances posts to its own account (reversed the next day).
INSERT INTO account (company_id, code, name, type, system, purpose)
SELECT c.id, '4310', 'Unrealised Exchange Gain / (Loss)', 'Income', true, 'fx_unrealised' FROM company c
 WHERE NOT EXISTS (SELECT 1 FROM account a WHERE a.company_id = c.id AND (a.code = '4310' OR a.purpose = 'fx_unrealised'));
