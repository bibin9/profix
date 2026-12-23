-- Workflow Studio 2C: approvals asked at the same time. Which approvals run side by side lives in the rule itself (levels[].with).
-- What each side of the level a request waits at has reached: { "<level_no>": { done, escalated, reassigned, since } }.
-- Empty for a level with one approval, which keeps using current_level, level_started_at, escalated and reassigned_to as before.
ALTER TABLE approval_request ADD COLUMN IF NOT EXISTS sides jsonb NOT NULL DEFAULT '{}'::jsonb;
