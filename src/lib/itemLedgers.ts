import type { Account, AccountType, Data, Item } from './types'
import { groupOf, rootOf } from './coa'

/*
 * An item's own ledger accounts (26 Dec, client): for each kind of entry an item posts, the account it goes to. Left empty, the
 * entry goes to the company's usual account, as for every item before. The server has the same list and the last word
 * (server/src/itemLedger.ts).
 */
export type LedgerKind = 'sales' | 'sales_return' | 'cogs' | 'inventory' | 'transit' | 'grni' | 'stock_adjust' | 'price_diff'
export type ItemLedgers = Partial<Record<LedgerKind, string>>
interface LedgerField { kind: LedgerKind; label: string; hint: string; help: string; /** what the usual account is kept for */ purpose: string; types: AccountType[]; /** the group a new one starts under */ group: string; /** only for goods kept in stock */ stock?: boolean }
export const LEDGER_FIELDS: LedgerField[] = [
  { kind: 'sales', label: 'Sales', hint: 'Revenue, when it is invoiced', help: "The income account this item's sales go to. Leave it on Usual to use the company's Sales account.", purpose: 'sales', types: ['Income'], group: 'g-sales' },
  { kind: 'sales_return', label: 'Sales return', hint: 'Revenue taken back by a credit note', help: "The income account a credit note for this item goes to. Left on Usual, it is the item's own sales account, or the company's Sales account.", purpose: 'sales', types: ['Income'], group: 'g-sales' },
  { kind: 'cogs', label: 'Cost of sales', hint: 'Its cost, when it is delivered', help: 'The expense account the cost of this item goes to when it is delivered. It must be under Direct Expenses or Purchase Accounts, so the profit and loss shows it above gross profit.', purpose: 'cogs', types: ['Expense'], group: 'g-direct-exp' },
  { kind: 'inventory', label: 'Stock (inventory)', hint: 'The value of what is in the stores. An account with no other entries', help: "The asset account that holds the value of this item's stock. It holds stock only, so choose one with no entries. When you change it, the value in the stores moves to the new account by a journal.", purpose: 'inventory', types: ['Asset'], group: 'g-stock', stock: true },
  { kind: 'transit', label: 'Stock transfer (goods in transit)', hint: 'Sent to another store, or billed and not here yet', help: 'The asset account this item sits on while it is between two stores, or billed by the supplier and still on the way. It cannot change while any is on the way.', purpose: 'transit', types: ['Asset'], group: 'g-stock', stock: true },
  { kind: 'grni', label: 'Received, not billed yet', hint: 'Owed to the supplier until the bill comes', help: 'The liability account for goods received that the supplier has not billed yet. It cannot change while a receipt of this item waits for its bill.', purpose: 'grni', types: ['Liability'], group: 'g-current-liab' },
  { kind: 'stock_adjust', label: 'Stock adjustment', hint: 'Count differences, damage and write-offs', help: 'The account for count differences, damage and write-offs of this item. An account chosen on the stock entry itself comes first.', purpose: 'stock_adjust', types: ['Expense', 'Income'], group: 'g-direct-exp', stock: true },
  { kind: 'price_diff', label: 'Purchase price difference', hint: 'A bill dearer or cheaper than the receipt, once the goods are sold', help: 'The expense account for the difference when a bill is dearer or cheaper than the receipt and the goods are already sold.', purpose: 'price_diff', types: ['Expense'], group: 'g-direct-exp', stock: true },
]
/** The kinds an item posts: a service or non-stock item is never in stock. */
export const ledgerFieldsFor = (kind: Item['kind']) => LEDGER_FIELDS.filter(f => !kind || !f.stock)

const TRADING = { sales: ['g-sales', 'g-direct-inc'], sales_return: ['g-sales', 'g-direct-inc'], cogs: ['g-purchase', 'g-direct-exp'] } as Partial<Record<LedgerKind, string[]>>
/** The accounts to choose from: of the right type and group, not kept by the system, not a bank; a stock account holds stock only. */
export function ledgerChoices(d: Data, f: LedgerField): Account[] {
  return d.accounts.filter(a => {
    if (a.purpose || a.bank || !f.types.includes(a.type)) return false
    if (f.kind === 'inventory' ? a.itemUse?.some(k => k !== 'inventory') : a.itemUse?.includes('inventory')) return false
    const roots = TRADING[f.kind]
    return !roots || roots.includes(rootOf(d, groupOf(d, a).id)?.id ?? '')
  })
}
export const usualLedger = (d: Data, f: LedgerField) => d.accounts.find(a => a.purpose === f.purpose)

/** What changed, as the server takes it: the account, or null for the usual one. Undefined when nothing did. */
export function ledgerChanges(before: ItemLedgers | undefined, after: ItemLedgers | undefined, kind?: Item['kind']): Partial<Record<LedgerKind, string | null>> | undefined {
  const out: Partial<Record<LedgerKind, string | null>> = {}
  for (const f of LEDGER_FIELDS) {
    // a kind of entry the item no longer has goes back to the usual account
    const v = kind && f.stock ? undefined : after?.[f.kind] || undefined
    if (v !== (before?.[f.kind] || undefined)) out[f.kind] = v ?? null
  }
  return Object.keys(out).length ? out : undefined
}
