-- Client 31 Dec: a cash sale is paid on the sales invoice itself, and the receipt keeps how it was paid (cash, card,
-- bank transfer, cheque). Additive: NULL is every receipt before this, and one that does not say.
ALTER TABLE customer_receipt ADD COLUMN IF NOT EXISTS pay_method text
  CHECK (pay_method IS NULL OR pay_method IN ('bank_transfer','cheque','card','cash','other'));
