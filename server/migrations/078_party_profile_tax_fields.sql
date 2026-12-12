-- BRD v1.2 Phase 1 (masters): customer and supplier profile.
-- BR-02: a party is a Company or an Individual. A company keeps its company name and may add a legal name; an individual
--        has first and last names (the display name is still kept in party.name, so every document and report is unchanged).
-- BR-03: the phone's calling code, kept apart from the number so a country change can suggest it without touching the number.
-- BR-06: Customer type becomes a value list (a master), filled once from the types already typed on customers.
-- BR-10: the client's 13 E-Invoice / Tax Fields. Identifiers are text so leading zeros stay. TRN already exists.
--        Free Zone Number is needed only for a Designated Zone party (checked by the server on save).
-- BR-11: UQC (Unit Quantity Code) on the unit of measure, free text.
--
-- Additive only: new columns with defaults and one list filled from existing data. Nothing is removed or rewritten.
ALTER TABLE party ADD COLUMN IF NOT EXISTS party_type text NOT NULL DEFAULT 'company' CHECK (party_type IN ('company', 'individual'));
ALTER TABLE party ADD COLUMN IF NOT EXISTS first_name text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS last_name text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS legal_name text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS phone_code text NOT NULL DEFAULT '';

ALTER TABLE party ADD COLUMN IF NOT EXISTS tin text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS peppol_id text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS party_zone text NOT NULL DEFAULT '' CHECK (party_zone IN ('', 'designated_zone', 'not_applicable'));
ALTER TABLE party ADD COLUMN IF NOT EXISTS free_zone_no text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS dln_issuer text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS dln text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS din_issuer text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS din text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS agency_id text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS legal_agency_id text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS trade_licence_no text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS agency_name text NOT NULL DEFAULT '';

ALTER TABLE uom ADD COLUMN IF NOT EXISTS uqc text NOT NULL DEFAULT '';

-- the customer types already in use become the Customer types list
INSERT INTO list_value (company_id, list, code, name)
SELECT DISTINCT ON (p.company_id, lower(trim(p.customer_type))) p.company_id, 'customer_type', trim(p.customer_type), trim(p.customer_type)
  FROM party p
 WHERE p.kind = 'customer' AND trim(p.customer_type) <> ''
ON CONFLICT DO NOTHING;
