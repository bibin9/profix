-- BR-109 (20 Dec): stock transfer request and approval between branches.
-- The receiving branch asks for stock (requested); the sending branch approves all, approves less on some lines with a
-- reason (part approved), or rejects with a reason. Approved quantities are dispatched with the vehicle and driver.
-- A short or damaged quantity on receipt needs a reason and stays in transit until it is returned to the sender or
-- written off. A transfer pushed by the sending branch can be refused by the receiving branch (it goes back).
-- Additive only: every existing transfer keeps its status and figures.
ALTER TABLE transfer DROP CONSTRAINT IF EXISTS transfer_status_check;
ALTER TABLE transfer ADD CONSTRAINT transfer_status_check
  CHECK (status IN ('draft','requested','approved','part_approved','rejected','dispatched','partly_received','received','cancelled'));
ALTER TABLE transfer
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'transfer',
  ADD COLUMN IF NOT EXISTS needed_by date,
  ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS decided_by text,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS reject_reason text,
  ADD COLUMN IF NOT EXISTS vehicle text,
  ADD COLUMN IF NOT EXISTS driver text;
ALTER TABLE transfer DROP CONSTRAINT IF EXISTS transfer_kind_check;
ALTER TABLE transfer ADD CONSTRAINT transfer_kind_check CHECK (kind IN ('transfer','request'));

-- A line the sender approves none of keeps its row (quantity 0) so the request shows what was asked and why it was cut.
ALTER TABLE transfer_line DROP CONSTRAINT IF EXISTS transfer_line_qty_check;
ALTER TABLE transfer_line ADD CONSTRAINT transfer_line_qty_check CHECK (qty >= 0);
ALTER TABLE transfer_line
  ADD COLUMN IF NOT EXISTS requested_qty numeric(18,4),
  ADD COLUMN IF NOT EXISTS approve_reason text,
  ADD COLUMN IF NOT EXISTS short_qty numeric(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS short_reason text,
  ADD COLUMN IF NOT EXISTS returned_qty numeric(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS written_off_qty numeric(18,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS written_off_value numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE transfer_line DROP CONSTRAINT IF EXISTS transfer_line_check;
ALTER TABLE transfer_line ADD CONSTRAINT transfer_line_check CHECK (received_qty + returned_qty + written_off_qty <= dispatched_qty);
ALTER TABLE transfer_line DROP CONSTRAINT IF EXISTS transfer_line_settle_check;
ALTER TABLE transfer_line ADD CONSTRAINT transfer_line_settle_check CHECK (short_qty >= 0 AND returned_qty >= 0 AND written_off_qty >= 0);
