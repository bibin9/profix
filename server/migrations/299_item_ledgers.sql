-- 26 Dec: an item may have its own ledger account for each kind of entry it posts (sales, sales return, cost of sales,
-- stock, goods in transit, received not billed, stock adjustment, price difference). A kind left out posts to the
-- company's usual account, exactly as before. Only adds.

-- { "sales": "4010", "cogs": "5010" }: kind → ledger account code
ALTER TABLE item ADD COLUMN IF NOT EXISTS ledgers jsonb NOT NULL DEFAULT '{}'::jsonb;

-- the kinds an account has ever been an item's own ledger for: it stays, so the reports keep reading old entries the same
-- way after an item goes back to the usual account
ALTER TABLE account ADD COLUMN IF NOT EXISTS item_use text[] NOT NULL DEFAULT '{}';

-- every change of an item's ledger, so a document posted before it can still be deleted or amended correctly
CREATE TABLE IF NOT EXISTS item_ledger_change (
  company_id   text NOT NULL REFERENCES company(id),
  id           bigserial,
  sku          text NOT NULL,
  kind         text NOT NULL,
  -- empty: the company's usual account
  from_account text,
  to_account   text,
  changed_by   text,
  changed_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS item_ledger_change_sku ON item_ledger_change (company_id, sku, kind, changed_at);
ALTER TABLE item_ledger_change ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON item_ledger_change;
CREATE POLICY company_scope ON item_ledger_change USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
