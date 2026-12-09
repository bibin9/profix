-- Base currency chosen when a company is created (9 Dec). The books, reports and every amount are kept in it;
-- a document or a bank account may still be in another currency. Existing companies keep AED.
-- Once anything has been posted to the ledger the base currency is locked, so amounts already booked keep their meaning.

ALTER TABLE company ADD CONSTRAINT company_base_currency_code CHECK (base_currency ~ '^[A-Z]{3}$') NOT VALID;
ALTER TABLE company VALIDATE CONSTRAINT company_base_currency_code;

CREATE OR REPLACE FUNCTION company_base_currency_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.base_currency IS DISTINCT FROM OLD.base_currency
     AND EXISTS (SELECT 1 FROM journal WHERE company_id = OLD.id) THEN
    RAISE EXCEPTION 'The base currency cannot change after the first posting.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS company_base_currency_lock ON company;
CREATE TRIGGER company_base_currency_lock BEFORE UPDATE OF base_currency ON company
  FOR EACH ROW EXECUTE FUNCTION company_base_currency_lock();
