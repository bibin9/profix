-- Codex audit (9 Dec), open item: the branch picker remembered the last branch per browser, so the next person
-- signing in on the same browser started in the previous person's branch. Each user's last branch is now kept with
-- their account and restored when they sign in, on any browser.
--
-- Additive only: one nullable column. NULL means the user has not picked a branch yet; they start on their default.
-- 'all' means All branches (only kept for a user who may see every branch).
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS last_branch text;
