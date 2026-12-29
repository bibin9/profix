// Imports nothing: these are read while other modules load, some of which import each other in a circle.
/*
 * An item's own ledger accounts (26 Dec, client). For each kind of entry an item posts, the item may name the account it goes
 * to; a kind left empty posts to the company's usual account, exactly as every item did before. Customers, suppliers, VAT,
 * advances and the inter-branch account belong to the company, not to an item, so they are not here.
 */
export const LEDGER_KINDS = ['sales', 'cogs', 'inventory', 'transit', 'grni', 'stock_adjust', 'price_diff'] as const
export type LedgerKind = typeof LEDGER_KINDS[number]
export type ItemLedgers = Partial<Record<LedgerKind, string>>
interface Rule { label: string; /** the usual account's purpose */ purpose: string; types: string[]; /** only for goods kept in stock */ stock: boolean }
export const LEDGER_RULES: Record<LedgerKind, Rule> = {
  // 29 Dec, client: Income and Expense, each any ledger of that kind; a credit note goes back to the item's income account
  sales: { label: 'Income', purpose: 'sales', types: ['Income'], stock: false },
  cogs: { label: 'Expense', purpose: 'cogs', types: ['Expense'], stock: false },
  inventory: { label: 'Stock (inventory)', purpose: 'inventory', types: ['Asset'], stock: true },
  transit: { label: 'Stock transfer (goods in transit)', purpose: 'transit', types: ['Asset'], stock: true },
  grni: { label: 'Received, not billed yet', purpose: 'grni', types: ['Liability'], stock: false },
  stock_adjust: { label: 'Stock adjustment', purpose: 'stock_adjust', types: ['Expense', 'Income'], stock: true },
  price_diff: { label: 'Purchase price difference', purpose: 'price_diff', types: ['Expense'], stock: true },
}
/** SQL: is this account (alias a) a stock account: the company's own Inventory, or one an item keeps its stock on? */
export const IS_STOCK_ACCOUNT = `(a.purpose='inventory' OR 'inventory' = ANY(a.item_use))`
