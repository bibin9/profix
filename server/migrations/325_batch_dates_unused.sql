-- 27 Dec: a receipt entered with a wrong expiry date is corrected with Edit (or deleted and entered again). Its batch then has
-- no stock movement left that counts, so the next receipt of that batch says its dates. A batch any live document moved keeps
-- the dates it has, exactly as before (299). Movements of deleted and replaced documents are not seen here (148).
DROP POLICY IF EXISTS batch_expiry_once ON item_batch;
CREATE POLICY batch_expiry_once ON item_batch AS RESTRICTIVE FOR UPDATE
  USING (expiry_date IS NULL OR NOT EXISTS (
    SELECT 1 FROM stock_move m WHERE m.company_id = item_batch.company_id AND m.sku = item_batch.sku AND m.batch_no = item_batch.batch_no))
  WITH CHECK (company_id = app_company_id());
