-- CRM stage 3d (CRM BRD, CRM-07): commission taken back when a sale is returned or credited. Additive only: off until Finance
-- switches it on, from the month kept here; months approved before stay as they were.
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS commission_returns_from text CHECK (commission_returns_from ~ '^\d{4}-\d{2}$');
-- what was taken back in the month (with what was left from the month before), each credit note or refund of it, and what is
-- still to be taken back because the month earned less than that
ALTER TABLE commission_run_line ADD COLUMN IF NOT EXISTS returned numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS carried_in numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS carried numeric(18,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS returns jsonb NOT NULL DEFAULT '[]';
