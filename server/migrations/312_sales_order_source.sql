-- 26 Dec: the purchase orders and transfers raised for a sales order, kept for as long as both documents exist. A sales
-- line names its source only while it waits for stock; this keeps the two documents linked after the goods arrive, and
-- before a draft order is submitted. Only adds.
CREATE TABLE IF NOT EXISTS sales_order_source (
  company_id  text NOT NULL REFERENCES company(id),
  so_id       text NOT NULL,
  source_type text NOT NULL CHECK (source_type IN ('po', 'transfer')),
  source_id   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, so_id, source_type, source_id)
);
CREATE INDEX IF NOT EXISTS sales_order_source_source ON sales_order_source (company_id, source_id);
ALTER TABLE sales_order_source ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON sales_order_source;
CREATE POLICY company_scope ON sales_order_source USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- what is linked today: the lines being sourced, the purchase orders awarded from quotes asked for a sales order, and the
-- sourcing written in the history
INSERT INTO sales_order_source (company_id, so_id, source_type, source_id)
SELECT DISTINCT l.company_id, l.doc_id, l.bo_source_type, l.bo_source_id FROM sales_line l
  JOIN sales_order o ON o.company_id = l.company_id AND o.id = l.doc_id
 WHERE l.doc_kind = 'so' AND l.bo_source_id IS NOT NULL AND l.bo_source_type IS NOT NULL
   AND (EXISTS (SELECT 1 FROM purchase_order po WHERE po.company_id = l.company_id AND po.id = l.bo_source_id)
     OR EXISTS (SELECT 1 FROM transfer t WHERE t.company_id = l.company_id AND t.id = l.bo_source_id))
ON CONFLICT DO NOTHING;
INSERT INTO sales_order_source (company_id, so_id, source_type, source_id)
SELECT DISTINCT q.company_id, q.so_id, 'po', q.po_id FROM rfq q
  JOIN sales_order o ON o.company_id = q.company_id AND o.id = q.so_id
  JOIN purchase_order po ON po.company_id = q.company_id AND po.id = q.po_id
 WHERE q.so_id IS NOT NULL AND q.po_id IS NOT NULL
ON CONFLICT DO NOTHING;
INSERT INTO sales_order_source (company_id, so_id, source_type, source_id)
SELECT DISTINCT a.company_id, o.id, 'po', po.id FROM audit_log a
  JOIN sales_order o ON o.company_id = a.company_id AND o.id = a.entity_id
  JOIN purchase_order po ON po.company_id = a.company_id AND po.doc_no = a.after ->> 'docNo'
 WHERE a.action = 'back_order_source' AND a.entity = 'sales_order' AND a.after ->> 'source' = 'po'
ON CONFLICT DO NOTHING;
INSERT INTO sales_order_source (company_id, so_id, source_type, source_id)
SELECT DISTINCT a.company_id, o.id, 'transfer', t.id FROM audit_log a
  JOIN sales_order o ON o.company_id = a.company_id AND o.id = a.entity_id
  JOIN transfer t ON t.company_id = a.company_id AND t.doc_no = a.after ->> 'docNo'
 WHERE a.action = 'back_order_source' AND a.entity = 'sales_order' AND a.after ->> 'source' = 'transfer'
ON CONFLICT DO NOTHING;
