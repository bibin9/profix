-- Client feedback 16 Dec (8.2 to 8.5), first part: a sales or purchase return can go through a return request that is
-- approved before anything is posted. Process Setup decides when a request is needed (the return step set to
-- "Request first", or approval rules on returns) and who approves it, by the same rules, levels, delegation and
-- escalation as orders. The request keeps what the return will post (the same body the return screens send) and posts
-- it, unchanged, once approved. A request may be marked a warranty case, which approval rules can look at.
CREATE TABLE return_request (
  company_id          text NOT NULL REFERENCES company(id),
  id                  text NOT NULL,
  doc_no              text NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('sales','purchase')),
  -- which return it posts: on one invoice or order, on several, or without one
  mode                text NOT NULL CHECK (mode IN ('invoice','invoices','direct','order','orders','direct_purchase')),
  doc_date            date NOT NULL,
  party_id            text NOT NULL,
  branch_id           text NOT NULL,
  reason              text NOT NULL DEFAULT '',
  warranty            boolean NOT NULL DEFAULT false,
  payload             jsonb NOT NULL,
  -- what the screens show: the items, quantities credited and taken back, and the invoices or orders it is on
  summary             jsonb NOT NULL DEFAULT '{}',
  amount              numeric(18,2) NOT NULL DEFAULT 0,
  categories          text[] NOT NULL DEFAULT '{}',
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','cancelled')),
  version             integer NOT NULL DEFAULT 1,
  process_snapshot_id text,
  created_by          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  posted_by           text,
  posted_at           timestamptz,
  posted_docs         jsonb NOT NULL DEFAULT '[]',
  cancelled_by        text,
  cancel_reason       text NOT NULL DEFAULT '',
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE INDEX return_request_list ON return_request (company_id, kind, doc_date DESC, doc_no DESC);
ALTER TABLE return_request ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON return_request USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- approvals can now wait on a return request as well
ALTER TABLE approval_request DROP CONSTRAINT approval_request_doc_type_check;
ALTER TABLE approval_request ADD CONSTRAINT approval_request_doc_type_check
  CHECK (doc_type IN ('quotation','sales_order','purchase_order','transfer','sales_return','purchase_return'));
