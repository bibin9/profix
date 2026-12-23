-- Client list 23 Dec (DN-03, DN-04): delivery without stock. Off everywhere until a company allows it in Workflow Studio
-- (sales rule deliverNoStock) and gives the right to a role. The Owner always has the right; the company rule still applies.
-- Only adds: every balance stays at or above zero unless such a delivery took it below.
ALTER TABLE role ADD COLUMN IF NOT EXISTS deliver_no_stock boolean NOT NULL DEFAULT false;

-- a balance may go below zero only where a delivery allowed to do so went out; anything else is still refused by the database
ALTER TABLE stock_balance ADD COLUMN IF NOT EXISTS may_minus boolean NOT NULL DEFAULT false;
ALTER TABLE stock_balance DROP CONSTRAINT stock_balance_on_hand_check;
ALTER TABLE stock_balance ADD CONSTRAINT stock_balance_on_hand_check CHECK (on_hand >= 0 OR may_minus);
ALTER TABLE item_cost ADD COLUMN IF NOT EXISTS may_minus boolean NOT NULL DEFAULT false;
ALTER TABLE item_cost DROP CONSTRAINT item_cost_qty_check;
ALTER TABLE item_cost ADD CONSTRAINT item_cost_qty_check CHECK (qty >= 0 OR may_minus);

-- What a receipt corrected: goods delivered before they were received left at the last cost, and the receipt that brought
-- them in moved the difference to cost of sales. Kept so that deleting the receipt puts it back.
CREATE TABLE stock_shortfall_cost (
  id         bigserial PRIMARY KEY,
  company_id text NOT NULL,
  sku        text NOT NULL,
  doc_id     text NOT NULL,
  doc_no     text NOT NULL,
  qty        numeric(18,4) NOT NULL,          -- how much of the receipt was already delivered
  amount     numeric(18,2) NOT NULL,          -- moved from Inventory to cost of sales (negative: back to Inventory)
  at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX stock_shortfall_cost_doc ON stock_shortfall_cost (company_id, doc_id);
ALTER TABLE stock_shortfall_cost ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON stock_shortfall_cost USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
