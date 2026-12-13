-- Multi-currency accounting (MC-001). Additive only: nothing existing is removed or changes meaning.
-- The books stay in the company's base currency. A foreign-currency document now also keeps its own-currency total,
-- so the amount the customer or supplier sees (EUR 1,000.00) never drifts from base / rate rounding.

-- 1. Currency master (MC-02): the Currencies list keeps code, name and active; this adds symbol and decimal precision.
CREATE TABLE currency_detail (
  company_id text NOT NULL REFERENCES company(id),
  code       text NOT NULL CHECK (code ~ '^[A-Z]{3}$'),
  symbol     text NOT NULL DEFAULT '' CHECK (length(symbol) <= 8),
  decimals   smallint NOT NULL DEFAULT 2 CHECK (decimals BETWEEN 0 AND 3),
  version    integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, code)
);
ALTER TABLE currency_detail ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON currency_detail USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- ISO 4217 minor units for the currencies every company starts with (three for the Gulf dinars and the Omani rial).
INSERT INTO currency_detail (company_id, code, symbol, decimals)
SELECT v.company_id, v.code,
       CASE v.code WHEN 'AED' THEN 'د.إ' WHEN 'USD' THEN '$' WHEN 'EUR' THEN '€' WHEN 'GBP' THEN '£' WHEN 'INR' THEN '₹' WHEN 'SAR' THEN '﷼'
                   WHEN 'OMR' THEN 'ر.ع.' WHEN 'QAR' THEN 'ر.ق' WHEN 'KWD' THEN 'د.ك' WHEN 'BHD' THEN '.د.ب' WHEN 'CNY' THEN '¥' WHEN 'JPY' THEN '¥' ELSE '' END,
       CASE WHEN v.code IN ('KWD','BHD','OMR','JOD','TND','LYD','IQD') THEN 3 WHEN v.code IN ('JPY','KRW','VND','CLP','ISK','UGX') THEN 0 ELSE 2 END
  FROM list_value v WHERE v.list = 'currency' AND v.code ~ '^[A-Z]{3}$'
ON CONFLICT DO NOTHING;

-- 2. The own-currency total of a foreign document. Set by the server when the document is priced in its currency;
--    otherwise (and whenever its base total changes without it) worked out as base total / rate.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotation','sales_order','sales_invoice','purchase_order','purchase_bill']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS fx_total numeric(18,4)', t);
    EXECUTE format('UPDATE %I SET fx_total = round(total / fx_rate, 2) WHERE currency IS NOT NULL AND fx_total IS NULL', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION doc_fx_total() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.currency IS NULL THEN NEW.fx_total := NULL; RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.fx_total IS NULL THEN NEW.fx_total := round(NEW.total / NEW.fx_rate, 2); END IF;
  ELSIF NEW.fx_total IS DISTINCT FROM OLD.fx_total AND NEW.fx_total IS NOT NULL THEN
    NULL; -- the server set the own-currency total with this change: keep it
  ELSIF NEW.fx_total IS NULL OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.fx_rate IS DISTINCT FROM OLD.fx_rate
     OR NEW.total IS DISTINCT FROM OLD.total THEN
    -- tagged, re-rated or re-priced without a new own-currency total: keep the two in step
    NEW.fx_total := round(NEW.total / NEW.fx_rate, 2);
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotation','sales_order','sales_invoice','purchase_order','purchase_bill']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_fx_total', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION doc_fx_total()', t || '_fx_total', t);
  END LOOP;
END $$;

-- 3. Credit notes and purchase returns (debit notes) in a currency (MC-03). Against an invoice or bill they take its
--    currency and rate, and its own-currency amount in proportion; without one, the currency chosen on them.
ALTER TABLE credit_note ADD COLUMN IF NOT EXISTS currency text CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE credit_note ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6) CHECK (fx_rate > 0);
ALTER TABLE credit_note ADD COLUMN IF NOT EXISTS fx_total numeric(18,4);
ALTER TABLE purchase_return ADD COLUMN IF NOT EXISTS currency text CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE purchase_return ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6) CHECK (fx_rate > 0);
ALTER TABLE purchase_return ADD COLUMN IF NOT EXISTS fx_total numeric(18,4);

-- (one function per table: plpgsql does not short-circuit, so a field the other table lacks must never be named)
CREATE OR REPLACE FUNCTION credit_note_fx() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text; r numeric; ft numeric; tot numeric;
BEGIN
  IF NEW.currency IS NULL AND NEW.invoice_id IS NOT NULL THEN
    SELECT currency, fx_rate, fx_total, total INTO c, r, ft, tot FROM sales_invoice WHERE company_id = NEW.company_id AND id = NEW.invoice_id;
    IF c IS NOT NULL THEN
      NEW.currency := c; NEW.fx_rate := r;
      NEW.fx_total := CASE WHEN tot > 0 AND ft IS NOT NULL THEN round(ft * NEW.total / tot, 2) ELSE round(NEW.total / r, 2) END;
    END IF;
  ELSIF NEW.currency IS NOT NULL AND NEW.fx_total IS NULL THEN
    NEW.fx_total := round(NEW.total / NEW.fx_rate, 2);
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION purchase_return_fx() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c text; r numeric; ft numeric; tot numeric;
BEGIN
  IF NEW.currency IS NULL THEN
    IF NEW.bill_id IS NOT NULL THEN
      SELECT currency, fx_rate, fx_total, total INTO c, r, ft, tot FROM purchase_bill WHERE company_id = NEW.company_id AND id = NEW.bill_id;
    ELSIF NEW.po_id IS NOT NULL THEN
      SELECT currency, fx_rate, fx_total, total INTO c, r, ft, tot FROM purchase_order WHERE company_id = NEW.company_id AND id = NEW.po_id;
    END IF;
    IF c IS NOT NULL THEN
      NEW.currency := c; NEW.fx_rate := r;
      NEW.fx_total := CASE WHEN tot > 0 AND ft IS NOT NULL THEN round(ft * NEW.total / tot, 2) ELSE round(NEW.total / r, 2) END;
    END IF;
  ELSIF NEW.fx_total IS NULL THEN
    NEW.fx_total := round(NEW.total / NEW.fx_rate, 2);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER credit_note_fx BEFORE INSERT ON credit_note FOR EACH ROW EXECUTE FUNCTION credit_note_fx();
CREATE TRIGGER purchase_return_fx BEFORE INSERT ON purchase_return FOR EACH ROW EXECUTE FUNCTION purchase_return_fx();

-- 4. Each part of a foreign receipt or payment: the amount in the document's currency and the document's own rate,
--    and the exchange difference on that part (MC-05, MC-06).
ALTER TABLE customer_receipt_allocation ADD COLUMN IF NOT EXISTS fx_amount numeric(18,4);
ALTER TABLE customer_receipt_allocation ADD COLUMN IF NOT EXISTS doc_rate numeric(18,6);
ALTER TABLE customer_receipt_allocation ADD COLUMN IF NOT EXISTS fx_diff numeric(18,2);
ALTER TABLE supplier_payment_allocation ADD COLUMN IF NOT EXISTS fx_amount numeric(18,4);
ALTER TABLE supplier_payment_allocation ADD COLUMN IF NOT EXISTS doc_rate numeric(18,6);
ALTER TABLE supplier_payment_allocation ADD COLUMN IF NOT EXISTS fx_diff numeric(18,2);

-- 5. Reversal of a receipt or payment (MC-06): the original stays as it was posted; the reversal is its own record and
--    its own journal, which mirrors the original's (bank, customer or supplier, exchange difference). Once only.
CREATE TABLE settlement_reversal (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('customer_receipt','supplier_payment')),
  source_id   text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  reason      text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  journal_id  text,
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, kind, source_id)
);
ALTER TABLE settlement_reversal ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON settlement_reversal USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER settlement_reversal_append_only BEFORE UPDATE OR DELETE ON settlement_reversal FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- 6. Revaluation runs (MC-09): a run can be cancelled (its journal and its next-day reversal are both reversed) once,
--    with the reason, by finance. The cancel is its own record.
CREATE TABLE fx_revaluation_cancel (
  company_id  text NOT NULL REFERENCES company(id),
  run_id      text NOT NULL,
  reason      text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  cancelled_by text,
  cancelled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, run_id)
);
ALTER TABLE fx_revaluation_cancel ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON fx_revaluation_cancel USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER fx_revaluation_cancel_append_only BEFORE UPDATE OR DELETE ON fx_revaluation_cancel FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- 7. A factory reset keeps the currency master (setup, like the Currencies list itself).
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail']::text[]
$$;

-- 8. Receipts and payments keep the foreign amount to the currency's own decimals (three for KWD, BHD, OMR).
-- compat: widening only (numeric(18,2) to numeric(18,4)): every stored amount keeps its exact value, no view or index
-- depends on these columns, and the receipt and payment screens and reports read them as text, so old rows read the same.
ALTER TABLE customer_receipt ALTER COLUMN fx_amount TYPE numeric(18,4); -- compat: widening, values unchanged
ALTER TABLE supplier_payment ALTER COLUMN fx_amount TYPE numeric(18,4); -- compat: widening, values unchanged
