-- Workflow Studio 1B (22 Dec): approval before posting. A posting draft (153) can wait for approval before it is posted, like a
-- quotation, an order or a transfer does. Only adds: a company with no published setup writes none of it.

-- the documents that can wait for approval: the ten posting drafts that had no gate (returns wait as return requests, 136)
ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return',
                      'delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost'));
-- what was approved, as the server worked it out: a posting that no longer matches it is approved again
ALTER TABLE approval_request ADD COLUMN IF NOT EXISTS content_hash text;

-- the setup a draft waits under (its requests name the draft: approval_request.doc_id)
ALTER TABLE posting_draft ADD COLUMN IF NOT EXISTS process_snapshot_id text;

-- a recurring document that waits for approval keeps its date: it is not made again
ALTER TABLE recurring_run ADD COLUMN IF NOT EXISTS draft_id text;
ALTER TABLE recurring_run DROP CONSTRAINT recurring_run_status_check;
ALTER TABLE recurring_run ADD CONSTRAINT recurring_run_status_check CHECK (status IN ('pending','done','waiting'));
CREATE INDEX IF NOT EXISTS recurring_run_draft ON recurring_run (company_id, draft_id) WHERE draft_id IS NOT NULL;
