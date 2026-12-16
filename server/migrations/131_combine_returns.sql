-- Phase 3 (16 Dec): one return over several invoices or orders of a party. Each document keeps its own credit note
-- or debit note; the notes posted together in one step share a return_group so they show and print together.
ALTER TABLE credit_note ADD COLUMN IF NOT EXISTS return_group text;
ALTER TABLE purchase_return ADD COLUMN IF NOT EXISTS return_group text;
CREATE INDEX IF NOT EXISTS credit_note_return_group ON credit_note (company_id, return_group) WHERE return_group IS NOT NULL;
CREATE INDEX IF NOT EXISTS purchase_return_return_group ON purchase_return (company_id, return_group) WHERE return_group IS NOT NULL;
