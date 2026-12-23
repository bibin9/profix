-- Phase 5, step 1 (23 Dec): read a supplier's bill from its PDF or photo into the New bill form. Off until an administrator
-- switches it on, next to AI Ask: it uses the same key and the same monthly token cap, and each bill read is a row of ai_usage.
-- Only adds one switch. To undo: ALTER TABLE ai_settings DROP COLUMN read_bills;
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS read_bills boolean NOT NULL DEFAULT false;
