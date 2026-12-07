-- Stock valuation per company: weighted (moving) average, the default, or first in, first out.
-- valuation_from: the date the method took effect. Stock movements dated before it are refused, so costs
-- already worked out under the old method never change.
ALTER TABLE company
  ADD COLUMN valuation      text NOT NULL DEFAULT 'average' CHECK (valuation IN ('average', 'fifo')),
  ADD COLUMN valuation_from date;

-- FIFO cost layers: each lot of new stock with what is left of it and its cost. Company-wide per item,
-- as the average is. Used only while the company is on FIFO.
CREATE TABLE cost_layer (
  company_id text NOT NULL,
  id         bigserial,
  sku        text NOT NULL,
  in_date    date NOT NULL,
  qty_in     numeric(18,4) NOT NULL CHECK (qty_in > 0),
  qty_left   numeric(18,4) NOT NULL CHECK (qty_left >= 0),
  unit_cost  numeric(18,6) NOT NULL CHECK (unit_cost >= 0),
  source     text NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX cost_layer_open ON cost_layer (company_id, sku, in_date, id) WHERE qty_left > 0;
ALTER TABLE cost_layer ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON cost_layer USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
