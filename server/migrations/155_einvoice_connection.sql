-- Report step 3B (21 Dec, e-invoicing design PR 2): the connection to the ASP, a status for every document sent, and
-- every attempt. Additive only: three new tables, and nothing changes until Finance sets up a connection and switches
-- sending on (it is off by default). Only the test connection exists so far: it never leaves PROfix, and every status it
-- gives is marked as a test. A real ASP plugs in behind the same tables once it is chosen and its sandbox key arrives.

-- one connection per company: which ASP connection, its key (sealed, AES-256-GCM, as the AI Ask key and the mail
-- password, never sent back to a browser), whether sending is on, and how documents go out
CREATE TABLE IF NOT EXISTS einv_connection (
  company_id  text PRIMARY KEY REFERENCES company(id),
  provider    text NOT NULL DEFAULT 'test' CHECK (provider IN ('test')),
  sending     boolean NOT NULL DEFAULT false,
  -- 'manual': only when someone presses Send. Automatic sending on posting comes later, once a company trusts it.
  mode        text NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual')),
  key_enc     text,
  key_hint    text,
  key_set_at  timestamptz,
  key_set_by  text,
  tested_at   timestamptz,
  test_ok     boolean,
  test_note   text,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE einv_connection ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON einv_connection;
CREATE POLICY company_scope ON einv_connection USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- one row per invoice or credit note that has been sent: its fixed e-invoice ID (the same UUID the XML download carries,
-- so a retry can never make a second document), where it stands, the ASP's reference and reason
CREATE TABLE IF NOT EXISTS einv_doc (
  company_id  text NOT NULL REFERENCES company(id),
  kind        text NOT NULL CHECK (kind IN ('invoice','credit-note')),
  doc_id      text NOT NULL,
  doc_no      text NOT NULL,
  einv_uuid   uuid NOT NULL,
  provider    text NOT NULL,
  test        boolean NOT NULL DEFAULT false,
  status      text NOT NULL CHECK (status IN ('queued','sent','accepted','rejected')),
  asp_ref     text,
  reason      text,
  -- the hash of the XML last sent: after a rejection, Send again shows only once the document has changed
  xml_hash    text NOT NULL,
  -- the XML last sent, exactly as it went out
  xml         text NOT NULL,
  attempts    integer NOT NULL DEFAULT 0,
  sent_at     timestamptz,
  decided_at  timestamptz,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, kind, doc_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS einv_doc_uuid ON einv_doc (company_id, einv_uuid);
ALTER TABLE einv_doc ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON einv_doc;
CREATE POLICY company_scope ON einv_doc USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- every send, status check and answer, with who did it
CREATE TABLE IF NOT EXISTS einv_attempt (
  company_id  text NOT NULL REFERENCES company(id),
  id          bigserial,
  kind        text NOT NULL,
  doc_id      text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now(),
  user_id     text,
  action      text NOT NULL CHECK (action IN ('send','status')),
  result      text NOT NULL CHECK (result IN ('queued','sent','accepted','rejected','failed')),
  asp_ref     text,
  message     text,
  PRIMARY KEY (company_id, id)
);
CREATE INDEX IF NOT EXISTS einv_attempt_doc ON einv_attempt (company_id, kind, doc_id);
ALTER TABLE einv_attempt ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON einv_attempt;
CREATE POLICY company_scope ON einv_attempt USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The connection is setup: it stays through a factory reset, with everything kept before. The send record goes with the
-- documents it names.
-- 22 Dec: added to the list that is there when this runs, not written out in full, so the open PRs that each add a
-- table to it (cash VAT 153, e-invoicing 155, corporate tax 156) keep each other's names whatever order they merge in
DO $mig$
DECLARE kept text[] := factory_reset_kept();
BEGIN
  kept := kept || ARRAY(SELECT x FROM unnest(ARRAY['einv_connection']::text[]) x WHERE NOT x = ANY(kept));
  EXECUTE format('CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text[]', kept));
END
$mig$;
