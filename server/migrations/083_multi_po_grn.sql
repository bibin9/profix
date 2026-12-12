-- Several purchase orders received on one goods receipt (BRD v1.2: BR-40, BR-63).
--
-- Each receipt line now names the order it came from as well as the order's line number, so two orders that both
-- have a line 1 (or the same item) can be received together without losing which order each quantity belongs to.
-- The receipt's own po_id stays: the order it was received against, or the first of the orders it combines, so every
-- screen and report that follows a receipt to "its" order keeps working.
--
-- Decision D8 (proposed default): orders are combined only when they share the supplier, branch, warehouse and
-- currency. That is checked by the server when the receipt is posted.
--
-- Additive: one new column, filled once for the receipts already posted from their own po_id. Receipts are
-- append-only, so the fill switches the guard off for this one statement and back on.

ALTER TABLE goods_receipt_line ADD COLUMN po_id text;

ALTER TABLE goods_receipt_line DISABLE TRIGGER goods_receipt_line_append_only;
UPDATE goods_receipt_line gl SET po_id = g.po_id
  FROM goods_receipt g
 WHERE g.company_id = gl.company_id AND g.id = gl.receipt_id AND gl.po_line_no IS NOT NULL AND g.po_id IS NOT NULL;
ALTER TABLE goods_receipt_line ENABLE TRIGGER goods_receipt_line_append_only;

-- An order line is on a receipt at most once; the same line number of two different orders can be.
DROP INDEX goods_receipt_line_po;
CREATE UNIQUE INDEX goods_receipt_line_po ON goods_receipt_line (company_id, receipt_id, po_id, po_line_no) WHERE po_line_no IS NOT NULL;
ALTER TABLE goods_receipt_line ADD CONSTRAINT goods_receipt_line_po_named CHECK (po_line_no IS NULL OR po_id IS NOT NULL) NOT VALID;
ALTER TABLE goods_receipt_line VALIDATE CONSTRAINT goods_receipt_line_po_named;
CREATE INDEX goods_receipt_line_order ON goods_receipt_line (company_id, po_id) WHERE po_id IS NOT NULL;

-- Every order a receipt brought goods in for (one row per receipt and order), for the reports and ratings that follow
-- receipts to orders. security_invoker: the view is read with the signed-in company's row security, like a table.
CREATE VIEW goods_receipt_order WITH (security_invoker = true) AS
  SELECT DISTINCT g.company_id, g.id AS receipt_id, g.doc_no, g.doc_date, COALESCE(gl.po_id, g.po_id) AS po_id
    FROM goods_receipt g JOIN goods_receipt_line gl ON gl.company_id = g.company_id AND gl.receipt_id = g.id
   WHERE COALESCE(gl.po_id, g.po_id) IS NOT NULL;
