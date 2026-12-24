-- Performance report, 24 Dec 2026: what the big reads and every posting look up, indexed. No data changes.
-- Sales report data: the delivery notes of each invoice (28 s for 26,000 invoices without it).
CREATE INDEX delivery_note_invoice ON delivery_note (company_id, invoice_id) WHERE invoice_id IS NOT NULL;
-- The check that a journal balances, once per line posted: it read the whole ledger each time.
CREATE INDEX journal_line_journal ON journal_line (company_id, journal_id);
-- What an order line has sent and billed (the sales order list with its lines, and every order opened or submitted).
CREATE INDEX delivery_note_line_order_line ON delivery_note_line (company_id, so_id, so_line_no) WHERE so_id IS NOT NULL;
CREATE INDEX delivery_note_line_line ON delivery_note_line (company_id, delivery_id, so_line_no) WHERE so_id IS NULL;
CREATE INDEX delivery_invoice_order_line ON delivery_invoice (company_id, so_id, so_line_no) WHERE so_id IS NOT NULL;
CREATE INDEX sales_invoice_order ON sales_invoice (company_id, so_id) WHERE so_id IS NOT NULL;
CREATE INDEX credit_note_invoice ON credit_note (company_id, invoice_id) WHERE invoice_id IS NOT NULL;
-- The orders and receipts of a customer (credit checks), and what a bill or an order was paid and billed.
CREATE INDEX sales_order_customer ON sales_order (company_id, customer_id);
CREATE INDEX customer_receipt_customer ON customer_receipt (company_id, customer_id);
CREATE INDEX supplier_payment_supplier ON supplier_payment (company_id, supplier_id);
CREATE INDEX supplier_payment_allocation_bill ON supplier_payment_allocation (company_id, bill_id);
CREATE INDEX purchase_bill_order ON purchase_bill (company_id, po_id) WHERE po_id IS NOT NULL;

-- journals posted since the screens' last read
CREATE INDEX IF NOT EXISTS journal_posted ON journal (company_id, posted_at);

-- where work waits (Workflow Studio): when each document was made, confirmed, sent, without opening the audit rows themselves
CREATE INDEX IF NOT EXISTS audit_entity_step ON audit_log (company_id, entity, action, entity_id, at);
