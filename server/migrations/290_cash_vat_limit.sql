-- Cash payments and the input VAT limit (report step 11, phase A: record and warn).
--
-- From 1 Jan 2027 (Ministerial Decision No. 256 of 2026) input VAT may not be recoverable on a supply paid, or meant to
-- be paid, in cash when the supply is over AED 100,000, or when cash-paid supplies pass AED 1,000,000 in any 12 months
-- in a row. "Cash" is notes and coins, or any way of paying a bank cannot verify.
--
-- Additive only. Nothing here changes a posting or a VAT 201 figure.
--  * purchase_bill.pay_intent: how the bill is meant to be paid. NULL = not said ("method unknown"), which is what
--    every bill made before this has; unknown never counts as cash.
--  * purchase_bill.supply_date: the date of supply, when it differs from the bill date (NULL = the bill date).
--  * supplier_payment_method: how a payment was made, beside the payment (payments themselves cannot be changed once
--    saved). No row = worked out from the account it was paid from.
--  * cash_vat_settings: one row per company, only once someone changes a setting; no row = the defaults.

ALTER TABLE purchase_bill ADD COLUMN IF NOT EXISTS pay_intent text
  CHECK (pay_intent IS NULL OR pay_intent IN ('bank_transfer','cheque','card','cash','other'));
ALTER TABLE purchase_bill ADD COLUMN IF NOT EXISTS supply_date date;
CREATE TABLE IF NOT EXISTS supplier_payment_method (
  company_id  text NOT NULL,
  payment_id  text NOT NULL,
  pay_method  text NOT NULL CHECK (pay_method IN ('bank_transfer','cheque','card','cash','other')),
  set_by      text,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, payment_id),
  FOREIGN KEY (company_id, payment_id) REFERENCES supplier_payment(company_id, id)
);
ALTER TABLE supplier_payment_method ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON supplier_payment_method USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE IF NOT EXISTS cash_vat_settings (
  company_id      text PRIMARY KEY REFERENCES company(id),
  -- the payment methods that count as cash for this rule (cash itself always does)
  cash_methods    text[] NOT NULL DEFAULT ARRAY['cash','other']::text[],
  supply_limit    numeric(18,2) NOT NULL DEFAULT 100000 CHECK (supply_limit > 0),
  rolling_limit   numeric(18,2) NOT NULL DEFAULT 1000000 CHECK (rolling_limit > 0),
  effective_from  date NOT NULL DEFAULT DATE '2027-01-01',
  -- whether a supply's value is measured with its VAT ('gross') or without ('net'); open until FTA guidance
  measure         text NOT NULL DEFAULT 'gross' CHECK (measure IN ('gross','net')),
  updated_by      text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cash_vat_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON cash_vat_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- A factory reset keeps these settings, like the other settings tables.
-- 22 Dec: added to the list that is there when this runs, not written out in full, so the open PRs that each add a
-- table to it (cash VAT 153, e-invoicing 155, corporate tax 156) keep each other's names whatever order they merge in
DO $mig$
DECLARE kept text[] := factory_reset_kept();
BEGIN
  kept := kept || ARRAY(SELECT x FROM unnest(ARRAY['cash_vat_settings']::text[]) x WHERE NOT x = ANY(kept));
  EXECUTE format('CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text[]', kept));
END
$mig$;
