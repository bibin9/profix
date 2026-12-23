-- Workflow Studio 3B (23 Dec): payroll can wait for the approvals of Process Setup before Finance approves it. Only adds: a company
-- with no published setup writes none of it. The two columns count the changes of a run and keep the setup it started under.
-- To undo: delete the approval requests of type payroll, put the check of 192 back and drop the two columns.

ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return',
                      'delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost',
                      'material_request','expense_claim','leave','payroll'));
ALTER TABLE payroll_run ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE payroll_run ADD COLUMN IF NOT EXISTS process_snapshot_id text;
