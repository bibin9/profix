-- 1. A purchase bill may carry items bought without a PO: the bill itself receives them into stock.
ALTER TABLE purchase_bill_line DROP CONSTRAINT purchase_bill_line_target;
ALTER TABLE purchase_bill_line ADD CONSTRAINT purchase_bill_line_target
  CHECK (po_line_no IS NOT NULL OR account IS NOT NULL OR charge_type IS NOT NULL OR sku IS NOT NULL);

-- 2. Supporting documents on sales and purchase documents (and masters): kept in the database, because a
-- container's disk does not survive a deploy. Removing one hides it and records who did it; the file stays.
CREATE TABLE attachment (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_type     text NOT NULL CHECK (doc_type IN ('quotation','sales_order','sales_invoice','credit_note','customer_receipt',
                                                   'purchase_order','purchase_bill','goods_receipt','supplier_payment','transfer','adjustment',
                                                   'journal','contra','item','customer','supplier')),
  doc_id       text NOT NULL,
  file_name    text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  mime         text NOT NULL,
  size_bytes   integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  content      bytea NOT NULL,
  note         text NOT NULL DEFAULT '',
  uploaded_by  text,
  uploaded_at  timestamptz NOT NULL DEFAULT now(),
  removed_by   text,
  removed_at   timestamptz,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX attachment_doc ON attachment (company_id, doc_type, doc_id);
ALTER TABLE attachment ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON attachment USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
