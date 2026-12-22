-- BRD 20 Dec (BR-104), stage 3: Save then Submit on the screens that post to stock or the books (sales invoice, delivery
-- note, sales return, goods receipt, supplier bill, purchase return, customer receipt, supplier payment, journal,
-- post-dated cheque, stock entry, landed cost). Save keeps the document as a draft here: nothing moves in stock or the
-- ledger. Submit posts it once through the document's own posting, with every check it makes today.
-- Additive only: one new table, and a fourth Process Setup flow (accounts and stock entries) for the draft switches of
-- documents that are not in the sales or purchase flows.
CREATE TABLE IF NOT EXISTS posting_draft (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  doc_type      text NOT NULL,
  draft_no      text NOT NULL,
  branch_id     text,
  -- the posting request kept as it will be sent on Submit (an allowed path for the document type, and its body)
  path          text NOT NULL,
  payload       jsonb NOT NULL,
  -- the screen's own fields, to open the draft again for Edit
  form          jsonb NOT NULL DEFAULT '{}'::jsonb,
  party_name    text NOT NULL DEFAULT '',
  amount        numeric(18,2),
  doc_date      date,
  summary       text NOT NULL DEFAULT '',
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitting','submitted')),
  version       integer NOT NULL DEFAULT 1,
  last_error    text,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  submitted_by  text,
  submitted_at  timestamptz,
  submitted_doc_id text,
  submitted_doc_no text,
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS posting_draft_no ON posting_draft (company_id, draft_no);
CREATE INDEX IF NOT EXISTS posting_draft_open ON posting_draft (company_id, status, doc_type, updated_at DESC);
ALTER TABLE posting_draft ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON posting_draft;
CREATE POLICY company_scope ON posting_draft USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE process_template DROP CONSTRAINT IF EXISTS process_template_flow_check;
ALTER TABLE process_template ADD CONSTRAINT process_template_flow_check CHECK (flow IN ('sales','purchase','transfer','books'));

-- files kept on a posting draft until it is submitted (they then move to the posted document). The return request's
-- files (16 Dec 8.2) were refused by this check too: it is added here as well.
ALTER TABLE attachment DROP CONSTRAINT IF EXISTS attachment_doc_type_check;
ALTER TABLE attachment ADD CONSTRAINT attachment_doc_type_check CHECK (doc_type IN ('quotation','sales_order','sales_invoice','credit_note','customer_receipt',
  'purchase_order','purchase_bill','goods_receipt','supplier_payment','transfer','adjustment','journal','contra','item','customer','supplier',
  'enquiry','delivery_note','purchase_return','return_request','posting_draft'));
