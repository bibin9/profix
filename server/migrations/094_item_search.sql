-- Universal item search (BRD v1.2, BR-22 to BR-25 and BR-64): the item picker searches on the server, so a company
-- with 50,000 items never sends its whole item list to the browser to find one.
--
-- Each item keeps one lower-case search text: its code, name, SKU / Part Number, old code, barcodes (its own and its
-- packs'), brand, colour, size, finish, type, its category path, and its attribute names and values. The codes and the
-- name are also kept with spaces and punctuation taken out, so "led12" finds LED-12 and "ballpen" finds "Ball Pen".
-- Triggers keep it in step when the item, its barcodes, or a category above it changes.
--
-- Additive only: one new column, functions and triggers. Nothing existing is changed or removed.
ALTER TABLE item ADD COLUMN search_doc text NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION item_search_text(i item) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT lower(concat_ws(' ',
    i.sku, i.name, NULLIF(i.part_number, ''), i.old_code, i.barcode, NULLIF(i.brand, ''), NULLIF(i.color, ''), NULLIF(i.size, ''),
    NULLIF(i.finish, ''), NULLIF(i.item_type, ''), NULLIF(i.category, ''), NULLIF(i.item_group, ''),
    (SELECT string_agg(k || ' ' || v, ' ') FROM jsonb_each_text(COALESCE(i.spec, '{}'::jsonb)) AS e(k, v)),
    (SELECT string_agg(v, ' ') FROM jsonb_each_text(CASE WHEN jsonb_typeof(i.variant_values) = 'object' THEN i.variant_values ELSE '{}'::jsonb END) AS e(k, v)),
    (SELECT string_agg(b.barcode, ' ') FROM item_barcode b WHERE b.company_id = i.company_id AND b.sku = i.sku),
    (WITH RECURSIVE up(id, parent_id, name, n) AS (
        SELECT c.id, c.parent_id, c.name, 1 FROM item_cat c WHERE c.company_id = i.company_id AND c.id = i.cat_id
        UNION ALL
        SELECT c.id, c.parent_id, c.name, up.n + 1 FROM item_cat c JOIN up ON c.company_id = i.company_id AND c.id = up.parent_id WHERE up.n < 50)
      SELECT string_agg(name, ' ') FROM up),
    -- the same codes and name with spaces, dashes and dots taken out
    regexp_replace(concat_ws(' ', i.sku, NULLIF(i.part_number, ''), i.old_code), '[^[:alnum:] ]', '', 'g'),
    regexp_replace(i.name, '[^[:alnum:]]', '', 'g')))
$$;

CREATE OR REPLACE FUNCTION item_search_fill() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_doc := item_search_text(NEW);
  RETURN NEW;
END $$;
CREATE TRIGGER item_search_fill BEFORE INSERT OR UPDATE ON item FOR EACH ROW EXECUTE FUNCTION item_search_fill();

-- a barcode added, changed or taken off: the item's search text follows (the trigger above recomputes it)
CREATE OR REPLACE FUNCTION item_search_barcode() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE item SET search_doc = '' WHERE company_id = OLD.company_id AND sku = OLD.sku;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.sku <> OLD.sku) THEN
    UPDATE item SET search_doc = '' WHERE company_id = NEW.company_id AND sku = NEW.sku;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER item_search_barcode AFTER INSERT OR UPDATE OR DELETE ON item_barcode FOR EACH ROW EXECUTE FUNCTION item_search_barcode();

-- a category renamed or moved: every item under it follows
CREATE OR REPLACE FUNCTION item_search_cat() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
    UPDATE item SET search_doc = '' WHERE company_id = NEW.company_id AND cat_id IN (
      WITH RECURSIVE down(id, n) AS (
        SELECT NEW.id, 1
        UNION ALL
        SELECT c.id, down.n + 1 FROM item_cat c JOIN down ON c.company_id = NEW.company_id AND c.parent_id = down.id WHERE down.n < 50)
      SELECT id FROM down);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER item_search_cat AFTER UPDATE ON item_cat FOR EACH ROW EXECUTE FUNCTION item_search_cat();

-- fill it for every item there is today
UPDATE item SET search_doc = '';

-- Trigram index for fast "contains" search over many items, where the database allows the pg_trgm extension (it is a
-- trusted extension from PostgreSQL 13, so the database owner may add it). Without it search still works, by scanning.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm not available (%): item search runs without its index', SQLERRM;
  END;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS item_search_trgm ON item USING gin (search_doc gin_trgm_ops)';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS item_brand_lower ON item (company_id, lower(brand));
