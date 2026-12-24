-- CRM stage 2e: what may come of a call, meeting or visit, and the follow-up each books by itself (CRM BRD, CRM-04.05).
-- NULL: the usual list (server/src/crmAccess.ts). Additive only.
ALTER TABLE crm_setting ADD COLUMN IF NOT EXISTS outcomes jsonb CHECK (outcomes IS NULL OR jsonb_typeof(outcomes) = 'array');
