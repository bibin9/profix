-- Large-data performance (BRD v1.2, BR-35 and BR-69, stream J): when each item last changed, so the screens re-read only
-- the items that changed since their last read instead of the whole catalogue after every save. With 50,000 items the
-- whole list took about 5 seconds to read again after each save, and was cut off at 20,000 items.
--
-- Additive only: one new column, its index, and triggers that keep it current. Nothing existing is changed or removed.
-- Undo: db/undo/116_item_changed_at_undo.sql.
ALTER TABLE item ADD COLUMN changed_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX item_changed_at ON item (company_id, changed_at);

-- the item itself changed (any column, including its search text when a barcode or category changed)
CREATE OR REPLACE FUNCTION item_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.changed_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER item_touch BEFORE UPDATE ON item FOR EACH ROW EXECUTE FUNCTION item_touch();

-- what the item list shows from other tables: its units (with their barcodes and prices) and its picture, which a
-- product family's variants show as well
CREATE OR REPLACE FUNCTION item_touch_from() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; ELSE r := NEW; END IF;
  UPDATE item SET changed_at = now() WHERE company_id = r.company_id AND (sku = r.sku OR (TG_TABLE_NAME = 'item_picture' AND variant_of = r.sku));
  IF TG_OP = 'UPDATE' AND (OLD.sku <> NEW.sku OR OLD.company_id <> NEW.company_id) THEN
    UPDATE item SET changed_at = now() WHERE company_id = OLD.company_id AND (sku = OLD.sku OR (TG_TABLE_NAME = 'item_picture' AND variant_of = OLD.sku));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER item_touch_unit AFTER INSERT OR UPDATE OR DELETE ON item_unit FOR EACH ROW EXECUTE FUNCTION item_touch_from();
CREATE TRIGGER item_touch_picture AFTER INSERT OR UPDATE OR DELETE ON item_picture FOR EACH ROW EXECUTE FUNCTION item_touch_from();
