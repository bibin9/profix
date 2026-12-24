-- CRM stage 3c (CRM BRD, CRM-10): customer complaints with their category, team, time to resolve, escalation, warranty check,
-- resolution and the customer's own rating. Additive only: service calls stay as they are, and one can be made from a complaint.
CREATE TABLE crm_ticket (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  doc_no       text NOT NULL,
  customer_id  text NOT NULL,
  contact      text NOT NULL DEFAULT '' CHECK (length(contact) <= 160),
  subject      text NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  details      text NOT NULL DEFAULT '' CHECK (length(details) <= 4000),
  category     text NOT NULL,
  priority     text NOT NULL CHECK (priority IN ('Urgent','High','Medium','Low')),
  -- waiting: for the customer; the time does not run meanwhile
  status       text NOT NULL DEFAULT 'New' CHECK (status IN ('New','In progress','Waiting','Resolved','Closed','Cancelled')),
  branch_id    text,
  team_id      text,
  owner_id     text,
  sku          text,
  serial_no    text,
  warranty     boolean,
  warranty_note text NOT NULL DEFAULT '',
  invoice_id   text,
  order_id     text,
  service_call_id text,
  opened_at    timestamptz NOT NULL DEFAULT now(),
  started_at   timestamptz,
  due_at       timestamptz NOT NULL,
  waiting_since timestamptz,
  waited_min   int NOT NULL DEFAULT 0,
  escalated_at timestamptz,
  resolved_at  timestamptz,
  result       text CHECK (result IN ('Repaired','Replaced','Credit or refund','Explained','Not accepted','Other')),
  resolution   text NOT NULL DEFAULT '' CHECK (length(resolution) <= 2000),
  reopened     int NOT NULL DEFAULT 0,
  closed_at    timestamptz,
  rating       int CHECK (rating BETWEEN 1 AND 5),
  feedback     text NOT NULL DEFAULT '' CHECK (length(feedback) <= 1000),
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  version      int NOT NULL DEFAULT 1,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, doc_no)
);
CREATE INDEX crm_ticket_customer ON crm_ticket (company_id, customer_id);
CREATE INDEX crm_ticket_due ON crm_ticket (company_id, due_at) WHERE status IN ('New','In progress');

-- what was written down while working on it
CREATE TABLE crm_ticket_note (
  company_id text NOT NULL REFERENCES company(id),
  id         bigserial,
  ticket_id  text NOT NULL,
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  by_user    text,
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, ticket_id) REFERENCES crm_ticket (company_id, id)
);
CREATE INDEX crm_ticket_note_of ON crm_ticket_note (company_id, ticket_id, id);

-- the company's own categories (with the team each goes to) and hours to resolve; null: the ones PROfix starts with.
-- ticket_escalate_hours: how long after the time has passed the manager is told; null: never
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS ticket_categories jsonb, ADD COLUMN IF NOT EXISTS ticket_hours jsonb,
                        ADD COLUMN IF NOT EXISTS ticket_escalate_hours int DEFAULT 0 CHECK (ticket_escalate_hours BETWEEN 0 AND 720);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['crm_ticket','crm_ticket_note'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- For the server's timer, which has no signed-in company: only the ids of companies with a complaint past its time.
CREATE OR REPLACE FUNCTION crm_tickets_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM crm_ticket WHERE status IN ('New','In progress') AND escalated_at IS NULL AND due_at <= now()
$$;
