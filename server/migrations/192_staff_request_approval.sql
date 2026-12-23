-- Workflow Studio 3B (23 Dec): purchase requests, expense claims and leave requests can wait for the approvals of Process Setup
-- before they reach the approval they always had. Only adds: a company with no published setup writes none of it.
-- To undo: delete the approval requests of these three types, put the check of 171 back and drop the two columns.

ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return',
                      'delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost',
                      'material_request','expense_claim','leave'));
-- whom a request is about, when it is not who sent it: the employee of a claim or a leave request ({userId, department})
ALTER TABLE approval_request ADD COLUMN IF NOT EXISTS about jsonb;

-- the setup a purchase request started under, like an order's
ALTER TABLE material_request ADD COLUMN IF NOT EXISTS process_snapshot_id text;
