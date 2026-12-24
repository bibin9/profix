-- WhatsApp PR 1 of 5 (22 Dec, approved by the owner: "Start WhatsApp PR 1"): the connection, message templates with the
-- Owner's approval, each customer's opt-in and opt-out, and the WhatsApp log. Additive only: five new tables, and nothing
-- changes until an Owner sets up a connection and switches sending on (it is off by default). Only the test connection
-- exists so far: it never leaves PROfix, and every message it takes is marked as a test. A real provider (PR 5) plugs in
-- behind the same tables. Sending invoices and the automatic reminders (PR 2 and 3) go through the same one gate.

-- one connection per company: the provider, the business's WhatsApp number and Meta's ids, the access token (sealed,
-- AES-256-GCM, as the AI Ask key and the e-invoicing key, never sent back to a browser), whether sending is on, and the
-- most messages a day
CREATE TABLE IF NOT EXISTS wa_connection (
  company_id      text PRIMARY KEY REFERENCES company(id),
  provider        text NOT NULL DEFAULT 'test' CHECK (provider IN ('test')),
  sending         boolean NOT NULL DEFAULT false,
  number          text NOT NULL DEFAULT '',
  profile_name    text NOT NULL DEFAULT '',
  phone_number_id text NOT NULL DEFAULT '',
  waba_id         text NOT NULL DEFAULT '',
  daily_limit     integer NOT NULL DEFAULT 250 CHECK (daily_limit BETWEEN 1 AND 100000),
  token_enc       text,
  token_hint      text,
  token_set_at    timestamptz,
  token_set_by    text,
  tested_at       timestamptz,
  test_ok         boolean,
  test_note       text,
  updated_by      text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE wa_connection ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON wa_connection;
CREATE POLICY company_scope ON wa_connection USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- message templates, in English and Arabic. One may be used only once the Owner has approved it in PROfix and Meta has
-- approved it too; any change sends it back to draft, with both approvals cleared.
CREATE TABLE IF NOT EXISTS wa_template (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  name          text NOT NULL,
  language      text NOT NULL CHECK (language IN ('en','ar')),
  kind          text NOT NULL CHECK (kind IN ('invoice','quotation','receipt','statement','reminder_before','reminder_due','reminder_overdue')),
  category      text NOT NULL DEFAULT 'UTILITY' CHECK (category IN ('UTILITY')),
  body          text NOT NULL,
  -- what fills each placeholder, in order: vars[1] fills {{1}}
  vars          text[] NOT NULL DEFAULT '{}',
  -- the Owner's approval in PROfix
  approved_by   text,
  approved_at   timestamptz,
  -- Meta's review: not submitted, waiting, approved or rejected, with Meta's reference and reason
  meta_status   text NOT NULL DEFAULT 'not_submitted' CHECK (meta_status IN ('not_submitted','pending','approved','rejected')),
  meta_ref      text,
  meta_reason   text,
  meta_test     boolean NOT NULL DEFAULT false,
  submitted_by  text,
  submitted_at  timestamptz,
  checked_at    timestamptz,
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    text,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, name, language)
);
ALTER TABLE wa_template ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON wa_template;
CREATE POLICY company_scope ON wa_template USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- where each customer stands now: opted in (with the number they agreed on) or opted out. Nothing goes to a customer
-- without an opt-in; an opt-out can always be recorded.
CREATE TABLE IF NOT EXISTS wa_contact (
  company_id  text NOT NULL REFERENCES company(id),
  customer_id text NOT NULL,
  state       text NOT NULL CHECK (state IN ('in','out')),
  number      text NOT NULL DEFAULT '',
  how         text NOT NULL,
  note        text NOT NULL DEFAULT '',
  -- null when the customer did it themselves (a STOP reply)
  by_user     text,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, customer_id)
);
ALTER TABLE wa_contact ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON wa_contact;
CREATE POLICY company_scope ON wa_contact USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- every opt-in and opt-out, as it happened: added to, never changed
CREATE TABLE IF NOT EXISTS wa_contact_event (
  company_id  text NOT NULL REFERENCES company(id),
  id          bigserial,
  customer_id text NOT NULL,
  action      text NOT NULL CHECK (action IN ('opt-in','opt-out')),
  number      text NOT NULL DEFAULT '',
  how         text NOT NULL,
  note        text NOT NULL DEFAULT '',
  by_user     text,
  at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS wa_contact_event_customer ON wa_contact_event (company_id, customer_id, id);
ALTER TABLE wa_contact_event ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON wa_contact_event;
CREATE POLICY company_scope ON wa_contact_event USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
DROP TRIGGER IF EXISTS wa_contact_event_append_only ON wa_contact_event;
CREATE TRIGGER wa_contact_event_append_only BEFORE UPDATE OR DELETE ON wa_contact_event FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- the WhatsApp log: every message, what it was, to whom, which template, who sent it, where it stands, and the provider's
-- reference or error. A message is Queued while it is being handed over, then Sent, Delivered and Read on the provider's
-- word, or Failed with the reason.
CREATE TABLE IF NOT EXISTS wa_message (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  at           timestamptz NOT NULL DEFAULT now(),
  kind         text NOT NULL CHECK (kind IN ('test','invoice','quotation','receipt','statement','reminder')),
  customer_id  text NOT NULL,
  to_number    text NOT NULL,
  template_id  text,
  template_name text NOT NULL,
  language     text NOT NULL,
  body         text NOT NULL,
  doc_type     text,
  doc_id       text,
  doc_no       text,
  user_id      text,
  provider     text NOT NULL,
  test         boolean NOT NULL DEFAULT false,
  status       text NOT NULL CHECK (status IN ('queued','sent','delivered','read','failed')),
  provider_ref text,
  error        text,
  sent_at      timestamptz,
  delivered_at timestamptz,
  read_at      timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS wa_message_at ON wa_message (company_id, at DESC);
CREATE INDEX IF NOT EXISTS wa_message_customer ON wa_message (company_id, customer_id, at DESC);
ALTER TABLE wa_message ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON wa_message;
CREATE POLICY company_scope ON wa_message USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The connection and the templates are setup: they stay through a factory reset, with everything kept before. The
-- opt-ins and the messages are customer data and go with the customers.
-- added to the list that is there when this runs, not written out in full, so the open PRs that each add a table to it
-- keep each other's names whatever order they merge in (the same block as 159_einvoice_connection.sql)
DO $mig$
DECLARE kept text[] := factory_reset_kept();
BEGIN
  kept := kept || ARRAY(SELECT x FROM unnest(ARRAY['wa_connection','wa_template']::text[]) x WHERE NOT x = ANY(kept));
  EXECUTE format('CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text[]', kept));
END
$mig$;
