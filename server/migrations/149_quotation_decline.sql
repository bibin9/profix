-- 21 Dec (client: "can customer decline partially the quotation?"): on accepting a quotation, each line may be declined
-- in full or in part (10 accepted, 5 declined), with the customer's reason. The order is made from what was accepted;
-- the declined part is kept here for the quotation and the lost-sales report. Additive only: one new table.
CREATE TABLE IF NOT EXISTS quotation_decline (
  company_id   text NOT NULL REFERENCES company(id),
  quotation_id text NOT NULL,
  line_no      integer NOT NULL,
  sku          text NOT NULL,
  qty          numeric(18,4) NOT NULL CHECK (qty > 0),
  -- the value declined, before VAT, at the quoted net price of the line (AED)
  value        numeric(16,2) NOT NULL DEFAULT 0,
  reason       text NOT NULL,
  declined_by  text,
  declined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, quotation_id, line_no)
);
CREATE INDEX IF NOT EXISTS quotation_decline_at ON quotation_decline (company_id, declined_at DESC);
ALTER TABLE quotation_decline ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON quotation_decline;
CREATE POLICY company_scope ON quotation_decline USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
