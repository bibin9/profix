-- UAT review F03: a quotation keeps the warehouse it was quoted from ("Ship from"), so accepting it creates the
-- sales order for that same warehouse instead of the branch's first store. Older quotations keep NULL (branch's first).
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS wh text;
