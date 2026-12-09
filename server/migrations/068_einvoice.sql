-- E-invoicing on the server (Finance > E-Invoicing, full test 9 Dec; the owner chose "ready to send, no fake sending"):
-- the ASP the company appointed, the seller details every PINT AE e-invoice needs, the go-live date, and whether each
-- customer is on Peppol. Nothing is sent from here until a real ASP account and API key are connected.
CREATE TABLE einv_settings (
  company_id   text PRIMARY KEY REFERENCES company(id),
  asp          text NOT NULL CHECK (asp IN ('wafeq', 'flick', 'complyance', 'cleartax')),
  appointed    boolean NOT NULL DEFAULT false,
  licence_no   text NOT NULL DEFAULT '',
  licence_type text NOT NULL DEFAULT 'TL' CHECK (licence_type IN ('TL', 'EID', 'PAS', 'CD')),
  legal_name   text NOT NULL DEFAULT '',
  address      text NOT NULL DEFAULT '',
  city         text NOT NULL DEFAULT '',
  emirate      text NOT NULL DEFAULT '' CHECK (emirate IN ('', 'DXB', 'AUH', 'SHJ', 'AJM', 'UAQ', 'RAK', 'FUJ')),
  go_live      date,
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE einv_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON einv_settings USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
ALTER TABLE party ADD COLUMN IF NOT EXISTS peppol text CHECK (peppol IS NULL OR peppol IN ('yes', 'no'));
