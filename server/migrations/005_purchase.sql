-- Purchasing: purchase order, goods receipt (full or partial), supplier bill matched to receipts, supplier payment.
-- Postings: receipt Dr Inventory / Cr Goods Received Not Invoiced (at order price);
-- bill Dr GRNI (+ price difference) and VAT input / Cr Accounts Payable; reverse charge adds VAT output;
-- payment Dr Accounts Payable (and supplier advance for any unallocated amount) / Cr bank or cash.
-- Bill matching and duplicate supplier invoice checks follow SuperFixERP (009_parts_purchasing_workshop.sql).

INSERT INTO account (company_id, code, name, type, system, purpose)
  SELECT id, '5050', 'Purchase Price Differences', 'Expense', true, 'price_diff' FROM company
  ON CONFLICT DO NOTHING;

CREATE TABLE purchase_order (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  supplier_id text NOT NULL,
  wh          text NOT NULL,
  branch_id   text NOT NULL,
  expected_date date,
  supplier_ref text NOT NULL DEFAULT '',
  notes       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','partly_received','received','closed','cancelled')),
  subtotal    numeric(18,2) NOT NULL DEFAULT 0,
  vat         numeric(18,2) NOT NULL DEFAULT 0,
  total       numeric(18,2) NOT NULL DEFAULT 0,
  created_by  text,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, wh) REFERENCES warehouse(company_id, id)
);

CREATE TABLE purchase_order_line (
  company_id  text NOT NULL,
  po_id       text NOT NULL,
  line_no     integer NOT NULL,
  sku         text NOT NULL,
  description text NOT NULL DEFAULT '',
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price  numeric(18,4) NOT NULL CHECK (unit_price >= 0),
  tax_code    text NOT NULL,
  vat_rate    numeric(6,5) NOT NULL,
  net         numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  received_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  billed_qty   numeric(18,4) NOT NULL DEFAULT 0 CHECK (billed_qty >= 0),
  PRIMARY KEY (company_id, po_id, line_no),
  CHECK (received_qty <= qty),
  FOREIGN KEY (company_id, po_id) REFERENCES purchase_order(company_id, id),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, tax_code) REFERENCES tax_code(company_id, code)
);

CREATE TABLE goods_receipt (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  po_id       text NOT NULL,
  supplier_id text NOT NULL,
  wh          text NOT NULL,
  delivery_note text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, po_id) REFERENCES purchase_order(company_id, id)
);
CREATE TABLE goods_receipt_line (
  company_id  text NOT NULL,
  receipt_id  text NOT NULL,
  po_line_no  integer NOT NULL,
  sku         text NOT NULL,
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_cost   numeric(18,4) NOT NULL,
  value       numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, receipt_id, po_line_no),
  FOREIGN KEY (company_id, receipt_id) REFERENCES goods_receipt(company_id, id)
);

CREATE TABLE purchase_bill (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  due_date    date NOT NULL,
  supplier_id text NOT NULL,
  supplier_invoice_no text NOT NULL,
  po_id       text,
  branch_id   text NOT NULL,
  subtotal    numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  -- What is owed to the supplier (reverse-charge VAT is not paid to them).
  total       numeric(18,2) NOT NULL,
  paid        numeric(18,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  notes       text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  CHECK (paid <= total),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, po_id) REFERENCES purchase_order(company_id, id)
);
-- The same supplier invoice cannot be entered twice.
CREATE UNIQUE INDEX purchase_bill_supplier_invoice ON purchase_bill (company_id, supplier_id, lower(supplier_invoice_no));

CREATE TABLE purchase_bill_line (
  company_id  text NOT NULL,
  bill_id     text NOT NULL,
  line_no     integer NOT NULL,
  po_line_no  integer,
  sku         text,
  account     text,
  description text NOT NULL DEFAULT '',
  qty         numeric(18,4) NOT NULL CHECK (qty > 0),
  unit_price  numeric(18,4) NOT NULL CHECK (unit_price >= 0),
  tax_code    text NOT NULL,
  net         numeric(18,2) NOT NULL,
  vat         numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, bill_id, line_no),
  CHECK ((po_line_no IS NOT NULL) OR (account IS NOT NULL)),
  FOREIGN KEY (company_id, bill_id) REFERENCES purchase_bill(company_id, id),
  FOREIGN KEY (company_id, account) REFERENCES account(company_id, code)
);

CREATE TABLE supplier_payment (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  supplier_id text NOT NULL,
  bank_account text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  advance     numeric(18,2) NOT NULL DEFAULT 0 CHECK (advance >= 0),
  reference   text NOT NULL DEFAULT '',
  branch_id   text NOT NULL,
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, supplier_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, bank_account) REFERENCES account(company_id, code)
);
CREATE TABLE supplier_payment_allocation (
  company_id  text NOT NULL,
  payment_id  text NOT NULL,
  bill_id     text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (company_id, payment_id, bill_id),
  FOREIGN KEY (company_id, payment_id) REFERENCES supplier_payment(company_id, id),
  FOREIGN KEY (company_id, bill_id) REFERENCES purchase_bill(company_id, id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_order','purchase_order_line','goods_receipt','goods_receipt_line','purchase_bill','purchase_bill_line','supplier_payment','supplier_payment_allocation']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['goods_receipt','goods_receipt_line','purchase_bill_line','supplier_payment','supplier_payment_allocation']
  LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;

-- Order lines can be replaced only while the order is a draft.
CREATE OR REPLACE FUNCTION po_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM purchase_order WHERE company_id = OLD.company_id AND id = OLD.po_id;
  IF st IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Lines of a % purchase order cannot be removed', st; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER po_line_delete_guard BEFORE DELETE ON purchase_order_line FOR EACH ROW EXECUTE FUNCTION po_line_guard();
