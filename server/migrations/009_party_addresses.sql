-- Full addresses for customers and suppliers. The main (billing) address sits on the party; any number of
-- extra addresses (delivery sites, warehouses, branches of the customer) sit in party_address.
ALTER TABLE party ADD COLUMN address2 text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN area text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN state text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN po_box text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN postal_code text NOT NULL DEFAULT '';

CREATE TABLE party_address (
  company_id  text NOT NULL,
  party_id    text NOT NULL,
  id          text NOT NULL,
  label       text NOT NULL,              -- "Site office, Business Bay", "Jebel Ali warehouse"
  address     text NOT NULL,
  address2    text NOT NULL DEFAULT '',
  area        text NOT NULL DEFAULT '',
  city        text NOT NULL DEFAULT '',
  state       text NOT NULL DEFAULT '',
  country     text NOT NULL DEFAULT 'AE',
  po_box      text NOT NULL DEFAULT '',
  postal_code text NOT NULL DEFAULT '',
  contact     text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  is_default_delivery boolean NOT NULL DEFAULT false,
  active      boolean NOT NULL DEFAULT true,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, party_id) REFERENCES party(company_id, id)
);
CREATE INDEX party_address_party ON party_address (company_id, party_id);
CREATE UNIQUE INDEX party_address_one_default ON party_address (company_id, party_id) WHERE is_default_delivery AND active;
ALTER TABLE party_address ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON party_address USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
