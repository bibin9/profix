-- 2 Jan 2027 (owner: "can we do the tally connector"): a live link from Tally. A small program on the PC where Tally is open reads
-- Tally and sends what it reads here: new customers, suppliers, ledgers and items, and sales invoices as read-only history.
-- Tally is only read. Nothing is saved before an administrator has seen what the first read holds and started the link.
-- Additive only: four new tables and two functions. To undo: server/db/undo/344_tally_link_undo.sql.
CREATE TABLE tally_link (
  company_id     text PRIMARY KEY REFERENCES company(id),
  id             text NOT NULL,
  -- the one-time code inside the downloaded connector (its SHA-256), used up by the first PC that runs it
  code_hash      text,
  code_expires_at timestamptz,
  -- what the connector signs in with afterwards (its SHA-256)
  token_hash     text UNIQUE,
  pc             text NOT NULL DEFAULT '',
  last_seen_at   timestamptz,
  tally_open     boolean NOT NULL DEFAULT false,
  -- the companies open in Tally at the last contact: [{"name","masters","vouchers"}], the two counters move when something changes there
  companies      jsonb NOT NULL DEFAULT '[]',
  tally_company  text NOT NULL DEFAULT '',
  bring_sales    boolean NOT NULL DEFAULT true,
  sales_from     date,
  every_minutes  integer NOT NULL DEFAULT 15 CHECK (every_minutes BETWEEN 5 AND 1440),
  -- what the first read would add, shown before the link is started
  preview        jsonb,
  started_at     timestamptz,
  started_by     text,
  -- what the first read brings in: masters with the balances of the day before start_date, or masters only
  bring          text NOT NULL DEFAULT 'masters' CHECK (bring IN ('all','masters')),
  start_date     date,
  -- what Tally is still to be asked for those balances: [{"part","item"}]
  opening_asks   jsonb NOT NULL DEFAULT '[]',
  paused         boolean NOT NULL DEFAULT false,
  asked_at       timestamptz,
  -- after a read that failed, the next try waits until then (Sync now clears it)
  hold_until     timestamptz,
  masters_at     timestamptz,
  masters_mark   text,
  masters_sha    text,
  sales_at       timestamptz,
  sales_mark     text,
  -- how far the first read of past sales has come, so a PC switched off half way goes on from there
  sales_done_to  date,
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, created_by) REFERENCES app_user(company_id, id)
);
-- every read that added something or failed, for the screen
CREATE TABLE tally_link_log (
  company_id text NOT NULL REFERENCES company(id),
  id         bigserial,
  at         timestamptz NOT NULL DEFAULT now(),
  kind       text NOT NULL CHECK (kind IN ('masters','sales','opening')),
  ok         boolean NOT NULL,
  summary    jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (company_id, id)
);
-- Tally's own id of each record and the name it had, so one renamed in Tally is not added a second time
CREATE TABLE tally_link_record (
  company_id text NOT NULL REFERENCES company(id),
  tally_company text NOT NULL,
  guid       text NOT NULL,
  name       text NOT NULL,
  PRIMARY KEY (company_id, tally_company, guid)
);
-- Tally's answers for the opening balances, kept until the link is started
CREATE TABLE tally_link_opening (
  company_id text NOT NULL REFERENCES company(id),
  part       text NOT NULL,
  body       text NOT NULL,
  PRIMARY KEY (company_id, part)
);
CREATE INDEX sales_history_source ON sales_history (company_id, source, doc_date);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['tally_link','tally_link_log','tally_link_record','tally_link_opening'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY company_scope ON %I USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id())', t);
  END LOOP;
END $$;

-- The connector calls before the company is known. Pairing uses the code up; afterwards the key names the company.
-- Both return nothing for an unknown, used or expired code or key, or a closed company.
CREATE FUNCTION tally_link_pair(p_code_hash text, p_token_hash text, p_pc text) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE tally_link l SET code_hash = NULL, code_expires_at = NULL, token_hash = p_token_hash, pc = p_pc, last_seen_at = now()
    FROM company c
   WHERE l.code_hash = p_code_hash AND l.code_expires_at > now() AND c.id = l.company_id AND c.active
  RETURNING l.company_id
$$;
CREATE FUNCTION tally_link_company(p_token_hash text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.company_id FROM tally_link l JOIN company c ON c.id = l.company_id AND c.active WHERE l.token_hash = p_token_hash
$$;
REVOKE ALL ON FUNCTION tally_link_pair(text, text, text), tally_link_company(text) FROM PUBLIC;
