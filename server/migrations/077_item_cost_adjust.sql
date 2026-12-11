-- Stock value that changes without goods moving (retest 11 Dec: Items showed AED 3,000 while the ledger held 3,024).
-- A supplier bill at a higher price than the goods receipt, a landed charge on a bill and a landed cost voucher each
-- raise the average cost of the stock still held (Dr Inventory). The server already did that, but the screens
-- rebuild the average from the stock moves alone, so they never saw it. Each such change is now recorded here and
-- sent to the screens with the stock moves.
--
-- Additive only: a new append-only table, filled once from what is already posted. No posting, journal, stock move,
-- average cost or book value is changed by this migration.
CREATE TABLE item_cost_adjust (
  id            bigserial PRIMARY KEY,
  company_id    text NOT NULL,
  sku           text NOT NULL,
  adj_date      date NOT NULL,
  amount        numeric(18,2) NOT NULL,              -- added to the value of the stock held (negative lowers it)
  -- the last stock move posted before it, so a screen applies it between the right moves of the same day
  after_move_id bigint NOT NULL DEFAULT 0,
  source_type   text NOT NULL CHECK (source_type IN ('bill_price','bill_landed','landed_voucher')),
  source_id     text NOT NULL,
  doc_no        text NOT NULL,
  at            timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku)
);
CREATE INDEX item_cost_adjust_item ON item_cost_adjust (company_id, sku, adj_date, id);
ALTER TABLE item_cost_adjust ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON item_cost_adjust USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER item_cost_adjust_append_only BEFORE UPDATE OR DELETE ON item_cost_adjust FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Existing landed charges on bills and landed cost vouchers: their share for stock held is already recorded.
INSERT INTO item_cost_adjust (company_id, sku, adj_date, amount, after_move_id, source_type, source_id, doc_no)
SELECT a.company_id, a.sku, b.doc_date, a.to_stock,
       COALESCE((SELECT max(m.id) FROM stock_move m WHERE m.company_id = a.company_id AND m.move_date <= b.doc_date), 0),
       'bill_landed', a.charge_bill_id, b.doc_no
  FROM landed_cost_alloc a JOIN purchase_bill b ON b.company_id = a.company_id AND b.id = a.charge_bill_id
 WHERE a.to_stock <> 0;

INSERT INTO item_cost_adjust (company_id, sku, adj_date, amount, after_move_id, source_type, source_id, doc_no)
SELECT a.company_id, a.sku, v.doc_date, a.to_stock,
       COALESCE((SELECT max(m.id) FROM stock_move m WHERE m.company_id = a.company_id AND m.move_date <= v.doc_date), 0),
       'landed_voucher', a.voucher_id, v.doc_no
  FROM landed_voucher_alloc a JOIN landed_voucher v ON v.company_id = a.company_id AND v.id = a.voucher_id
 WHERE a.to_stock <> 0;

-- Existing bills at a price different from the receipt: the part that went into stock is the bill's Inventory debit
-- less the stock it brought in itself (goods bought straight on the bill). It is shared over the bill's order and
-- receipt lines by each line's price difference, the last line taking the rounding.
DO $$
DECLARE
  b record; l record; rest numeric; total_w numeric; n int; i int; part numeric;
BEGIN
  FOR b IN
    SELECT pb.company_id, pb.id, pb.doc_no, pb.doc_date,
           COALESCE((SELECT sum(jl.debit - jl.credit) FROM journal j JOIN journal_line jl ON jl.company_id = j.company_id AND jl.journal_id = j.id
                      JOIN account ac ON ac.company_id = jl.company_id AND ac.code = jl.account AND ac.purpose = 'inventory'
                     WHERE j.company_id = pb.company_id AND j.source_type = 'purchase_bill' AND j.source_id = pb.id), 0)
         - COALESCE((SELECT sum(m.value) FROM stock_move m WHERE m.company_id = pb.company_id AND m.doc_id = pb.id AND m.kind = 'receipt'), 0) AS to_stock
      FROM purchase_bill pb
     WHERE pb.landed_for IS NULL
  LOOP
    CONTINUE WHEN b.to_stock = 0;
    rest := b.to_stock;
    SELECT count(*), COALESCE(sum(abs(x.diff)), 0) INTO n, total_w FROM (
      SELECT bl.net - round(bl.qty * COALESCE(gl.unit_cost, pl.unit_price), 2) AS diff
        FROM purchase_bill_line bl
        JOIN purchase_bill pb2 ON pb2.company_id = bl.company_id AND pb2.id = bl.bill_id
        LEFT JOIN goods_receipt_line gl ON gl.company_id = bl.company_id AND gl.receipt_id = bl.receipt_id AND gl.po_line_no = bl.receipt_line_no
        LEFT JOIN purchase_order_line pl ON pl.company_id = bl.company_id AND pl.po_id = pb2.po_id AND pl.line_no = bl.po_line_no
       WHERE bl.company_id = b.company_id AND bl.bill_id = b.id AND bl.sku IS NOT NULL
         AND (bl.receipt_id IS NOT NULL OR bl.po_line_no IS NOT NULL)
         AND bl.net <> round(bl.qty * COALESCE(gl.unit_cost, pl.unit_price), 2)) x;
    CONTINUE WHEN n = 0;
    i := 0;
    FOR l IN
      SELECT bl.sku, bl.net - round(bl.qty * COALESCE(gl.unit_cost, pl.unit_price), 2) AS diff
        FROM purchase_bill_line bl
        JOIN purchase_bill pb2 ON pb2.company_id = bl.company_id AND pb2.id = bl.bill_id
        LEFT JOIN goods_receipt_line gl ON gl.company_id = bl.company_id AND gl.receipt_id = bl.receipt_id AND gl.po_line_no = bl.receipt_line_no
        LEFT JOIN purchase_order_line pl ON pl.company_id = bl.company_id AND pl.po_id = pb2.po_id AND pl.line_no = bl.po_line_no
       WHERE bl.company_id = b.company_id AND bl.bill_id = b.id AND bl.sku IS NOT NULL
         AND (bl.receipt_id IS NOT NULL OR bl.po_line_no IS NOT NULL)
         AND bl.net <> round(bl.qty * COALESCE(gl.unit_cost, pl.unit_price), 2)
       ORDER BY bl.line_no
    LOOP
      i := i + 1;
      part := CASE WHEN i = n THEN rest ELSE round(b.to_stock * abs(l.diff) / NULLIF(total_w, 0), 2) END;
      rest := rest - part;
      IF part <> 0 THEN
        INSERT INTO item_cost_adjust (company_id, sku, adj_date, amount, after_move_id, source_type, source_id, doc_no)
        VALUES (b.company_id, l.sku, b.doc_date, part,
                COALESCE((SELECT max(m.id) FROM stock_move m WHERE m.company_id = b.company_id AND m.move_date <= b.doc_date), 0),
                'bill_price', b.id, b.doc_no);
      END IF;
    END LOOP;
  END LOOP;
END $$;
