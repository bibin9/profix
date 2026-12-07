-- Industry and features chosen by the Owner (industries ticked, screens and modules switched off, edition).
-- NULL: not chosen yet; the screens keep their defaults.
ALTER TABLE company ADD COLUMN IF NOT EXISTS features jsonb;
