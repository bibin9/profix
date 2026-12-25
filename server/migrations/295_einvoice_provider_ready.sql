-- 25 Dec: the e-invoicing connection made ready for any provider (ASP), before one is chosen. Additive to 292.
-- 1. Besides the test connection, a provider's own web API can be set up: its address, how it signs in, and where its answers
--    keep the reference, the status and the reason. 'sandbox' is the provider's test system (every status stays marked as a
--    test); 'live' sends real tax documents.
-- 2. A send that got no answer is tried again by the server, and a document that was taken is asked about, until it is decided.
-- 3. Suppliers' e-invoices are fetched from the provider and kept, to make bills from.

ALTER TABLE einv_connection DROP CONSTRAINT IF EXISTS einv_connection_provider_check;
ALTER TABLE einv_connection ADD CONSTRAINT einv_connection_provider_check CHECK (provider IN ('test','http'));
ALTER TABLE einv_connection
  ADD COLUMN IF NOT EXISTS name         text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS environment  text NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox','live')),
  -- how to reach the provider: never a key or a password, those are in key_enc
  ADD COLUMN IF NOT EXISTS config       jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS receiving    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS received_at  timestamptz,
  ADD COLUMN IF NOT EXISTS receive_note text,
  ADD COLUMN IF NOT EXISTS next_receive_at timestamptz;

ALTER TABLE einv_doc
  -- sends that got no answer since the last one that did
  ADD COLUMN IF NOT EXISTS fails       integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checks      integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error  text,
  -- when the server looks at it next by itself; empty once decided, or once it has given up
  ADD COLUMN IF NOT EXISTS next_try_at timestamptz,
  -- being handed over right now: until then nobody else, and not the timer, hands it over as well
  ADD COLUMN IF NOT EXISTS busy_until  timestamptz;
CREATE INDEX IF NOT EXISTS einv_doc_due ON einv_doc (company_id, next_try_at) WHERE status IN ('queued','sent') AND next_try_at IS NOT NULL;

-- every e-invoice received from a supplier, with the XML exactly as it came (it is the tax record)
CREATE TABLE IF NOT EXISTS einv_inbox (
  company_id    text NOT NULL REFERENCES company(id),
  id            text NOT NULL,
  provider      text NOT NULL,
  test          boolean NOT NULL DEFAULT false,
  -- the provider's own id of it: the same one fetched twice is kept once
  remote_id     text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('invoice','credit-note','unreadable')),
  doc_no        text NOT NULL DEFAULT '',
  doc_date      date,
  due_date      date,
  supplier_name text NOT NULL DEFAULT '',
  supplier_trn  text NOT NULL DEFAULT '',
  order_ref     text NOT NULL DEFAULT '',
  -- on a credit note: the invoice it credits
  billing_ref   text NOT NULL DEFAULT '',
  currency      text NOT NULL DEFAULT 'AED',
  net           numeric(18,2),
  vat           numeric(18,2),
  total         numeric(18,2),
  problem       text NOT NULL DEFAULT '',
  xml           text NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  -- dealt with by hand: a credit note entered in the books, or an e-invoice set aside with the reason
  handled       text CHECK (handled IN ('done','aside')),
  handled_note  text NOT NULL DEFAULT '',
  handled_by    text,
  handled_at    timestamptz,
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, provider, test, remote_id)
);
CREATE INDEX IF NOT EXISTS einv_inbox_at ON einv_inbox (company_id, received_at DESC);
ALTER TABLE einv_inbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON einv_inbox;
CREATE POLICY company_scope ON einv_inbox USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- the companies with something to send again, to ask about or to fetch now, for the server's timer
CREATE OR REPLACE FUNCTION einv_companies_due() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT company_id FROM einv_doc WHERE status IN ('queued','sent') AND next_try_at <= now()
  UNION SELECT company_id FROM einv_connection WHERE receiving AND provider <> 'test' AND next_receive_at <= now()
$$;
