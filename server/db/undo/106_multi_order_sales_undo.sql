-- Undo of migration 106 (several sales orders on one delivery note or invoice). Run by hand, as the database owner, only
-- after the application version from before it is deployed. It refuses while any delivery note or invoice carries lines
-- of more than one order: those documents would lose which order each line belongs to. Reverse them first (sales return
-- or credit note), or keep the migration.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM delivery_note_line l JOIN delivery_note d ON d.company_id=l.company_id AND d.id=l.delivery_id WHERE l.so_id IS NOT NULL AND l.so_id IS DISTINCT FROM d.so_id)
     OR EXISTS (SELECT 1 FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id WHERE l.so_id IS NOT NULL AND l.so_id IS DISTINCT FROM v.so_id) THEN
    RAISE EXCEPTION 'Delivery notes or invoices with several sales orders exist; undo refused.';
  END IF;
END $$;
DROP INDEX IF EXISTS delivery_invoice_order;
DROP INDEX IF EXISTS delivery_invoice_key;
ALTER TABLE delivery_invoice DROP COLUMN so_id;
ALTER TABLE delivery_invoice ADD PRIMARY KEY (company_id, delivery_id, so_line_no, invoice_id);
DROP INDEX IF EXISTS sales_invoice_line_order;
ALTER TABLE sales_invoice_line DROP COLUMN so_id;
DROP INDEX IF EXISTS delivery_note_line_order;
DROP INDEX IF EXISTS delivery_note_line_so;
ALTER TABLE delivery_note_line DROP COLUMN so_id;
CREATE UNIQUE INDEX delivery_note_line_so ON delivery_note_line (company_id, delivery_id, so_line_no) WHERE invoice_line_no IS NULL;
DELETE FROM schema_migration WHERE name LIKE '106_multi_order_sales%';
COMMIT;
