import type { Tx } from './db.js'
import { PRIMARY_GROUPS } from './primaryGroups.js'

/* Ledger codes come from the group (and sub-group) a new account goes under, so nobody types one in. The rule matches the
   screens' preview (src/lib/coa.ts suggestLedgerCode): the next free code after the highest one already in the group, its
   sub-groups included, counting in tens when that code ends in 0 (6700 → 6710) and in ones otherwise (1285 → 1286). An empty
   sub-group carries on from the group above it; an empty main group starts from its usual block (Bank 1110, Indirect
   Expenses 6000 …). A code any other account already has is skipped. Existing accounts keep their codes. */

/** The main groups' parents, as on the screens (Bank Accounts sits under Current Assets …). */
const PRIMARY_PARENT: Record<string, string> = {
  'g-bank': 'g-current-assets', 'g-cash': 'g-current-assets', 'g-debtors': 'g-current-assets', 'g-stock': 'g-current-assets', 'g-loans-adv': 'g-current-assets',
  'g-deposits': 'g-current-assets', 'g-duties': 'g-current-liab', 'g-creditors': 'g-current-liab', 'g-provisions': 'g-current-liab',
}
const PRIMARY_NAME: Record<string, string> = {
  'g-fixed': 'Fixed Assets', 'g-investments': 'Investments', 'g-current-assets': 'Current Assets', 'g-bank': 'Bank Accounts', 'g-cash': 'Cash-in-Hand',
  'g-debtors': 'Sundry Debtors', 'g-stock': 'Stock-in-Hand', 'g-loans-adv': 'Loans & Advances (Asset)', 'g-deposits': 'Deposits (Asset)', 'g-loans': 'Loans (Liability)',
  'g-current-liab': 'Current Liabilities', 'g-duties': 'Duties & Taxes', 'g-creditors': 'Sundry Creditors', 'g-provisions': 'Provisions', 'g-capital': 'Capital Account',
  'g-reserves': 'Reserves & Surplus', 'g-sales': 'Sales Accounts', 'g-direct-inc': 'Direct Incomes', 'g-indirect-inc': 'Indirect Incomes', 'g-purchase': 'Purchase Accounts',
  'g-direct-exp': 'Direct Expenses', 'g-indirect-exp': 'Indirect Expenses',
}
/** Where a main group's codes start when it has no accounts yet, in line with the default chart. */
const GROUP_START: Record<string, number> = {
  'g-fixed': 1500, 'g-investments': 1700, 'g-current-assets': 1400, 'g-bank': 1110, 'g-cash': 1120, 'g-debtors': 1200, 'g-stock': 1300, 'g-loans-adv': 1280, 'g-deposits': 1460,
  'g-loans': 2600, 'g-current-liab': 2300, 'g-duties': 2200, 'g-creditors': 2100, 'g-provisions': 2400, 'g-capital': 3000, 'g-reserves': 3200,
  'g-sales': 4000, 'g-direct-inc': 4050, 'g-indirect-inc': 4100, 'g-purchase': 5000, 'g-direct-exp': 5500, 'g-indirect-exp': 6000,
}
/** The group an account with no group chosen is shown under, from its code (as the screens do). */
const DEFAULT_BY_CODE: [RegExp, string][] = [
  [/^111/, 'g-bank'], [/^11[2-9]/, 'g-cash'], [/^120/, 'g-debtors'], [/^12[68]|^14[5-9]/, 'g-loans-adv'], [/^13/, 'g-stock'], [/^1[5-6]/, 'g-fixed'], [/^17/, 'g-investments'],
  [/^210/, 'g-creditors'], [/^22|^25/, 'g-duties'], [/^24/, 'g-provisions'], [/^2[6-9]/, 'g-loans'],
  [/^30|^31/, 'g-capital'], [/^3[2-9]/, 'g-reserves'],
  [/^40[0-5]/, 'g-sales'], [/^5/, 'g-direct-exp'],
]
const FALLBACK: Record<string, string> = { Asset: 'g-current-assets', Liability: 'g-current-liab', Equity: 'g-capital', Income: 'g-indirect-inc', Expense: 'g-indirect-exp' }

export interface CodeAccount { code: string; type: string; groupId?: string | null }
export interface CodeGroup { id: string; name: string; parentId: string; type: string }

/** The next ledger code for a new account under this group, and what it is based on; null when there is no such group. */
export function nextLedgerCode(accounts: CodeAccount[], groups: CodeGroup[], groupId: string): { code: string; basis: string } | null {
  const own = new Map(groups.map(g => [g.id, g]))
  const find = (id?: string | null): { id: string; name: string; parentId?: string; type: string } | undefined =>
    !id ? undefined : PRIMARY_GROUPS[id] ? { id, name: PRIMARY_NAME[id]!, parentId: PRIMARY_PARENT[id], type: PRIMARY_GROUPS[id]! } : own.get(id)
  const groupOf = (a: CodeAccount) => {
    const chosen = find(a.groupId)
    if (chosen && chosen.type === a.type) return chosen.id
    const hit = DEFAULT_BY_CODE.find(([re, id]) => re.test(a.code) && PRIMARY_GROUPS[id] === a.type)
    return hit ? hit[1] : FALLBACK[a.type]!
  }
  const within = (id: string, ancestor: string) => { let g = find(id); const seen = new Set<string>(); while (g && !seen.has(g.id)) { if (g.id === ancestor) return true; seen.add(g.id); g = find(g.parentId) } return false }
  const used = new Set(accounts.map(a => a.code))
  const free = (start: number, step: number) => { let n = start; while (used.has(String(n)) && n <= 99999999) n += step; return n < 100 || n > 99999999 ? null : String(n) }
  const homes = accounts.map(a => ({ code: a.code, home: groupOf(a) }))
  let g = find(groupId); const seen = new Set<string>()
  while (g && !seen.has(g.id)) {
    seen.add(g.id)
    const gid = g.id
    const codes = homes.filter(x => /^\d{3,8}$/.test(x.code) && within(x.home, gid)).map(x => Number(x.code)).sort((x, y) => x - y)
    if (codes.length) {
      const top = codes[codes.length - 1]!
      const step = top % 10 === 0 ? 10 : 1
      const code = free(top + step, step)
      if (code) return { code, basis: `next after ${top} in ${g.name}` }
    }
    if (!g.parentId) {
      const start = GROUP_START[g.id]
      if (start === undefined) return null
      const code = free(start, 10)
      return code ? { code, basis: `first free code for ${g.name}` } : null
    }
    g = find(g.parentId)
  }
  return null
}

/** The next code for a new account under this group, read from the company's books. Call inside the transaction that adds it. */
export async function nextLedgerCodeIn(tx: Tx, companyId: string, groupId: string) {
  // one new account at a time per company, so two people adding accounts together never get the same code
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1 || ':ledger-code'))", [companyId])
  const accounts = (await tx.query<CodeAccount>('SELECT code, type, group_id AS "groupId" FROM account WHERE company_id=$1', [companyId])).rows
  const groups = (await tx.query<CodeGroup>('SELECT id, name, parent_id AS "parentId", type FROM account_group WHERE company_id=$1', [companyId])).rows
  return nextLedgerCode(accounts, groups, groupId)
}

type PlAccount = { code: string; type: string; groupId: string | null; itemUse?: string[] | null }
/** Where the profit and loss shows an income or expense account, as the screens do: its main group decides. Income with no group
 *  chosen goes by its code (from 4100 it is other income); an item's own sales or cost ledger is always above gross profit. */
export async function plPlace(tx: Tx, companyId: string) {
  const roots = await ledgerRoots(tx, companyId)
  return (a: PlAccount): 'revenue' | 'cost' | 'other' | 'expense' => {
    const root = roots.of(a.code, a.type, a.groupId)
    if (a.type === 'Income') {
      if (a.itemUse?.some(k => k === 'sales' || k === 'sales_return')) return 'revenue'
      return (roots.chosen(a.type, a.groupId) ? ['g-sales', 'g-direct-inc'].includes(root) : a.code < '4100') ? 'revenue' : 'other'
    }
    return a.itemUse?.includes('cogs') || ['g-purchase', 'g-direct-exp'].includes(root) ? 'cost' : 'expense'
  }
}
/** The operating expense accounts: every expense that is not cost of sales. */
export async function operatingExpenses(tx: Tx, companyId: string): Promise<string[]> {
  const place = await plPlace(tx, companyId)
  return (await tx.query<PlAccount>(`SELECT code, type, group_id AS "groupId", item_use AS "itemUse" FROM account WHERE company_id=$1 AND type='Expense'`, [companyId])).rows.filter(a => place(a) === 'expense').map(a => a.code)
}

/** The main group (Sales Accounts, Direct Expenses …) an account is filed under, following its sub-groups up. */
export async function ledgerRoots(tx: Tx, companyId: string) {
  const own = new Map((await tx.query<CodeGroup>('SELECT id, name, parent_id AS "parentId", type FROM account_group WHERE company_id=$1', [companyId])).rows.map(g => [g.id, g]))
  const chosen = (type: string, groupId: string | null): groupId is string => !!groupId && (PRIMARY_GROUPS[groupId] ?? own.get(groupId)?.type) === type
  return {
    /** Is it filed under a group chosen for it (and not only by its code)? */
    chosen,
    of(code: string, type: string, groupId: string | null): string {
      let id = chosen(type, groupId) ? groupId
        : DEFAULT_BY_CODE.find(([re, g]) => re.test(code) && PRIMARY_GROUPS[g] === type)?.[1] ?? FALLBACK[type]!
      for (const seen = new Set<string>(); !seen.has(id);) { seen.add(id); id = PRIMARY_PARENT[id] ?? own.get(id)?.parentId ?? id }
      return id
    },
  }
}
