-- 21 Dec (stationery wholesaler's checklist, point 2.6): a default discount % on a customer, filled on each new sales line
-- and still changeable there. (The checklist's point 2.2, a customer's own price for an item, is served by customer prices,
-- migration 144.) Additive only: one new column with a zero default. Nothing stored is changed or removed.
ALTER TABLE party ADD COLUMN IF NOT EXISTS default_discount numeric(5,2) NOT NULL DEFAULT 0 CHECK (default_discount >= 0 AND default_discount < 100);
