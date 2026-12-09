-- Service calls on the server (Projects > Service Calls, full test 9 Dec): a customer fault, its response time by priority,
-- the warranty from the serial number sold, a technician's visit, and the visit invoiced when it is not covered.
CREATE TABLE service_call (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  doc_no      text NOT NULL,
  customer_id text NOT NULL,
  opened      date NOT NULL,
  issue       text NOT NULL CHECK (length(issue) BETWEEN 1 AND 400),
  sku         text,
  serial_no   text,
  priority    text NOT NULL CHECK (priority IN ('Urgent', 'High', 'Medium', 'Low')),
  status      text NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Scheduled', 'Resolved', 'Closed')),
  warranty    boolean,
  warranty_note text,
  emp_id      text,
  visit_date  date,
  resolution  text,
  resolved_on date,
  charge      numeric(18,2),
  invoice_id  text,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
ALTER TABLE service_call ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON service_call USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
