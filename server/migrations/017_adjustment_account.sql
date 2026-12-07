-- Stock adjustments from the screens: material issue or receipt, damage. The account the value goes to
-- (a site job's expense, a samples income...) and what kind of entry it was, kept with the adjustment.
ALTER TABLE stock_adjustment
  ADD COLUMN account     text,
  ADD COLUMN purpose     text CHECK (purpose IS NULL OR purpose IN ('issue', 'receipt', 'damage', 'count')),
  ADD COLUMN damage_type text;
