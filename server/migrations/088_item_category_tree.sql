-- Item catalogue (BRD v1.2, BR-17 to BR-19): one nested category tree replaces the two fixed levels (stock category,
-- then stock group) on the item form, and each category can carry its own attributes (tip size, GSM, colour …).
--
-- Additive only. The stock category and stock group columns on item, and their value lists, stay exactly as they are:
-- reports, price lists and stock screens keep filtering and totalling by them. A node of the first level stands for a
-- stock category and a node of the second level for a stock group (list_code names the value), so an item filed in
-- the tree still has its category and group filled in. Deeper levels file the item under the group of their
-- second-level ancestor.
CREATE TABLE item_cat (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  name       text NOT NULL,
  parent_id  text,
  -- the stock category (first level) or stock group (second level) value this node stands for; null below that
  list_code  text,
  active     boolean NOT NULL DEFAULT true,
  sort       integer NOT NULL DEFAULT 0,
  version    integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, parent_id) REFERENCES item_cat(company_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX item_cat_name ON item_cat (company_id, coalesce(parent_id, ''), lower(name));
CREATE INDEX item_cat_parent ON item_cat (company_id, parent_id);
ALTER TABLE item_cat ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON item_cat USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Attributes a category asks for on its items. A subcategory inherits its ancestors' attributes; one of its own with
-- the same name overrides the inherited one.
CREATE TABLE item_cat_attr (
  company_id text NOT NULL,
  id         text NOT NULL,
  cat_id     text NOT NULL,
  name       text NOT NULL,
  unit       text NOT NULL DEFAULT '',
  kind       text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'number', 'list')),
  options    jsonb NOT NULL DEFAULT '[]',
  required   boolean NOT NULL DEFAULT false,
  filterable boolean NOT NULL DEFAULT true,
  sort       integer NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  version    integer NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, cat_id) REFERENCES item_cat(company_id, id)
);
CREATE UNIQUE INDEX item_cat_attr_name ON item_cat_attr (company_id, cat_id, lower(name));
ALTER TABLE item_cat_attr ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON item_cat_attr USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The item's place in the tree and its attribute values ({"Tip size": "0.7", "Ink colour": "Blue"}).
ALTER TABLE item ADD COLUMN cat_id text;
ALTER TABLE item ADD COLUMN spec jsonb NOT NULL DEFAULT '{}';
ALTER TABLE item ADD CONSTRAINT item_cat_fk FOREIGN KEY (company_id, cat_id) REFERENCES item_cat(company_id, id);
CREATE INDEX item_cat_items ON item (company_id, cat_id);

-- Builds a company's tree from its stock categories and groups, when it has none yet: each category a first-level node,
-- each group a node under its category (a group with no category stands at the top), and files every item under the
-- node of its group, or of its category. Run here for companies that already have items, and by the server for a company
-- whose tree is still empty (a new company, or one cleared by a factory reset).
CREATE OR REPLACE FUNCTION item_cat_seed(cid text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM item_cat WHERE company_id = cid) THEN RETURN 0; END IF;
  INSERT INTO item_cat (company_id, id, name, list_code, active, sort)
    SELECT company_id, 'c-' || substr(md5('cat|' || code), 1, 12), name, code, active, sort
      FROM list_value WHERE company_id = cid AND list = 'item_category'
    ON CONFLICT DO NOTHING;
  INSERT INTO item_cat (company_id, id, name, parent_id, list_code, active, sort)
    SELECT g.company_id, 'g-' || substr(md5('grp|' || g.code), 1, 12), g.name,
           (SELECT c.id FROM item_cat c WHERE c.company_id = g.company_id AND c.parent_id IS NULL AND c.list_code = g.parent),
           g.code, g.active, g.sort
      FROM list_value g WHERE g.company_id = cid AND g.list = 'item_group'
    ON CONFLICT DO NOTHING;
  -- items filed by their group (under the right category) or else their category
  UPDATE item i SET cat_id = coalesce(
      (SELECT g.id FROM item_cat g JOIN item_cat c ON c.company_id = g.company_id AND c.id = g.parent_id
        WHERE g.company_id = i.company_id AND g.list_code = i.item_group AND c.list_code = i.category LIMIT 1),
      (SELECT g.id FROM item_cat g WHERE g.company_id = i.company_id AND g.parent_id IS NULL AND g.list_code = i.item_group AND i.category = '' LIMIT 1),
      (SELECT c.id FROM item_cat c WHERE c.company_id = i.company_id AND c.parent_id IS NULL AND c.list_code = i.category LIMIT 1))
   WHERE i.company_id = cid AND i.cat_id IS NULL AND (i.category <> '' OR i.item_group <> '');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

SELECT item_cat_seed(id) FROM company;
