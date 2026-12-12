-- Purchase discounts and the unit a line was bought in (BRD v1.2: BR-42 supplier discounts, BR-38 compound units).
--
-- Discounts (decision D9, proposed default): a line discount (a percentage or an amount) comes off the line first;
-- a discount on the whole document is then spread over the lines by their net after line discounts, the last line
-- taking the fils left over. VAT is charged on the net, and the goods come into stock at the net cost. The order
-- keeps both parts per line, so a bill made from the order carries them over once and never twice.
--
-- Units: the quantity on every line stays in the item's stock unit, as before. The unit the buyer chose (BOX, CTN …)
-- and how many stock units one of it holds are kept beside it, as the item master had them on the day.
--
-- Additive only: new columns with defaults. Existing orders, receipts and bills read exactly as before (no discount,
-- the stock unit with a factor of 1). No posting, stock move or balance is changed.

-- 1. Purchase orders
ALTER TABLE purchase_order ADD COLUMN doc_discount numeric(18,2) NOT NULL DEFAULT 0 CHECK (doc_discount >= 0);
ALTER TABLE purchase_order_line ADD COLUMN discount_pct  numeric(7,4) CHECK (discount_pct IS NULL OR (discount_pct >= 0 AND discount_pct <= 100));
ALTER TABLE purchase_order_line ADD COLUMN line_discount numeric(18,2) NOT NULL DEFAULT 0 CHECK (line_discount >= 0);
ALTER TABLE purchase_order_line ADD COLUMN doc_discount  numeric(18,2) NOT NULL DEFAULT 0 CHECK (doc_discount >= 0);
ALTER TABLE purchase_order_line ADD COLUMN uom           text;
ALTER TABLE purchase_order_line ADD COLUMN uom_factor    numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0);
-- The cost one stock unit comes in at: the order price, or after discounts the net divided by the quantity.
ALTER TABLE purchase_order_line ADD COLUMN net_unit numeric(18,4)
  GENERATED ALWAYS AS (CASE WHEN line_discount + doc_discount = 0 THEN unit_price ELSE round(net / qty, 4) END) STORED;

-- 2. Goods receipts: the unit the goods were counted in
ALTER TABLE goods_receipt_line ADD COLUMN uom        text;
ALTER TABLE goods_receipt_line ADD COLUMN uom_factor numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0);

-- 3. Supplier bills: the supplier's actual invoice terms
ALTER TABLE purchase_bill ADD COLUMN doc_discount numeric(18,2) NOT NULL DEFAULT 0 CHECK (doc_discount >= 0);
ALTER TABLE purchase_bill_line ADD COLUMN discount_pct  numeric(7,4) CHECK (discount_pct IS NULL OR (discount_pct >= 0 AND discount_pct <= 100));
ALTER TABLE purchase_bill_line ADD COLUMN line_discount numeric(18,2) NOT NULL DEFAULT 0 CHECK (line_discount >= 0);
ALTER TABLE purchase_bill_line ADD COLUMN doc_discount  numeric(18,2) NOT NULL DEFAULT 0 CHECK (doc_discount >= 0);
ALTER TABLE purchase_bill_line ADD COLUMN uom           text;
ALTER TABLE purchase_bill_line ADD COLUMN uom_factor    numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_factor > 0);
