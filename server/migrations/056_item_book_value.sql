-- What the Inventory account holds for each item (financial review 9 Dec). Every stock value posted to Inventory (goods in,
-- goods out, landed costs, price differences, return gaps) moves it by the same amount, so when the last unit of an item
-- leaves the company it takes exactly what is left in the books: no fils of rounding are stranded in Inventory with no stock.
-- Stock in transit between warehouses is still the company's, so it stays in the item's book value.
ALTER TABLE item_cost ADD COLUMN book_value numeric(18,2) NOT NULL DEFAULT 0;
-- Start from the value the stock reports show today: FIFO companies their open lots, the others quantity × average.
UPDATE item_cost c SET book_value = round(c.qty * c.avg_cost, 2)
  WHERE c.qty > 0 AND (SELECT valuation FROM company WHERE id = c.company_id) <> 'fifo';
UPDATE item_cost c SET book_value = COALESCE((SELECT round(sum(l.qty_left * l.unit_cost), 2) FROM cost_layer l
                                               WHERE l.company_id = c.company_id AND l.sku = c.sku AND l.qty_left > 0), round(c.qty * c.avg_cost, 2))
  WHERE c.qty > 0 AND (SELECT valuation FROM company WHERE id = c.company_id) = 'fifo';
