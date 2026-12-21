-- BR-108 (20 Dec): email from PROfix on every customer and supplier document with a PDF, not only quotations,
-- invoices and statements; and a copy (Cc) to other addresses. Additive: a wider list of document types and one column.
ALTER TABLE mail_log DROP CONSTRAINT IF EXISTS mail_log_doc_type_check;
ALTER TABLE mail_log ADD CONSTRAINT mail_log_doc_type_check
  CHECK (doc_type IN ('quotation','invoice','statement','test','sales_order','delivery_note','credit_note','purchase_order'));
ALTER TABLE mail_log ADD COLUMN IF NOT EXISTS cc text NOT NULL DEFAULT '';
