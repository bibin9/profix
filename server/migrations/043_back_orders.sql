-- Back orders (the Superfix parts-planning logic on sales orders). When an order is confirmed it holds what is free in
-- its warehouse (reserved_qty) and the rest of each stock line waits as back_ordered_qty. Stock that comes in later
-- (goods receipt, transfer receipt, return, count gain) goes to waiting lines first: the line it was bought or moved for,
-- then the oldest order. A back-ordered line can be sourced once, by a purchase order or a transfer, with the date the
-- goods are expected.
ALTER TABLE sales_line
  ADD COLUMN back_ordered_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (back_ordered_qty >= 0),
  ADD COLUMN bo_source_type text CHECK (bo_source_type IN ('po','transfer')),
  ADD COLUMN bo_source_id text,
  ADD COLUMN bo_source_no text,
  ADD COLUMN bo_expected date;

-- Orders confirmed before this change: what each open stock line still needs, less what it holds, is back-ordered.
UPDATE sales_line l SET back_ordered_qty = greatest(0, l.qty - l.reserved_qty - coalesce((
    SELECT sum(greatest(il.delivered_qty, il.credited_qty)) FROM sales_invoice_line il JOIN sales_invoice v ON v.company_id = il.company_id AND v.id = il.invoice_id
     WHERE il.company_id = l.company_id AND v.so_id = l.doc_id AND il.so_line_no = l.line_no), 0))
  FROM sales_order o, item i
 WHERE l.doc_kind = 'so' AND o.company_id = l.company_id AND o.id = l.doc_id AND o.status IN ('confirmed','partly_invoiced')
   AND i.company_id = l.company_id AND i.sku = l.sku AND i.kind = 'stock';

CREATE INDEX sales_line_back_ordered ON sales_line (company_id, sku) WHERE doc_kind = 'so' AND back_ordered_qty > 0;
