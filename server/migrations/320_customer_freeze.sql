-- 26 Dec (client): a customer who has not paid for a set number of days is frozen: no new sale until an administrator or
-- Finance unlocks them. Whether they are frozen is worked out from their unpaid invoices each time it is asked, so it
-- starts and ends by itself; only the setting, a freeze made by hand and the unlocks are stored. Additive: off (0) until
-- a company sets its days, so nothing changes for a company that does not.

-- days past the due date after which a customer is frozen; 0 = never
ALTER TABLE company ADD COLUMN IF NOT EXISTS freeze_after_days integer NOT NULL DEFAULT 0 CHECK (freeze_after_days BETWEEN 0 AND 3650);

-- the customer's own number of days (blank = the company's, 0 = never freeze this one)
ALTER TABLE party ADD COLUMN IF NOT EXISTS freeze_days integer CHECK (freeze_days BETWEEN 0 AND 3650);
-- frozen by hand, until someone unlocks them
ALTER TABLE party ADD COLUMN IF NOT EXISTS frozen_at timestamptz;
ALTER TABLE party ADD COLUMN IF NOT EXISTS frozen_by text;
ALTER TABLE party ADD COLUMN IF NOT EXISTS frozen_reason text;
-- unlocked: sales go through up to and including this day, whatever is still unpaid
ALTER TABLE party ADD COLUMN IF NOT EXISTS unlocked_until date;
ALTER TABLE party ADD COLUMN IF NOT EXISTS unlocked_by text;
ALTER TABLE party ADD COLUMN IF NOT EXISTS unlocked_reason text;

-- a salesman asks for a frozen customer to be unlocked
CREATE TABLE IF NOT EXISTS customer_unlock_request (
  company_id  text NOT NULL REFERENCES company(id),
  id          text NOT NULL,
  customer_id text NOT NULL,
  reason      text NOT NULL,
  asked_by    text NOT NULL,
  asked_at    timestamptz NOT NULL DEFAULT now(),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
  decided_by  text,
  decided_at  timestamptz,
  note        text,
  PRIMARY KEY (company_id, id)
);
-- one open request per customer
CREATE UNIQUE INDEX IF NOT EXISTS customer_unlock_request_open ON customer_unlock_request (company_id, customer_id) WHERE status = 'pending';
ALTER TABLE customer_unlock_request ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON customer_unlock_request;
CREATE POLICY company_scope ON customer_unlock_request USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());
