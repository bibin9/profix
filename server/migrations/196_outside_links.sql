-- Workflow Studio 3F (23 Dec): links to outside systems. An automatic action can also tell another system (a delivery company, a
-- website, an automation service) that a document reached a step. Only adds: a company that sets no link sends nothing.
--   outside_link: the systems this company tells. The address and the signing key are kept encrypted, as both can open the other side
--   workflow_task: a message is one of the things PROfix did, so it is kept in the same list, once for each document
-- To undo: take the actions that send out of the setups, delete their workflow_task rows, put the old check and function of 195
-- back, then drop the new columns and the table.

CREATE TABLE outside_link (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  name        text NOT NULL,
  -- what is shown of the address: the server's name only
  host        text NOT NULL,
  url_enc     text NOT NULL,
  key_enc     text NOT NULL,
  -- also send the name of the customer, supplier or employee and the total
  details     boolean NOT NULL DEFAULT false,
  active      boolean NOT NULL DEFAULT true,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX outside_link_name ON outside_link (company_id, lower(name));
ALTER TABLE outside_link ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON outside_link USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

ALTER TABLE workflow_task
  ADD COLUMN link_id     text,
  ADD COLUMN message     jsonb,
  ADD COLUMN attempts    integer NOT NULL DEFAULT 0,
  ADD COLUMN next_try_at timestamptz;
-- sending: a message on its way (or to be tried again); sent: the other system took it
ALTER TABLE workflow_task DROP CONSTRAINT workflow_task_status_check;
ALTER TABLE workflow_task ADD CONSTRAINT workflow_task_status_check CHECK (status IN ('open','done','moved','failed','sending','sent'));
CREATE INDEX workflow_task_sending ON workflow_task (company_id, next_try_at) WHERE status = 'sending';

-- The companies with a message to send now, for the server's timer.
CREATE OR REPLACE FUNCTION link_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM workflow_task WHERE status = 'sending' AND next_try_at <= now()
$$;
