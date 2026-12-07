-- Value lists behind dropdowns that are not full masters of their own (item categories, item groups,
-- countries, cities, currencies, lead sources, reasons). Each value can be added from the dropdown's
-- "+ New" popup or from the list's master screen. Values are deactivated, never deleted, because
-- documents and masters keep the code.
CREATE TABLE list_value (
  company_id text NOT NULL REFERENCES company(id),
  list       text NOT NULL,
  code       text NOT NULL,
  name       text NOT NULL,
  parent     text,            -- e.g. an item group's category, a city's country
  active     boolean NOT NULL DEFAULT true,
  sort       integer NOT NULL DEFAULT 0,
  version    integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, list, code)
);
CREATE UNIQUE INDEX list_value_name ON list_value (company_id, list, lower(name));
ALTER TABLE list_value ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON list_value USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The client's own item code from their old system, kept alongside the generated item code and the barcode.
ALTER TABLE item ADD COLUMN old_code text;
CREATE UNIQUE INDEX item_old_code ON item (company_id, lower(old_code)) WHERE old_code IS NOT NULL;

-- Companies that already have items: their categories and groups become list values.
INSERT INTO list_value (company_id, list, code, name)
  SELECT DISTINCT company_id, 'item_category', category, category FROM item WHERE category <> '' ON CONFLICT DO NOTHING;
INSERT INTO list_value (company_id, list, code, name, parent)
  SELECT DISTINCT ON (company_id, item_group) company_id, 'item_group', item_group, item_group, category FROM item WHERE item_group <> '' ON CONFLICT DO NOTHING;
