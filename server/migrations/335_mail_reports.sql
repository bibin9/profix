-- 29 Dec 2026 (Delmon's required reports): a report can be emailed from PROfix with its PDF and Excel file attached, and is
-- kept in the same log as the documents. Only the list of kinds grows; no row changes.
ALTER TABLE mail_log DROP CONSTRAINT IF EXISTS mail_log_doc_type_check;
ALTER TABLE mail_log ADD CONSTRAINT mail_log_doc_type_check
  CHECK (doc_type IN ('quotation','invoice','statement','test','sales_order','delivery_note','credit_note','purchase_order','report'));
