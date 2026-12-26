-- Undo of migration 310 (discount on the whole bill and round-off in their own ledgers). Run by hand, as the database owner,
-- after deploying the application version from before it. It stops, changing nothing, once a document uses either of them:
-- its total and its journal could no longer be explained without these columns.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM sales_invoice WHERE round_off <> 0) OR EXISTS (SELECT 1 FROM sales_order WHERE round_off <> 0) OR EXISTS (SELECT 1 FROM quotation WHERE round_off <> 0)
     OR EXISTS (SELECT 1 FROM purchase_order WHERE round_off <> 0) OR EXISTS (SELECT 1 FROM purchase_bill WHERE round_off <> 0) OR EXISTS (SELECT 1 FROM credit_note WHERE round_off <> 0)
     OR EXISTS (SELECT 1 FROM purchase_return WHERE round_off <> 0) OR EXISTS (SELECT 1 FROM sales_invoice_line WHERE doc_discount <> 0) OR EXISTS (SELECT 1 FROM credit_note_line WHERE doc_discount <> 0)
     OR EXISTS (SELECT 1 FROM purchase_bill_line WHERE discount_posted <> 0) OR EXISTS (SELECT 1 FROM purchase_return_line WHERE doc_discount <> 0)
     OR EXISTS (SELECT 1 FROM purchase_order_line WHERE discount_apart AND doc_discount <> 0) THEN
    RAISE EXCEPTION 'Documents already use a bill discount ledger entry or a round-off. This change cannot be undone.';
  END IF;
END $$;
ALTER TABLE purchase_order_line DROP COLUMN net_unit;
ALTER TABLE purchase_order_line ADD COLUMN net_unit numeric(18,4)
  GENERATED ALWAYS AS (CASE WHEN line_discount + doc_discount = 0 THEN unit_price ELSE round(net / qty, 4) END) STORED;
ALTER TABLE purchase_order_line DROP COLUMN discount_apart;
ALTER TABLE sales_line DROP COLUMN doc_discount;
ALTER TABLE sales_invoice_line DROP COLUMN doc_discount;
ALTER TABLE credit_note_line DROP COLUMN doc_discount;
ALTER TABLE purchase_return_line DROP COLUMN doc_discount;
ALTER TABLE purchase_bill_line DROP COLUMN discount_posted;
ALTER TABLE pos_sale DROP COLUMN doc_discount, DROP COLUMN round_off;
ALTER TABLE quotation DROP COLUMN round_off, DROP COLUMN fx_round_off;
ALTER TABLE sales_order DROP COLUMN round_off, DROP COLUMN fx_round_off;
ALTER TABLE sales_invoice DROP COLUMN round_off, DROP COLUMN fx_round_off;
ALTER TABLE purchase_order DROP COLUMN round_off, DROP COLUMN fx_round_off;
ALTER TABLE purchase_bill DROP COLUMN round_off, DROP COLUMN fx_round_off;
ALTER TABLE credit_note DROP COLUMN round_off;
ALTER TABLE purchase_return DROP COLUMN round_off;
ALTER TABLE company DROP COLUMN sales_discount_account, DROP COLUMN purchase_discount_account, DROP COLUMN round_off_account;
DELETE FROM schema_migration WHERE name = '310_bill_discount_roundoff.sql';
COMMIT;
