-- 29 Dec, client: an item has one income account; its credit notes come off that same account. The separate "Sales return"
-- account is no longer on the item, so one chosen before is taken off it. What was already posted stays where it is, and the
-- change is kept in item_ledger_change.
INSERT INTO item_ledger_change (company_id, sku, kind, from_account, to_account)
  SELECT company_id, sku, 'sales_return', ledgers->>'sales_return', NULL FROM item WHERE ledgers ? 'sales_return';
UPDATE item SET ledgers = ledgers - 'sales_return' WHERE ledgers ? 'sales_return';
