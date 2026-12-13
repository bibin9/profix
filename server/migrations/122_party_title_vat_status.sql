-- Customer and supplier master, round 3 (13 Dec, owner's approved list):
-- title of an individual and of the contact person (Mr, Mrs, Ms, Miss, Dr, Eng: a value list the company can add to);
-- VAT status (UAE VAT registered, UAE not registered, UAE designated zone, outside the UAE), which decides the required
-- tax and address fields; Emirates ID or passport number of an individual; the tax number of a party outside the UAE.
--
-- Additive only: new columns with blank defaults and one list filled for every company. Nothing stored is changed or
-- removed. A blank VAT status means "not set yet": the form works it out from what the party already has.
ALTER TABLE party ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS contact_title text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS vat_status text NOT NULL DEFAULT ''
  CHECK (vat_status IN ('', 'registered', 'unregistered', 'designated_zone', 'outside'));
ALTER TABLE party ADD COLUMN IF NOT EXISTS id_no text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS foreign_tax_no text NOT NULL DEFAULT '';

-- the titles every company starts with
INSERT INTO list_value (company_id, list, code, name, sort)
SELECT c.id, 'title', t.code, t.code, t.sort
  FROM company c CROSS JOIN (VALUES ('Mr', 1), ('Mrs', 2), ('Ms', 3), ('Miss', 4), ('Dr', 5), ('Eng', 6)) AS t(code, sort)
ON CONFLICT DO NOTHING;
