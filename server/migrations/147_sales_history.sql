-- 21 Dec (stationery wholesaler's checklist, points 10.5 and 10.6): past sales brought in from Tally (Day Book sales
-- vouchers), so each customer's old rates show in Customer Last Rates, in the line's price history and on a new order
-- line from the first day. Kept apart from PROfix's own invoices: these rows post nothing, change no stock and no
-- balance, and are never edited (the application role may not update them).
-- Additive only: one new table.
CREATE TABLE IF NOT EXISTS sales_history (
  company_id  text NOT NULL REFERENCES company(id),
  id          bigserial,
  import_id   text NOT NULL,
  source      text NOT NULL DEFAULT 'tally',
  doc_date    date NOT NULL,
  voucher_no  text NOT NULL,
  party_id    text NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit        text NOT NULL DEFAULT '',
  rate        numeric(18,4) NOT NULL CHECK (rate >= 0),
  discount_pct numeric(7,4) NOT NULL DEFAULT 0,
  amount      numeric(16,2) NOT NULL,
  -- the names as Tally wrote them, so a row can always be traced back to the voucher
  party_name  text NOT NULL,
  item_name   text NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX IF NOT EXISTS sales_history_party_sku ON sales_history (company_id, party_id, sku, doc_date DESC);
CREATE INDEX IF NOT EXISTS sales_history_sku ON sales_history (company_id, sku, doc_date DESC);
ALTER TABLE sales_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON sales_history;
CREATE POLICY company_scope ON sales_history USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
