-- Customer and supplier ratings are worked out from history on demand; nothing is stored.
-- What happens when a salesman sells on credit to a customer rated D (poor):
--   off   - nothing; the rating is only shown
--   warn  - the sale needs a reason from the salesman; it is logged and shown to management
--   block - credit is refused (cash only) unless a finance manager or the owner overrides with a reason
ALTER TABLE company ADD COLUMN customer_risk_policy text NOT NULL DEFAULT 'warn' CHECK (customer_risk_policy IN ('off','warn','block'));
CREATE INDEX IF NOT EXISTS customer_receipt_alloc_invoice ON customer_receipt_allocation (company_id, invoice_id);
CREATE INDEX IF NOT EXISTS goods_receipt_po ON goods_receipt (company_id, po_id);
CREATE INDEX IF NOT EXISTS purchase_order_supplier ON purchase_order (company_id, supplier_id, doc_date);
