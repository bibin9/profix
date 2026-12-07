-- Cash sale or credit sale, and the salesman, on every invoice. A cash sale is due the day it is made;
-- the company sets how many days a cash sale may stay uncollected before it is flagged to management.
ALTER TABLE company ADD COLUMN cash_collect_days integer NOT NULL DEFAULT 1 CHECK (cash_collect_days BETWEEN 0 AND 30);
ALTER TABLE sales_invoice ADD COLUMN sale_type text NOT NULL DEFAULT 'credit' CHECK (sale_type IN ('cash','credit'));
ALTER TABLE sales_invoice ADD COLUMN salesman_id text;
ALTER TABLE sales_invoice ADD CONSTRAINT sales_invoice_salesman FOREIGN KEY (company_id, salesman_id) REFERENCES app_user(company_id, id);
CREATE INDEX sales_invoice_cash ON sales_invoice (company_id, sale_type, doc_date);

CREATE OR REPLACE FUNCTION invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Invoices cannot be deleted. Issue a credit note.'; END IF;
  IF (NEW.doc_no, NEW.doc_date, NEW.customer_id, NEW.subtotal, NEW.vat, NEW.total, NEW.sale_type, NEW.salesman_id)
     IS DISTINCT FROM (OLD.doc_no, OLD.doc_date, OLD.customer_id, OLD.subtotal, OLD.vat, OLD.total, OLD.sale_type, OLD.salesman_id)
    THEN RAISE EXCEPTION 'A posted invoice cannot be changed. Issue a credit note.'; END IF;
  RETURN NEW;
END $$;
