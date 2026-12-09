-- Sales flow in the order the business works (9 Dec): sales order → delivery note → tax invoice → delivery receipt.
-- A delivery note can now be sent straight from a confirmed sales order, in part, before anything is invoiced. The
-- order's invoice then takes only what has been delivered and not yet invoiced. After the invoice, the customer's
-- signed delivery receipt records what they actually received, line by line and in part if need be.
-- Delivery notes raised from an invoice (older invoices, counter sales, pick lists) keep working as before.

-- 1. Delivery notes from a sales order: no invoice yet, the order and its line instead.
ALTER TABLE delivery_note ALTER COLUMN invoice_id DROP NOT NULL;
ALTER TABLE delivery_note ADD COLUMN so_id text;
ALTER TABLE delivery_note ADD CONSTRAINT delivery_note_so_fk FOREIGN KEY (company_id, so_id) REFERENCES sales_order(company_id, id);
ALTER TABLE delivery_note ADD CONSTRAINT delivery_note_source CHECK (invoice_id IS NOT NULL OR so_id IS NOT NULL);
CREATE INDEX delivery_note_so ON delivery_note (company_id, so_id) WHERE so_id IS NOT NULL;

ALTER TABLE delivery_note_line DROP CONSTRAINT delivery_note_line_pkey;
ALTER TABLE delivery_note_line ALTER COLUMN invoice_line_no DROP NOT NULL;
ALTER TABLE delivery_note_line ADD COLUMN so_line_no integer;
ALTER TABLE delivery_note_line ADD CONSTRAINT delivery_note_line_key CHECK (invoice_line_no IS NOT NULL OR so_line_no IS NOT NULL);
CREATE UNIQUE INDEX delivery_note_line_inv ON delivery_note_line (company_id, delivery_id, invoice_line_no) WHERE invoice_line_no IS NOT NULL;
CREATE UNIQUE INDEX delivery_note_line_so ON delivery_note_line (company_id, delivery_id, so_line_no) WHERE invoice_line_no IS NULL;

-- 2. Which delivered goods each invoice line bills: an order's delivery note can be invoiced over several invoices.
--    Append-only, like the delivery note itself. value is the cost of the goods billed, for returns on a credit note.
CREATE TABLE delivery_invoice (
  company_id      text NOT NULL,
  delivery_id     text NOT NULL,
  so_line_no      integer NOT NULL,
  invoice_id      text NOT NULL,
  invoice_line_no integer NOT NULL,
  qty             numeric(18,4) NOT NULL CHECK (qty > 0),
  value           numeric(18,2) NOT NULL,
  PRIMARY KEY (company_id, delivery_id, so_line_no, invoice_id),
  FOREIGN KEY (company_id, delivery_id) REFERENCES delivery_note(company_id, id),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id)
);
CREATE INDEX delivery_invoice_invoice ON delivery_invoice (company_id, invoice_id);
ALTER TABLE delivery_invoice ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON delivery_invoice USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER delivery_invoice_append_only BEFORE UPDATE OR DELETE ON delivery_invoice FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- 3. What has gone out on each order line, whichever way it went (from the order, or from one of its invoices).
ALTER TABLE sales_line ADD COLUMN delivered_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0);
UPDATE sales_line l SET delivered_qty = x.qty
  FROM (SELECT v.company_id, v.so_id, il.so_line_no, sum(il.delivered_qty) AS qty
          FROM sales_invoice_line il JOIN sales_invoice v ON v.company_id = il.company_id AND v.id = il.invoice_id
         WHERE v.so_id IS NOT NULL AND il.so_line_no IS NOT NULL GROUP BY v.company_id, v.so_id, il.so_line_no) x
 WHERE l.doc_kind = 'so' AND l.company_id = x.company_id AND l.doc_id = x.so_id AND l.line_no = x.so_line_no AND x.qty > 0;

-- 4. Packages can be packed from an order's delivery note before it is invoiced.
ALTER TABLE package ALTER COLUMN invoice_id DROP NOT NULL;

-- 5. The customer's delivery receipt: what they signed for, after the invoice, per invoice line, in part if need be.
--    Nothing is posted: the stock and the ledger moved with the delivery note.
CREATE TABLE delivery_receipt (
  company_id  text NOT NULL,
  id          text NOT NULL,
  doc_no      text NOT NULL,
  doc_date    date NOT NULL,
  invoice_id  text NOT NULL,
  customer_id text NOT NULL,
  received_by text NOT NULL,
  note        text NOT NULL DEFAULT '',
  posted_by   text,
  posted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, invoice_id) REFERENCES sales_invoice(company_id, id),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id)
);
CREATE INDEX delivery_receipt_invoice ON delivery_receipt (company_id, invoice_id);
CREATE TABLE delivery_receipt_line (
  company_id      text NOT NULL,
  receipt_id      text NOT NULL,
  invoice_line_no integer NOT NULL,
  sku             text NOT NULL,
  qty             numeric(18,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (company_id, receipt_id, invoice_line_no),
  FOREIGN KEY (company_id, receipt_id) REFERENCES delivery_receipt(company_id, id)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['delivery_receipt','delivery_receipt_line']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t || '_append_only', t);
  END LOOP;
END $$;
