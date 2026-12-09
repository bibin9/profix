-- Paper and board on the server (Inventory > Paper & Board, full test 9 Dec): an item kept in sheets carries its paper
-- weight (GSM) and sheet size, so reams, pallets and kilos convert by formula. REAM and PLT are ordinary pack units.
ALTER TABLE item ADD COLUMN paper jsonb CHECK (paper IS NULL OR jsonb_typeof(paper) = 'object');
