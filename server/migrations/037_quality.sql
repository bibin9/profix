-- Quality inspections and non-conformance reports on the server (functionality list, item 3).

CREATE TABLE qc_inspection (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  doc_date     date NOT NULL,
  type         text NOT NULL CHECK (type IN ('Incoming','Outgoing','In-process')),
  sku          text NOT NULL,
  lot_qty      numeric(18,4) NOT NULL CHECK (lot_qty > 0),
  sample       integer NOT NULL,
  po_id        text,
  receipt_id   text,
  receipt_no   text,
  supplier_id  text,
  wh           text NOT NULL,
  branch_id    text NOT NULL,
  ref_no       text NOT NULL DEFAULT '',
  template     text NOT NULL,
  readings     jsonb NOT NULL,
  rejected_qty numeric(18,4) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
  result       text NOT NULL CHECK (result IN ('Accepted','Rejected','Partly accepted')),
  note         text NOT NULL DEFAULT '',
  by_user      text,
  ncr_id       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
-- a receipt line is inspected once
CREATE UNIQUE INDEX qc_inspection_receipt ON qc_inspection (company_id, receipt_id, sku) WHERE receipt_id IS NOT NULL;
ALTER TABLE qc_inspection ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON qc_inspection USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE ncr (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  doc_no        text NOT NULL,
  doc_date      date NOT NULL,
  inspection_id text,
  sku           text NOT NULL,
  qty           numeric(18,4) NOT NULL CHECK (qty > 0),
  supplier_id   text,
  wh            text NOT NULL,
  branch_id     text NOT NULL,
  problem       text NOT NULL,
  severity      text NOT NULL CHECK (severity IN ('Minor','Major','Critical')),
  owner         text,
  due           date NOT NULL,
  status        text NOT NULL CHECK (status IN ('Open','Action taken','Closed')),
  disposition   text CHECK (disposition IN ('Return to supplier','Scrap','Rework','Use as is')),
  root_cause    text,
  action        text,
  out_doc_no    text,
  closed_on     date,
  verification  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no),
  FOREIGN KEY (company_id, sku) REFERENCES item(company_id, sku),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
ALTER TABLE ncr ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON ncr USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
