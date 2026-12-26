-- 26 Dec: goods written off on a transfer leave the item's stock value. Writing off what arrived short or damaged posted the loss
-- (Dr stock adjustments, Cr goods in transit), but the item still counted those goods, so its quantity, value and average cost
-- stayed too high for good and the stock check on Home never agreed with the ledger again.
-- No journal, stock move or document changes. Additive, and what was already written off is taken off each item once.

-- a value change can now carry the quantity that left with it, so the screens that rebuild the average cost follow
ALTER TABLE item_cost_adjust ADD COLUMN qty numeric(18,4) NOT NULL DEFAULT 0;
ALTER TABLE item_cost_adjust DROP CONSTRAINT item_cost_adjust_source_type_check;
ALTER TABLE item_cost_adjust ADD CONSTRAINT item_cost_adjust_source_type_check CHECK (source_type IN ('bill_price','bill_landed','landed_voucher','transfer_write_off'));

DO $$
DECLARE
  w record; c record; l record; q1 numeric; need numeric; took numeric; part numeric; held numeric; gap numeric; n numeric; d date; m bigint;
BEGIN
  FOR w IN
    SELECT tl.company_id, tl.sku, tl.transfer_id, t.doc_no, sum(tl.written_off_qty) AS qty, sum(tl.written_off_value) AS value, co.valuation
      FROM transfer_line tl JOIN transfer t ON t.company_id = tl.company_id AND t.id = tl.transfer_id JOIN company co ON co.id = tl.company_id
     WHERE tl.written_off_qty > 0 GROUP BY tl.company_id, tl.sku, tl.transfer_id, t.doc_no, co.valuation ORDER BY tl.company_id, tl.sku, t.doc_no
  LOOP
    SELECT qty, avg_cost, book_value INTO c FROM item_cost WHERE company_id = w.company_id AND sku = w.sku FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    q1 := c.qty - w.qty;
    IF w.valuation = 'fifo' THEN
      -- the oldest lots go; what they cost above or below the value written off stays with the lots still held
      need := w.qty; took := 0;
      FOR l IN SELECT id, qty_left, unit_cost FROM cost_layer WHERE company_id = w.company_id AND sku = w.sku AND qty_left > 0 ORDER BY in_date, id FOR UPDATE LOOP
        EXIT WHEN need <= 0;
        part := least(need, l.qty_left);
        UPDATE cost_layer SET qty_left = qty_left - part WHERE company_id = w.company_id AND id = l.id;
        took := took + part * l.unit_cost; need := need - part;
      END LOOP;
      took := took + greatest(need, 0) * c.avg_cost;
      SELECT COALESCE(sum(qty_left), 0) INTO held FROM cost_layer WHERE company_id = w.company_id AND sku = w.sku AND qty_left > 0;
      gap := took - w.value;
      IF held > 0 THEN UPDATE cost_layer SET unit_cost = greatest(unit_cost + gap / held, 0) WHERE company_id = w.company_id AND sku = w.sku AND qty_left > 0; END IF;
      SELECT round(sum(qty_left * unit_cost) / NULLIF(sum(qty_left), 0), 4) INTO n FROM cost_layer WHERE company_id = w.company_id AND sku = w.sku AND qty_left > 0;
      n := COALESCE(n, c.avg_cost);
    ELSE
      n := CASE WHEN q1 > 0 THEN greatest(round((c.qty * c.avg_cost - w.value) / q1, 4), 0) ELSE c.avg_cost END;
    END IF;
    UPDATE item_cost SET qty = q1, avg_cost = n, book_value = book_value - w.value WHERE company_id = w.company_id AND sku = w.sku;
    -- the server counted the goods until today, so the screens take them off after the last move too
    SELECT max(id), max(move_date) INTO m, d FROM stock_move WHERE company_id = w.company_id;
    INSERT INTO item_cost_adjust (company_id, sku, adj_date, amount, qty, after_move_id, source_type, source_id, doc_no)
    VALUES (w.company_id, w.sku, greatest(d, (now() AT TIME ZONE 'Asia/Dubai')::date), -w.value, -w.qty, COALESCE(m, 0), 'transfer_write_off', w.transfer_id, w.doc_no);
  END LOOP;
END $$;

-- the numbered units written off are gone, not still on the way: as many as were written off, of transfers that are closed
UPDATE item_serial s SET status = 'out', out_kind = 'adjust_out', out_date = x.day, out_doc_type = 'TRF', out_doc_id = x.id, out_doc_no = x.doc_no, transit_doc = NULL
  FROM (SELECT t.company_id, t.id, t.doc_no, l.sku, COALESCE((SELECT max(j.journal_date) FROM journal j WHERE j.company_id = t.company_id AND j.source_type = 'transfer_write_off' AND j.source_id = t.id), t.doc_date) AS day
          FROM transfer t JOIN transfer_line l ON l.company_id = t.company_id AND l.transfer_id = t.id
         WHERE t.status = 'received' GROUP BY t.company_id, t.id, t.doc_no, t.doc_date, l.sku HAVING sum(l.written_off_qty) > 0) x
 WHERE s.company_id = x.company_id AND s.sku = x.sku AND s.transit_doc = x.id AND s.status = 'in_transit';
