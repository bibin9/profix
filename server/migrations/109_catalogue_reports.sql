-- Category and brand reports (BRD v1.2, BR-30 and BR-31). Additive only: indexes for the reports' reads, no data changed.
-- The reports total invoice lines and credit note lines by item over a period, so they read by date and by item.
CREATE INDEX IF NOT EXISTS sales_invoice_date ON sales_invoice (company_id, doc_date);
CREATE INDEX IF NOT EXISTS sales_invoice_line_sku ON sales_invoice_line (company_id, sku);
CREATE INDEX IF NOT EXISTS credit_note_date ON credit_note (company_id, doc_date);
CREATE INDEX IF NOT EXISTS credit_note_line_sku ON credit_note_line (company_id, sku);
