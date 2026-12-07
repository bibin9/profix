-- Sales: quotation, sales order (reserves stock), tax invoice, delivery note (issues stock),
-- customer receipt and credit note, following the PROfix flow: order, then invoice, then delivery.
-- Postings: invoice Dr Accounts Receivable / Cr Sales and VAT output;
-- delivery Dr Cost of Goods Sold / Cr Inventory at average cost;
-- receipt Dr bank / Cr Accounts Receivable (and Advances from Customers for any unallocated amount);
-- credit note Dr Sales and VAT output / Cr Accounts Receivable, and for goods returned Dr Inventory / Cr COGS.

CREATE TABLE quotation (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  valid_until date NOT NULL,
  customer_id text NOT NULL,
  branch_id   text NOT NULL,
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','accepted','lost')),
  lost_reason text,
  notes       text NOT NULL DEFAULT '',
  subtotal    numeric(18,2) NOT NULL DEFAULT 0,
  vat         numeric(18,2) NOT NULL DEFAULT 0,
  total       numeric(18,2) NOT NULL DEFAULT 0,
  created_by  text,
  version     integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id)
);

CREATE TABLE sales_order (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  customer_id text NOT NULL,
  wh          text NOT NULL,
  branch_id   text NOT NULL,
  quotation_id text,
  customer_ref text NOT NULL DEFAULT '',
  notes       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','partly_invoiced','invoiced','closed','cancelled')),
  subtotal    numeric(18,2) NOT NULL DEFAULT 0,
  vat         numeric(18,2) NOT NULL DEFAULT 0,
  total       numeric(18,2) NOT NULL DEFAULT 0,
  created_by  text,
  version     integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);

-- Lines shared by quotations and orders (doc_kind q or so).
CREATE TABLE sales_line (
  company_id  text NOT NULL,
  doc_kind    text NOT NULL CHECK (doc_kind IN ('q','so')),
  doc_id      text NOT NULL,
  line_no     integer NOT NULL,
  sku         text NOT NULL,
  description text NOT NULL DEFAULT '',
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price  numeric(18,4) NOT NULL CHECK (unit_price >= 0),
  discount    numeric(18,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax_code    text NOT NULL,
  vat_rate    numeric(6,5) NOT NULL,
  net         numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  reserved_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  invoiced_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (invoiced_qty >= 0),
  PRIMARY KEY (company_id, doc_kind, doc_id, line_no),
  CHECK (invoiced_qty <= qty),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, tax_code) REFERENCES tax_code(company_id, code)
);

CREATE TABLE sales_invoice (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  due_date    date NOT NULL,
  customer_id text NOT NULL,
  so_id       text,
  wh          text NOT NULL,
  branch_id   text NOT NULL,
  customer_ref text NOT NULL DEFAULT '',
  subtotal    numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  total       numeric(18,2) NOT NULL,
  paid        numeric(18,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  credited    numeric(18,2) NOT NULL DEFAULT 0 CHECK (credited >= 0),
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK (paid + credited <= total),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, so_id) REFERENCES sales_order(company_id, id),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);

CREATE TABLE sales_invoice_line (
  company_id  text NOT NULL,
  invoice_id  text NOT NULL,
  line_no     integer NOT NULL,
  so_line_no  integer,
  sku         text NOT NULL,
  description text NOT NULL DEFAULT '',
  stock       boolean NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price  numeric(18,4) NOT NULL,
  discount    numeric(18,2) NOT NULL DEFAULT 0,
  tax_code    text NOT NULL,
  vat_rate    numeric(6,5) NOT NULL,
  net         numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  delivered_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0),
  credited_qty  numeric(18,4) NOT NULL DEFAULT 0 CHECK (credited_qty >= 0),
  -- Average cost of what was delivered, for goods coming back on a credit note.
  delivered_value numeric(18,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, invoice_id, line_no),
  CHECK (delivered_qty <= qty),
  CHECK (credited_qty <= qty),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);

CREATE TABLE delivery_note (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  invoice_id  text NOT NULL,
  customer_id text NOT NULL,
  wh          text NOT NULL,
  vehicle     text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);
CREATE TABLE delivery_note_line (
  company_id  text NOT NULL,
  delivery_id text NOT NULL,
  invoice_line_no integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_cost   numeric(18,4) NOT NULL,
  value       numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, delivery_id, invoice_line_no),
  FOREIGN KEY (company_id, delivery_id) REFERENCES delivery_note(company_id, id)
);

CREATE TABLE customer_receipt (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  customer_id text NOT NULL,
  bank_account text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  advance     numeric(18,2) NOT NULL DEFAULT 0 CHECK (advance >= 0),
  reference   text NOT NULL DEFAULT '',
  branch_id   text NOT NULL,
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, bank_account) REFERENCES account(company_id, code)
);
CREATE TABLE customer_receipt_allocation (
  company_id  text NOT NULL,
  receipt_id  text NOT NULL,
  invoice_id  text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (company_id, receipt_id, invoice_id),
  FOREIGN KEY (company_id, receipt_id) REFERENCES customer_receipt(company_id, id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);

CREATE TABLE credit_note (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  invoice_id  text NOT NULL,
  customer_id text NOT NULL,
  reason      text NOT NULL,
  return_wh   text,
  subtotal    numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  total       numeric(18,2) NOT NULL,
  -- Part of the credit set against the invoice; the rest (invoice already paid) is owed to the customer.
  applied     numeric(18,2) NOT NULL,
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);
CREATE TABLE credit_note_line (
  company_id  text NOT NULL,
  credit_id   text NOT NULL,
  invoice_line_no integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  returned_qty numeric(18,4) NOT NULL DEFAULT 0,
  net         numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, credit_id, invoice_line_no),
  FOREIGN KEY (company_id, credit_id) REFERENCES credit_note(company_id, id)
);

CREATE INDEX sales_invoice_customer ON sales_invoice (company_id, customer_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotation','sales_order','sales_line','sales_invoice','sales_invoice_line','delivery_note','delivery_note_line',
                           'customer_receipt','customer_receipt_allocation','credit_note','credit_note_line']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['delivery_note','delivery_note_line','customer_receipt','customer_receipt_allocation','credit_note','credit_note_line']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;

-- Quotation and order lines can be replaced only while the document is a draft.
CREATE OR REPLACE FUNCTION sales_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  IF OLD.doc_kind = 'q' THEN SELECT status INTO st FROM quotation WHERE company_id = OLD.company_id AND id = OLD.doc_id;
  ELSE SELECT status INTO st FROM sales_order WHERE company_id = OLD.company_id AND id = OLD.doc_id; END IF;
  IF st IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Lines of a % document cannot be removed', st; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER sales_line_delete_guard BEFORE DELETE ON sales_line FOR EACH ROW EXECUTE FUNCTION sales_line_guard();

-- A posted invoice line changes only in its delivered and credited quantities.
CREATE OR REPLACE FUNCTION invoice_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Invoice lines cannot be removed'; END IF;
  IF (NEW.sku, NEW.qty, NEW.unit_price, NEW.discount, NEW.tax_code, NEW.net, NEW.vat) IS DISTINCT FROM (OLD.sku, OLD.qty, OLD.unit_price, OLD.discount, OLD.tax_code, OLD.net, OLD.vat)
    THEN RAISE EXCEPTION 'A posted invoice line cannot be changed. Issue a credit note.'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_line_guard BEFORE UPDATE OR DELETE ON sales_invoice_line FOR EACH ROW EXECUTE FUNCTION invoice_line_guard();

CREATE OR REPLACE FUNCTION invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Invoices cannot be deleted. Issue a credit note.'; END IF;
  IF (NEW.doc_no, NEW.doc_date, NEW.customer_id, NEW.subtotal, NEW.vat, NEW.total) IS DISTINCT FROM (OLD.doc_no, OLD.doc_date, OLD.customer_id, OLD.subtotal, OLD.vat, OLD.total)
    THEN RAISE EXCEPTION 'A posted invoice cannot be changed. Issue a credit note.'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoice_guard BEFORE UPDATE OR DELETE ON sales_invoice FOR EACH ROW EXECUTE FUNCTION invoice_guard();
