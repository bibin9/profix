-- Customer department (1 Jan): an optional class of a customer, such as Projects or Maintenance, that sales reports are grouped
-- and filtered by. Only adds; customers that have none stay as they are.
-- To undo: ALTER TABLE party DROP COLUMN department.
ALTER TABLE party ADD COLUMN department text NOT NULL DEFAULT '';
