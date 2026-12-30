-- 30 Dec (client): one unit of an item can have more than one barcode. The scanner lookup (item_barcode) already holds any
-- number of them; the item list now reads an item's barcodes from it, so it needs an index by item. Nothing else changes.
CREATE INDEX IF NOT EXISTS item_barcode_item ON item_barcode (company_id, sku);
