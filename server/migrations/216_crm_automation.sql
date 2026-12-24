-- CRM stage 2a: what PROfix does by itself in the CRM is set in Workflow Studio, as its own flow, and new leads can be given out
-- by more than their city. Nothing is switched on: a company starts with no automatic action and no assignment rule.
--
-- To undo: delete the setup of the flow "crm" (process_template and what belongs to it) and put the check back as it was.
ALTER TABLE process_template DROP CONSTRAINT process_template_flow_check;
ALTER TABLE process_template ADD CONSTRAINT process_template_flow_check CHECK (flow IN ('sales','purchase','transfer','books','masters','crm'));

-- Assignment rules, tried in order before the company's usual way; and whose turn it is in each of them
ALTER TABLE lead_routing ADD COLUMN IF NOT EXISTS rules jsonb NOT NULL DEFAULT '[]', ADD COLUMN IF NOT EXISTS rule_next jsonb NOT NULL DEFAULT '{}';
