-- Landed cost voucher (the "Add landed cost" screen): freight, customs duty and clearing charged by one supplier
-- (forwarder, clearing agent) on one goods receipt, after the goods came in. The charges become one bill owed to that
-- supplier, and their net amount is spread over the receipt's lines by value or quantity. The part for stock still
-- held raises the item's cost; the part for goods already sold goes to cost of goods sold. One voucher per receipt.
CREATE TABLE landed_voucher (
  company_id     text NOT NULL,
  id             text NOT NULL,
  doc_no         text NOT NULL,
  doc_date       date NOT NULL,
  receipt_id     text NOT NULL,
  po_id          text NOT NULL,
  supplier_id    text NOT NULL,
  supplier_invoice_no text NOT NULL,
  charge_bill_id text NOT NULL,
  allocate_by    text NOT NULL CHECK (allocate_by IN ('value','qty')),
  total          numeric(18,2) NOT NULL CHECK (total > 0),
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  UNIQUE (company_id, receipt_id),
  FOREIGN KEY (company_id, receipt_id) REFERENCES goods_receipt(company_id, id),
  FOREIGN KEY (company_id, po_id) REFERENCES purchase_order(company_id, id),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, charge_bill_id) REFERENCES purchase_bill(company_id, id)
);
CREATE TABLE landed_voucher_charge (
  company_id  text NOT NULL,
  voucher_id  text NOT NULL,
  line_no     integer NOT NULL,
  label       text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  vat         boolean NOT NULL,
  PRIMARY KEY (company_id, voucher_id, line_no),
  FOREIGN KEY (company_id, voucher_id) REFERENCES landed_voucher(company_id, id)
);
CREATE TABLE landed_voucher_alloc (
  company_id  text NOT NULL,
  voucher_id  text NOT NULL,
  po_line_no  integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL,
  unit_cost   numeric(18,4) NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount >= 0),
  to_stock    numeric(18,2) NOT NULL,
  to_cogs     numeric(18,2) NOT NULL,
  avg_before  numeric(18,4) NOT NULL,
  avg_after   numeric(18,4) NOT NULL,
  PRIMARY KEY (company_id, voucher_id, po_line_no),
  CHECK (to_stock + to_cogs = amount),
  FOREIGN KEY (company_id, voucher_id) REFERENCES landed_voucher(company_id, id)
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['landed_voucher','landed_voucher_charge','landed_voucher_alloc'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;
