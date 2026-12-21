-- BRD 20 Dec, BR-106: the Owner deletes a whole transaction chain (quotation, order, delivery, invoice, receipt ...).
--
-- Nothing is wiped from the database. Postings, stock moves and documents are append-only, so a deleted document is
-- hidden instead: its id goes into hidden_doc, and a restrictive row-security policy on every table that holds it (and
-- its lines, its ledger entries and its stock moves) leaves those rows out of every screen and report. The ledger, the
-- customer and supplier balances, the stock ledger and the VAT report are then as if the document had never been
-- posted, while the rows stay on disk for an auditor with database access. The stock and cost each document moved are
-- put back in the same step (stock_balance, item_cost, batches, cost layers), so the stock left matches the ledger.
-- Numbers are never reused: the series counters are not touched and the hidden numbers stay unique.
--
-- chain_deletion keeps who deleted what, when and why, with every document's number, date and amount, for
-- Settings › Deleted documents. Both tables are append-only.

CREATE TABLE chain_deletion (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  deleted_at  timestamptz NOT NULL DEFAULT now(),
  deleted_by  text NOT NULL,
  reason      text NOT NULL CHECK (length(btrim(reason)) > 0),
  docs        jsonb NOT NULL,
  impact      jsonb NOT NULL,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE INDEX chain_deletion_at ON chain_deletion (company_id, deleted_at DESC);
ALTER TABLE chain_deletion ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON chain_deletion USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER chain_deletion_append_only BEFORE UPDATE OR DELETE ON chain_deletion FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- every id that is hidden: documents, and the ledger entries they posted
CREATE TABLE hidden_doc (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  kind        text NOT NULL,
  deletion_id text NOT NULL,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, deletion_id) REFERENCES chain_deletion(company_id, id)
);
ALTER TABLE hidden_doc ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON hidden_doc USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
CREATE TRIGGER hidden_doc_append_only BEFORE UPDATE OR DELETE ON hidden_doc FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- the restrictive policies: a row is seen only while none of the ids it belongs to is hidden
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('enquiry', ARRAY['id']), ('enquiry_line', ARRAY['enquiry_id']),
    ('quotation', ARRAY['id']), ('sales_order', ARRAY['id']), ('sales_line', ARRAY['doc_id']),
    ('deal', ARRAY['id']), ('deal_line', ARRAY['deal_id']),
    ('delivery_note', ARRAY['id']), ('delivery_note_line', ARRAY['delivery_id']), ('delivery_invoice', ARRAY['invoice_id','delivery_id']),
    ('delivery_receipt', ARRAY['id']), ('delivery_receipt_line', ARRAY['receipt_id']),
    ('sales_invoice', ARRAY['id']), ('sales_invoice_line', ARRAY['invoice_id']),
    ('customer_receipt', ARRAY['id']), ('customer_receipt_allocation', ARRAY['receipt_id','invoice_id']),
    ('material_request', ARRAY['id']), ('material_request_line', ARRAY['mr_id']),
    ('rfq', ARRAY['id']), ('rfq_line', ARRAY['rfq_id']), ('rfq_offer', ARRAY['rfq_id']),
    ('purchase_order', ARRAY['id']), ('purchase_order_line', ARRAY['po_id']),
    ('goods_receipt', ARRAY['id']), ('goods_receipt_line', ARRAY['receipt_id']), ('goods_receipt_billed', ARRAY['bill_id','receipt_id']),
    ('purchase_bill', ARRAY['id']), ('purchase_bill_line', ARRAY['bill_id']),
    ('supplier_payment', ARRAY['id']), ('supplier_payment_allocation', ARRAY['payment_id','bill_id']),
    ('journal', ARRAY['id','source_id']), ('journal_line', ARRAY['journal_id']),
    ('stock_move', ARRAY['doc_id']), ('item_cost_adjust', ARRAY['source_id'])
  ) AS v(t, cols)
  LOOP
    IF to_regclass('public.' || r.t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('CREATE POLICY not_deleted ON %I AS RESTRICTIVE FOR SELECT USING (%s)', r.t,
      (SELECT string_agg(format('NOT EXISTS (SELECT 1 FROM hidden_doc h WHERE h.company_id = %I.company_id AND h.id = %I.%I)', r.t, r.t, c), ' AND ')
         FROM unnest(r.cols) AS c));
  END LOOP;
END $$;
