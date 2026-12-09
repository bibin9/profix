-- E-invoicing on the server (Finance > E-Invoicing, full test 9 Dec; the owner chose "ready to send, no fake sending"):
-- the ASP the company appointed, the seller details every PINT AE e-invoice needs, the go-live date, and whether each
-- customer is on Peppol. Nothing is sent from here until a real ASP account and API key are connected.
CREATE TABLE einv_settings (
  company_id   text PRIMARY KEY REFERENCES company(id),
  asp          text NOT NULL CHECK (asp IN ('wafeq', 'flick', 'complyance', 'cleartax', 'tally')),
  appointed    boolean NOT NULL DEFAULT false,
  licence_no   text NOT NULL DEFAULT '',
  licence_type text NOT NULL DEFAULT 'TL' CHECK (licence_type IN ('TL', 'EID', 'PAS', 'CD')),
  legal_name   text NOT NULL DEFAULT '',
  address      text NOT NULL DEFAULT '',
  city         text NOT NULL DEFAULT '',
  emirate      text NOT NULL DEFAULT '' CHECK (emirate IN ('', 'DXB', 'AUH', 'SHJ', 'AJM', 'UAQ', 'RAK', 'FUJ')),
  go_live      date,
  -- when the company sends through TallyPrime's own e-invoicing: the Tally company and ledgers the vouchers post to
  tally_company      text NOT NULL DEFAULT '',
  tally_sales_ledger text NOT NULL DEFAULT 'Sales',
  tally_vat_ledger   text NOT NULL DEFAULT 'Output VAT @ 5%',
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE einv_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON einv_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
ALTER TABLE party ADD COLUMN IF NOT EXISTS peppol text CHECK (peppol IS NULL OR peppol IN ('yes', 'no'));

-- The Tally voucher feed (9 Dec, "an API for Tally to consume"): one key per company, kept only as its SHA-256. Tally, or a
-- small TDL or script beside it, calls the feed with the key and gets ready invoices and credit notes as TallyPrime import
-- XML; Tally then sends them through its own e-invoicing service. A new key replaces the old one; a revoked key stays with
-- who revoked it.
CREATE TABLE tally_feed_key (
  company_id   text NOT NULL REFERENCES company(id),
  id           text NOT NULL,
  token_hash   text NOT NULL UNIQUE,
  hint         text NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  revoked_by   text,
  PRIMARY KEY (company_id, id)
);
CREATE UNIQUE INDEX tally_feed_key_live ON tally_feed_key (company_id) WHERE revoked_at IS NULL;
ALTER TABLE tally_feed_key ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON tally_feed_key USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- The feed is called with the key, before the company is known: this finds the company of a live key (its SHA-256) and
-- notes when it was used. It returns nothing for an unknown or revoked key, or a company that is closed.
CREATE OR REPLACE FUNCTION tally_feed_company(p_token_hash text) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE tally_feed_key k SET last_used_at = now()
    FROM company c
   WHERE k.token_hash = p_token_hash AND k.revoked_at IS NULL AND c.id = k.company_id AND c.active
  RETURNING k.company_id
$$;
