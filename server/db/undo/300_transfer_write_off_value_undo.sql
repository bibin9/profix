-- Undo of migration 300 (goods written off on a transfer leave the item's stock value). Run by hand, as the database owner, only to
-- take the change out again. Deploy the application version from before it first. The goods written off count in the item again, as before.
BEGIN;
DO $$
DECLARE a record; BEGIN
  FOR a IN SELECT x.company_id, x.sku, -sum(x.qty) AS qty, -sum(x.amount) AS value, co.valuation FROM item_cost_adjust x JOIN company co ON co.id = x.company_id
            WHERE x.source_type = 'transfer_write_off' GROUP BY x.company_id, x.sku, co.valuation LOOP
    IF a.valuation = 'fifo' AND a.qty > 0 THEN
      INSERT INTO cost_layer (company_id, sku, in_date, qty_in, qty_left, unit_cost, source)
      VALUES (a.company_id, a.sku, current_date, a.qty, a.qty, a.value / a.qty, 'Undo of migration 300');
    END IF;
    UPDATE item_cost SET avg_cost = CASE WHEN qty + a.qty > 0 THEN round((qty * avg_cost + a.value) / (qty + a.qty), 4) ELSE avg_cost END,
           qty = qty + a.qty, book_value = book_value + a.value WHERE company_id = a.company_id AND sku = a.sku;
  END LOOP;
END $$;
ALTER TABLE item_cost_adjust DISABLE TRIGGER item_cost_adjust_append_only;
DELETE FROM item_cost_adjust WHERE source_type = 'transfer_write_off';
ALTER TABLE item_cost_adjust ENABLE TRIGGER item_cost_adjust_append_only;
ALTER TABLE item_cost_adjust DROP CONSTRAINT item_cost_adjust_source_type_check;
ALTER TABLE item_cost_adjust ADD CONSTRAINT item_cost_adjust_source_type_check CHECK (source_type IN ('bill_price','bill_landed','landed_voucher'));
ALTER TABLE item_cost_adjust DROP COLUMN qty;
DELETE FROM schema_migration WHERE name = '300_transfer_write_off_value.sql';
COMMIT;
