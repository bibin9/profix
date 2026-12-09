-- Start a purchase or sale at any stage (9 Dec): goods can be received without a purchase order, a receipt against an
-- order can take items the order did not have, goods can go back to a supplier without an order, and a customer can
-- return goods without an invoice. Lines that come from a source document keep the source's line number; lines that
-- do not carry their own line number instead. Existing documents are unchanged.

-- 1. Goods receipts without an order, and receipt lines that are not on the order.
ALTER TABLE goods_receipt ALTER COLUMN po_id DROP NOT NULL;
ALTER TABLE goods_receipt ADD COLUMN branch_id text;
ALTER TABLE goods_receipt_line DROP CONSTRAINT goods_receipt_line_pkey;
ALTER TABLE goods_receipt_line ALTER COLUMN po_line_no DROP NOT NULL;
ALTER TABLE goods_receipt_line ADD COLUMN line_no integer;
ALTER TABLE goods_receipt_line ADD COLUMN tax_code text;
ALTER TABLE goods_receipt_line ADD COLUMN description text NOT NULL DEFAULT '';
ALTER TABLE goods_receipt_line ADD CONSTRAINT goods_receipt_line_key CHECK (po_line_no IS NOT NULL OR line_no IS NOT NULL);
CREATE UNIQUE INDEX goods_receipt_line_po ON goods_receipt_line (company_id, receipt_id, po_line_no) WHERE po_line_no IS NOT NULL;
CREATE UNIQUE INDEX goods_receipt_line_own ON goods_receipt_line (company_id, receipt_id, line_no) WHERE po_line_no IS NULL;

-- What has been billed of each receipt line that is not on an order (order lines keep billed_qty on the order line).
-- Append-only, like the receipt itself.
CREATE TABLE goods_receipt_billed (
  company_id   text NOT NULL,
  receipt_id   text NOT NULL,
  line_no      integer NOT NULL,
  bill_id      text NOT NULL,
  bill_line_no integer NOT NULL,
  qty          numeric(18,4) NOT NULL CHECK (qty > 0),
  PRIMARY KEY (company_id, bill_id, bill_line_no),
  FOREIGN KEY (company_id, receipt_id) REFERENCES goods_receipt(company_id, id),
  FOREIGN KEY (company_id, bill_id) REFERENCES purchase_bill(company_id, id)
);
CREATE INDEX goods_receipt_billed_receipt ON goods_receipt_billed (company_id, receipt_id, line_no);
ALTER TABLE goods_receipt_billed ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON goods_receipt_billed USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER goods_receipt_billed_append_only BEFORE UPDATE OR DELETE ON goods_receipt_billed FOR EACH ROW EXECUTE FUNCTION forbid_change();

ALTER TABLE purchase_bill_line ADD COLUMN receipt_id text;
ALTER TABLE purchase_bill_line ADD COLUMN receipt_line_no integer;

-- 2. Purchase returns without an order.
ALTER TABLE purchase_return ALTER COLUMN po_id DROP NOT NULL;
ALTER TABLE purchase_return_line DROP CONSTRAINT purchase_return_line_pkey;
ALTER TABLE purchase_return_line ALTER COLUMN po_line_no DROP NOT NULL;
ALTER TABLE purchase_return_line ADD COLUMN line_no integer;
ALTER TABLE purchase_return_line ADD COLUMN tax_code text;
ALTER TABLE purchase_return_line ADD CONSTRAINT purchase_return_line_key CHECK (po_line_no IS NOT NULL OR line_no IS NOT NULL);
CREATE UNIQUE INDEX purchase_return_line_po ON purchase_return_line (company_id, return_id, po_line_no) WHERE po_line_no IS NOT NULL;
CREATE UNIQUE INDEX purchase_return_line_own ON purchase_return_line (company_id, return_id, line_no) WHERE po_line_no IS NULL;

-- 3. Sales returns (credit notes) without an invoice.
ALTER TABLE credit_note ALTER COLUMN invoice_id DROP NOT NULL;
ALTER TABLE credit_note ADD COLUMN branch_id text;
ALTER TABLE credit_note_line DROP CONSTRAINT credit_note_line_pkey;
ALTER TABLE credit_note_line ALTER COLUMN invoice_line_no DROP NOT NULL;
ALTER TABLE credit_note_line ADD COLUMN line_no integer;
ALTER TABLE credit_note_line ADD COLUMN tax_code text;
ALTER TABLE credit_note_line ADD COLUMN unit_price numeric(18,4);
ALTER TABLE credit_note_line ADD CONSTRAINT credit_note_line_key CHECK (invoice_line_no IS NOT NULL OR line_no IS NOT NULL);
CREATE UNIQUE INDEX credit_note_line_inv ON credit_note_line (company_id, credit_id, invoice_line_no) WHERE invoice_line_no IS NOT NULL;
CREATE UNIQUE INDEX credit_note_line_own ON credit_note_line (company_id, credit_id, line_no) WHERE invoice_line_no IS NULL;
