-- 26 Dec 2026 (client): the item dropdown shows what each purchase still in stock cost. Every role sees it until the owner
-- hides it for a role (Settings > Users & Roles), for example Sales. Existing roles start with it shown.
ALTER TABLE role ADD COLUMN IF NOT EXISTS show_item_cost boolean NOT NULL DEFAULT true;
