-- More on the item: part number and a longer description, shelf life and serial numbers, the default buying and
-- selling units, the shelf location, colour, finish and size for reports, and a selling price for a pack.
ALTER TABLE item ADD COLUMN IF NOT EXISTS part_number    text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN IF NOT EXISTS description    text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN IF NOT EXISTS shelf_life_days integer NOT NULL DEFAULT 0 CHECK (shelf_life_days >= 0);
ALTER TABLE item ADD COLUMN IF NOT EXISTS serial_tracked boolean NOT NULL DEFAULT false;
ALTER TABLE item ADD COLUMN IF NOT EXISTS serial_prefix  text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN IF NOT EXISTS buy_uom        text;
ALTER TABLE item ADD COLUMN IF NOT EXISTS sell_uom       text;
ALTER TABLE item ADD COLUMN IF NOT EXISTS bin            text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN IF NOT EXISTS color          text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN IF NOT EXISTS finish         text NOT NULL DEFAULT '';
ALTER TABLE item ADD COLUMN IF NOT EXISTS size           text NOT NULL DEFAULT '';
ALTER TABLE item_unit ADD COLUMN IF NOT EXISTS price numeric(18,4) CHECK (price IS NULL OR price >= 0);
CREATE INDEX IF NOT EXISTS item_part_number ON item (company_id, part_number) WHERE part_number <> '';
