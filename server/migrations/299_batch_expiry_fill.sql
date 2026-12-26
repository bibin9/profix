-- 26 Dec: a batch recorded without an expiry date can be given one, once, from its next receipt. A date already recorded
-- can never be changed: the application role may update expiry_date only (db/grants.sql), and only where it is blank.
DROP POLICY IF EXISTS batch_expiry_once ON item_batch;
CREATE POLICY batch_expiry_once ON item_batch AS RESTRICTIVE FOR UPDATE USING (expiry_date IS NULL) WITH CHECK (company_id = app_company_id());
