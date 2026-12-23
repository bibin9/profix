-- Workflow Studio 3C (23 Dec): new and changed customers, suppliers and items can wait for the approvals of Process Setup.
-- Only adds: a company with no rule for them writes none of it, and every record there is today counts as approved.
--   party.unapproved, item.unapproved: a new record that no document may be confirmed or posted with yet
--   master_change: what waits. A new record (already saved, held by the mark above) or a change (kept here, not in the record,
--   until it is approved; the values in use stay as they are).
-- To undo: set both marks to false, delete the approval requests of these three types and the setup of the flow "masters", put
-- the checks of 153 and 193 back, drop the table and the two columns.

ALTER TABLE party ADD COLUMN IF NOT EXISTS unapproved boolean NOT NULL DEFAULT false;
ALTER TABLE item ADD COLUMN IF NOT EXISTS unapproved boolean NOT NULL DEFAULT false;
CREATE INDEX party_unapproved ON party (company_id, id) WHERE unapproved;
CREATE INDEX item_unapproved ON item (company_id, sku) WHERE unapproved;

CREATE TABLE master_change (
  company_id text NOT NULL REFERENCES company(id),
  id         text NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('customer','supplier','item')),
  action     text NOT NULL CHECK (action IN ('new','change')),
  -- the id of the party, or the code of the item
  record_id  text NOT NULL,
  doc_no     text NOT NULL,
  name       text NOT NULL,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','applied','dropped')),
  version    integer NOT NULL DEFAULT 1,
  -- what the person entered, saved again as it is once approved; empty for a new record, which is saved already
  payload    jsonb,
  before     jsonb,
  after      jsonb NOT NULL,
  -- the names of the fields that differ, and the groups a rule looks at (new, credit, bank, tax, price, active, other)
  fields     text[] NOT NULL DEFAULT '{}',
  what       text[] NOT NULL,
  last_error text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at  timestamptz,
  process_snapshot_id text,
  PRIMARY KEY (company_id, id)
);
-- one thing waits for a record at a time
CREATE UNIQUE INDEX master_change_open ON master_change (company_id, kind, record_id) WHERE status = 'draft';
ALTER TABLE master_change ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON master_change USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE process_template DROP CONSTRAINT process_template_flow_check;
ALTER TABLE process_template ADD CONSTRAINT process_template_flow_check CHECK (flow IN ('sales','purchase','transfer','books','masters'));
ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return',
                      'delivery','invoice','receipt','grn','bill','supplier_payment','journal','pdc','stock_entry','landed_cost',
                      'material_request','expense_claim','leave','payroll','customer','supplier','item'));
