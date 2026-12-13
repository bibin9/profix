-- Undo of migration 078 (customer and supplier profile, E-Invoice / Tax Fields, unit UQC). Run by hand, as the database
-- owner, only to take the change out again. Deploy the application version from before it first: the newer code reads
-- these columns. The Customer types list rows it filled are kept: customer_type on each customer is untouched.
BEGIN;
ALTER TABLE party DROP COLUMN IF EXISTS party_type, DROP COLUMN IF EXISTS first_name, DROP COLUMN IF EXISTS last_name,
  DROP COLUMN IF EXISTS legal_name, DROP COLUMN IF EXISTS phone_code, DROP COLUMN IF EXISTS tin, DROP COLUMN IF EXISTS peppol_id,
  DROP COLUMN IF EXISTS party_zone, DROP COLUMN IF EXISTS free_zone_no, DROP COLUMN IF EXISTS dln_issuer, DROP COLUMN IF EXISTS dln,
  DROP COLUMN IF EXISTS din_issuer, DROP COLUMN IF EXISTS din, DROP COLUMN IF EXISTS agency_id, DROP COLUMN IF EXISTS legal_agency_id,
  DROP COLUMN IF EXISTS trade_licence_no, DROP COLUMN IF EXISTS agency_name;
ALTER TABLE uom DROP COLUMN IF EXISTS uqc;
DELETE FROM schema_migration WHERE name = '078_party_profile_tax_fields.sql';
COMMIT;
