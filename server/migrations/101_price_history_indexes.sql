-- Price history (BRD v1.2, BR-52 and BR-53): an item's earlier sales and purchase lines are read on demand from a
-- document line. These indexes find one item's lines without reading every line of the company.
-- Additive only: no table, column, posting or balance is changed.
CREATE INDEX IF NOT EXISTS sales_invoice_line_sku ON sales_invoice_line (company_id, sku);
CREATE INDEX IF NOT EXISTS purchase_order_line_sku ON purchase_order_line (company_id, sku);
CREATE INDEX IF NOT EXISTS purchase_bill_line_sku ON purchase_bill_line (company_id, sku);
