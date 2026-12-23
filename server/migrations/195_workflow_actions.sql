-- Workflow Studio 3D (23 Dec): tasks, and next documents prepared as drafts, that PROfix makes by itself when a document waits at
-- a step. What to do is part of the setup (process_version.definition, "automations"). Only adds: a company that sets none writes
-- none of this.
--   workflow_action: what is switched on now, and from when it counts
--   workflow_task: each task made, once for each document, and what became of it (also one that could not be made, and why)
-- To undo: take "automations" out of the setups, then drop the two tables and the function.

CREATE TABLE workflow_action (
  company_id  text NOT NULL REFERENCES company(id),
  template_id text NOT NULL,
  action_id   text NOT NULL,
  trigger_id  text NOT NULL,
  days        integer NOT NULL DEFAULT 0,
  since       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, template_id, action_id)
);
ALTER TABLE workflow_action ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON workflow_action USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

CREATE TABLE workflow_task (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  template_id text NOT NULL,
  action_id   text NOT NULL,
  -- what was asked, as it was when the task was made
  action      jsonb NOT NULL,
  flow        text NOT NULL,
  trigger_id  text NOT NULL,
  title       text NOT NULL,
  doc_kind    text NOT NULL,
  doc_id      text NOT NULL,
  doc_no      text NOT NULL,
  party_name  text NOT NULL DEFAULT '',
  branch_id   text NOT NULL,
  user_ids    text[] NOT NULL DEFAULT '{}',
  role_ids    text[] NOT NULL DEFAULT '{}',
  who         text NOT NULL DEFAULT '',
  due_on      date,
  -- the draft PROfix prepared, or why it could not
  draft_id    text,
  draft_note  text NOT NULL DEFAULT '',
  -- open; done: someone said so; moved: the document went on by itself; failed: it could not be made
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','moved','failed')),
  problem     text NOT NULL DEFAULT '',
  note        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  closed_at   timestamptz,
  closed_by   text,
  PRIMARY KEY (company_id, id)
);
-- each of them once for a document
CREATE UNIQUE INDEX workflow_task_once ON workflow_task (company_id, action_id, doc_id);
CREATE INDEX workflow_task_open ON workflow_task (company_id, created_at) WHERE status = 'open';
ALTER TABLE workflow_task ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON workflow_task USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The companies with something switched on, or a task open, for the server's timer (it works on one company at a time after this).
CREATE OR REPLACE FUNCTION workflow_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM workflow_action UNION SELECT company_id FROM workflow_task WHERE status = 'open'
$$;
