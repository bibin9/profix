-- Landed cost: freight, transport, customs and similar charges entered inside a purchase bill, each from its
-- own supplier (forwarder, transporter, clearing agent). Each charge is a bill of its own, owed to that
-- supplier, linked to the main bill; its amount is spread over the main bill's item lines into item cost.
ALTER TABLE purchase_bill ADD COLUMN landed_for text;
ALTER TABLE purchase_bill ADD CONSTRAINT purchase_bill_landed_for FOREIGN KEY (company_id, landed_for) REFERENCES purchase_bill(company_id, id);
ALTER TABLE purchase_bill ADD COLUMN allocate_by text CHECK (allocate_by IN ('value','qty'));
ALTER TABLE purchase_bill_line ADD COLUMN charge_type text;
ALTER TABLE purchase_bill_line DROP CONSTRAINT purchase_bill_line_check;
ALTER TABLE purchase_bill_line ADD CONSTRAINT purchase_bill_line_target CHECK (po_line_no IS NOT NULL OR account IS NOT NULL OR charge_type IS NOT NULL);

-- How each charge was spread: the part for stock still held raises the average cost; the part for goods
-- already sold goes to cost of goods sold. Append-only.
CREATE TABLE landed_cost_alloc (
  company_id     text NOT NULL,
  bill_id        text NOT NULL,   -- the main bill
  charge_bill_id text NOT NULL,   -- the charge's own bill
  bill_line_no   integer NOT NULL,
  sku            text NOT NULL,
  qty            numeric(18,4) NOT NULL,
  amount         numeric(18,2) NOT NULL CHECK (amount >= 0),
  to_stock       numeric(18,2) NOT NULL,
  to_cogs        numeric(18,2) NOT NULL,
  avg_before     numeric(18,4) NOT NULL,
  avg_after      numeric(18,4) NOT NULL,
  PRIMARY KEY (company_id, charge_bill_id, bill_line_no),
  CHECK (to_stock + to_cogs = amount),
  FOREIGN KEY (company_id, bill_id) REFERENCES purchase_bill(company_id, id),
  FOREIGN KEY (company_id, charge_bill_id) REFERENCES purchase_bill(company_id, id)
);
ALTER TABLE landed_cost_alloc ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON landed_cost_alloc USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER landed_cost_alloc_append_only BEFORE UPDATE OR DELETE ON landed_cost_alloc FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Charge types are a dropdown list with its own master.
INSERT INTO list_value (company_id, list, code, name, sort)
  SELECT c.id, 'landed_charge', v.name, v.name, v.sort FROM company c,
    (VALUES ('Freight', 1), ('Customs duty', 2), ('Clearing and forwarding', 3), ('Transport', 4), ('Insurance', 5), ('Handling', 6)) AS v(name, sort)
  ON CONFLICT DO NOTHING;
