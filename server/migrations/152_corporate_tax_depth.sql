-- Report step 8 (21 Dec): corporate tax depth. Additive only: two new tables and new columns on ct_settings, every one
-- with a default that leaves today's figures as they were (January year start, no first period, not a free zone person,
-- not in a multinational group, new adjustment lines 0, nothing marked final).
--
-- ct_profile: one row per company. The tax period is worked out from it (routes/ctax.ts, ctaxcalc.ts). With no row the
-- company is treated as January to December, as before.
CREATE TABLE IF NOT EXISTS ct_profile (
  company_id     text PRIMARY KEY REFERENCES company(id),
  fy_start_month integer NOT NULL DEFAULT 1 CHECK (fy_start_month BETWEEN 1 AND 12),
  -- a first financial year of 6 to 18 months (FTA clarification CTP003); both or neither
  first_from     date,
  first_to       date,
  ct_trn         text NOT NULL DEFAULT '' CHECK (ct_trn = '' OR ct_trn ~ '^1[0-9]{14}$'),
  mne_member     boolean NOT NULL DEFAULT false,
  qfzp           boolean NOT NULL DEFAULT false,
  updated_by     text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((first_from IS NULL) = (first_to IS NULL)),
  CHECK (first_to IS NULL OR first_to > first_from)
);
ALTER TABLE ct_profile ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON ct_profile;
CREATE POLICY company_scope ON ct_profile USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- Revenue of earlier tax periods before the company used PROfix, typed by Finance, for the Small Business Relief test
-- (revenue of AED 3m or less in every earlier tax period).
CREATE TABLE IF NOT EXISTS ct_prior_revenue (
  company_id text NOT NULL REFERENCES company(id),
  period_end date NOT NULL,
  revenue    numeric(18,2) NOT NULL CHECK (revenue >= 0),
  note       text NOT NULL DEFAULT '',
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, period_end)
);
ALTER TABLE ct_prior_revenue ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS company_scope ON ct_prior_revenue;
CREATE POLICY company_scope ON ct_prior_revenue USING (company_id = app_company_id()) WITH CHECK (company_id = app_company_id());

-- ct_settings: the existing columns keep their meaning. The key (year) is the calendar year for a January year start, as
-- before; for any other start it is the year the period ends in.
ALTER TABLE ct_settings
  ADD COLUMN IF NOT EXISTS donations            numeric(18,2) NOT NULL DEFAULT 0 CHECK (donations >= 0),
  ADD COLUMN IF NOT EXISTS non_business         numeric(18,2) NOT NULL DEFAULT 0 CHECK (non_business >= 0),
  ADD COLUMN IF NOT EXISTS other_nd             numeric(18,2) NOT NULL DEFAULT 0 CHECK (other_nd >= 0),
  ADD COLUMN IF NOT EXISTS other_nd_desc        text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS exempt_uae_div       numeric(18,2) NOT NULL DEFAULT 0 CHECK (exempt_uae_div >= 0),
  ADD COLUMN IF NOT EXISTS exempt_participation numeric(18,2) NOT NULL DEFAULT 0 CHECK (exempt_participation >= 0),
  ADD COLUMN IF NOT EXISTS exempt_other         numeric(18,2) NOT NULL DEFAULT 0 CHECK (exempt_other >= 0),
  -- one optional note per adjustment line, keyed by the line ({"fines": "RTA parking fines"})
  ADD COLUMN IF NOT EXISTS notes                jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- checks for the accountant, typed when known (null: not given); shown against the thresholds, never worked out
  ADD COLUMN IF NOT EXISTS net_interest         numeric(18,2) CHECK (net_interest >= 0),
  ADD COLUMN IF NOT EXISTS rp_total             numeric(18,2) CHECK (rp_total >= 0),
  ADD COLUMN IF NOT EXISTS rp_max_category      numeric(18,2) CHECK (rp_max_category >= 0),
  ADD COLUMN IF NOT EXISTS cp_max               numeric(18,2) CHECK (cp_max >= 0),
  -- marked final (filed) by Finance: the period's adjustments are then read only and no provision is booked for it;
  -- only the Owner reopens it. The figures at that moment are kept, to show if later postings changed them.
  ADD COLUMN IF NOT EXISTS filed_on             date,
  ADD COLUMN IF NOT EXISTS filed_by             text,
  ADD COLUMN IF NOT EXISTS filed_at             timestamptz,
  ADD COLUMN IF NOT EXISTS filed_snapshot       jsonb;

-- The profile and the typed revenue history are setup: a factory reset keeps them, with every table kept before
-- (the newest list was in 146_company_mail.sql).
CREATE OR REPLACE FUNCTION factory_reset_kept() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['company','schema_migration','company_backup','audit_log','session',
               'branch','warehouse','role','app_user','user_branch',
               'account','account_group','bank_account','tax_code','uom','uom_compound','list_def','list_value',
               'ct_settings','einv_settings','tally_feed_key','lead_routing','pos_terminal','currency_detail',
               'alert_settings','ai_settings','ai_usage','mail_settings',
               'ct_profile','ct_prior_revenue']::text[]
$$;
