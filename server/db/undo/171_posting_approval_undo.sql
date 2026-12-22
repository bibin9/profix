-- Undo of 171_posting_approval.sql: posting documents are posted without approval again. Run by hand, as the database owner,
-- after deploying the application version from before it. It refuses while a draft waits for approval or a setup still holds a
-- posting document, because the older version cannot read them: decide the drafts and remove those rules first.
-- Decided requests of posting documents are removed; their decisions stay in the audit log.
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM approval_request WHERE status='pending' AND doc_type IN ('delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost'))
     OR EXISTS (SELECT 1 FROM recurring_run WHERE status='waiting')
     OR EXISTS (SELECT 1 FROM process_version WHERE status IN ('published','draft') AND definition::text ~ '"(delivery|invoice|receipt|grn|bill|supplier_payment|journal|pdc|stock_entry|landed_cost)\.post"')
  THEN RAISE EXCEPTION 'a draft waits for approval, or a setup still holds a posting document for approval: decide or change them first'; END IF;
END $$;
ALTER TABLE approval_step DISABLE TRIGGER approval_step_append_only;
DELETE FROM approval_step s USING approval_request r WHERE r.company_id=s.company_id AND r.id=s.request_id
  AND r.doc_type IN ('delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost');
ALTER TABLE approval_step ENABLE TRIGGER approval_step_append_only;
DELETE FROM approval_request WHERE doc_type IN ('delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost');
ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return'));
ALTER TABLE approval_request DROP COLUMN IF EXISTS content_hash;
ALTER TABLE posting_draft DROP COLUMN IF EXISTS process_snapshot_id;
DROP INDEX IF EXISTS recurring_run_draft;
ALTER TABLE recurring_run DROP CONSTRAINT recurring_run_status_check;
ALTER TABLE recurring_run ADD CONSTRAINT recurring_run_status_check CHECK (status IN ('pending','done'));
ALTER TABLE recurring_run DROP COLUMN IF EXISTS draft_id;
DELETE FROM schema_migration WHERE name = '171_posting_approval.sql';
COMMIT;
