-- BRD v1.3, BR-79 (documents dropbox on every screen): supporting documents also on enquiries, delivery notes and
-- purchase returns, and an optional document type on each file (credit terms form, trade licence, LPO, other).
-- Existing files keep their place and have no type; nothing else changes.
ALTER TABLE attachment DROP CONSTRAINT attachment_doc_type_check;
ALTER TABLE attachment ADD CONSTRAINT attachment_doc_type_check CHECK (doc_type IN ('quotation','sales_order','sales_invoice','credit_note','customer_receipt',
  'purchase_order','purchase_bill','goods_receipt','supplier_payment','transfer','adjustment','journal','contra','item','customer','supplier',
  'enquiry','delivery_note','purchase_return'));
ALTER TABLE attachment ADD COLUMN doc_kind text CHECK (doc_kind IN ('credit_terms','trade_licence','lpo','other'));
