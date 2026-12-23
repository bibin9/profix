-- Undo of 172_document_orders.sql. Run by hand, as the database owner, after deploying the application version from before it.
-- It refuses while a setup in force or waiting chooses an order of documents, or goods still wait for the payment of their
-- invoice, because the older version would not hold them: change the setup and send those goods first.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM process_version WHERE status IN ('published','draft') AND (definition->'rules' ? 'saleOrder' OR definition->'rules' ? 'buyOrder'))
     OR EXISTS (SELECT 1 FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
                 WHERE v.pay_first AND l.stock AND l.delivered_qty + l.credited_qty < l.qty AND v.paid + v.credited < v.total)
  THEN RAISE EXCEPTION 'a setup still chooses an order of documents, or goods wait for the payment of their invoice: change or finish them first'; END IF;
END $$;
ALTER TABLE sales_invoice DROP COLUMN IF EXISTS pay_first;
DELETE FROM schema_migration WHERE name = '172_document_orders.sql';
COMMIT;
