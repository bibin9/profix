-- Estimates and BOQ (Projects > Estimates) on the server. A draft keeps its bill of quantities (lines with the
-- material, labour, plant and any subcontractor bids) and its overheads, contingency and markup; it is saved whole
-- while it is a draft. Then: submitted, approved (below the minimum margin only by the owner), sent, won or lost.
-- A revision is a new row with the next rev number; the one it replaces is kept as superseded.
CREATE TABLE estimate (
  company_id      text NOT NULL,
  id              text NOT NULL,
  doc_no          text NOT NULL,
  rev             int NOT NULL DEFAULT 0 CHECK (rev >= 0),
  parent_id       text,
  doc_date        date NOT NULL,
  branch_id       text NOT NULL,
  customer_id     text NOT NULL,
  title           text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  trade           text NOT NULL CHECK (trade IN ('mep','fitout','fabrication')),
  site            text NOT NULL DEFAULT '' CHECK (length(site) <= 200),
  supply          text NOT NULL DEFAULT 'turnkey' CHECK (supply IN ('turnkey','foc')),
  overhead_pct    numeric(6,2) NOT NULL DEFAULT 12 CHECK (overhead_pct BETWEEN 0 AND 200),
  contingency_pct numeric(6,2) NOT NULL DEFAULT 3 CHECK (contingency_pct BETWEEN 0 AND 200),
  markup_pct      numeric(6,2) NOT NULL DEFAULT 15 CHECK (markup_pct BETWEEN 0 AND 200),
  valid_days      int NOT NULL DEFAULT 30 CHECK (valid_days BETWEEN 1 AND 365),
  lines           jsonb NOT NULL DEFAULT '[]',
  status          text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft','Submitted','Approved','Sent','Won','Lost','Superseded')),
  sell            numeric(18,2),
  cost            numeric(18,2),
  margin_pct      numeric(8,2),
  approved_by     text,
  notes           text,
  lost_reason     text,
  customer_po     text,
  start_date      date,
  end_date        date,
  mr_id           text,
  created_by      text,
  version         int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no, rev),
  FOREIGN KEY (company_id, customer_id) REFERENCES party(company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branch(company_id, id)
);
ALTER TABLE estimate ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON estimate USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
