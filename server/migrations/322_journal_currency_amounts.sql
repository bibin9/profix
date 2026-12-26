-- 26 Dec: a journal entered in a foreign currency keeps each line's amount in that currency, as typed (debit and credit
-- stay the base-currency value in the books). Lines posted before have none: they are shown as debit or credit / rate.
ALTER TABLE journal_line ADD COLUMN IF NOT EXISTS fx_amount numeric(18,4) CHECK (fx_amount >= 0);

-- A repeating journal entered in a foreign currency: its amounts are in this currency. Empty = the base currency, as before.
ALTER TABLE recurring_profile ADD COLUMN IF NOT EXISTS currency text;
ALTER TABLE recurring_profile ADD COLUMN IF NOT EXISTS fx_rate numeric(18,6) CHECK (fx_rate > 0);

-- The label amount of a draft still open is in the base currency, like every other draft; foreign journals were kept in
-- the currency typed.
UPDATE posting_draft d SET amount = round(d.amount * (d.payload->'fx'->>'rate')::numeric, 2)
  FROM company c
 WHERE c.id = d.company_id AND d.doc_type = 'journal' AND d.path = '/journals' AND d.status = 'draft' AND d.amount IS NOT NULL
   AND d.payload->'fx'->>'currency' IS NOT NULL AND d.payload->'fx'->>'currency' <> c.base_currency
   AND d.payload->'fx'->>'rate' ~ '^[0-9]+(\.[0-9]+)?$';
