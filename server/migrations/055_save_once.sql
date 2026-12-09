-- A save sent twice (a double click, a weak connection, a retry after a timeout) is posted once (financial review 9 Dec).
-- The screens send an Idempotency-Key with every change. The first request with a key records it here before it runs;
-- a repeat with the same body gets the first answer back, and a repeat with a different body is refused.
CREATE TABLE save_once (
  company_id   text NOT NULL REFERENCES company(id),
  user_id      text NOT NULL,
  key          text NOT NULL CHECK (length(key) BETWEEN 8 AND 100),
  request_hash text NOT NULL,
  status       integer,               -- null while the first request is still running
  response     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id, key)
);
CREATE INDEX save_once_age ON save_once (created_at);
ALTER TABLE save_once ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_scope ON save_once USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
