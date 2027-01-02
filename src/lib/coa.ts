/* Account groups, the Tally way: fixed primary groups (Current Assets, Sundry Debtors, Indirect Expenses …), any number of
   your own groups and sub-groups under them, nested as deep as you like, and every ledger account under one group.
   Group totals roll up from the accounts and sub-groups beneath them. A group takes its nature (Asset, Liability, Equity,
   Income or Expense) from the primary group it sits under, and an account takes the nature of the group it is moved to
   (client, 29 Dec: a ledger may move to any group). Only what would break the books is refused: see moveBlock. */
import type { Account, AccountType, Data } from './types'
import { PostingError, addAccount } from './engine'
import { round2, uid } from './util'
import { tf } from './i18n'

const fail = (msg: string): never => { throw new PostingError(msg) }

export interface AccountGroup { id: string; name: string; type: AccountType; parentId?: string; primary?: boolean }

const G = (id: string, name: string, type: AccountType, parentId?: string): AccountGroup => ({ id, name, type, primary: true, ...(parentId ? { parentId } : {}) })
/** Tally's reserved groups that apply to a UAE trading company, in report order. They can't be renamed, moved or deleted. */
export const PRIMARY_GROUPS: AccountGroup[] = [
  G('g-fixed', 'Fixed Assets', 'Asset'),
  G('g-investments', 'Investments', 'Asset'),
  G('g-current-assets', 'Current Assets', 'Asset'),
  G('g-bank', 'Bank Accounts', 'Asset', 'g-current-assets'),
  G('g-cash', 'Cash-in-Hand', 'Asset', 'g-current-assets'),
  G('g-debtors', 'Sundry Debtors', 'Asset', 'g-current-assets'),
  G('g-stock', 'Stock-in-Hand', 'Asset', 'g-current-assets'),
  G('g-loans-adv', 'Loans & Advances (Asset)', 'Asset', 'g-current-assets'),
  G('g-deposits', 'Deposits (Asset)', 'Asset', 'g-current-assets'),
  G('g-loans', 'Loans (Liability)', 'Liability'),
  G('g-current-liab', 'Current Liabilities', 'Liability'),
  G('g-duties', 'Duties & Taxes', 'Liability', 'g-current-liab'),
  G('g-creditors', 'Sundry Creditors', 'Liability', 'g-current-liab'),
  G('g-provisions', 'Provisions', 'Liability', 'g-current-liab'),
  G('g-capital', 'Capital Account', 'Equity'),
  G('g-reserves', 'Reserves & Surplus', 'Equity'),
  G('g-sales', 'Sales Accounts', 'Income'),
  G('g-direct-inc', 'Direct Incomes', 'Income'),
  G('g-indirect-inc', 'Indirect Incomes', 'Income'),
  G('g-purchase', 'Purchase Accounts', 'Expense'),
  G('g-direct-exp', 'Direct Expenses', 'Expense'),
  G('g-indirect-exp', 'Indirect Expenses', 'Expense'),
]
export const TYPES: AccountType[] = ['Asset', 'Liability', 'Equity', 'Income', 'Expense']
/** Expense groups whose accounts make up cost of sales (above gross profit). */
export const DIRECT_ROOTS = ['g-purchase', 'g-direct-exp']

const DEFAULT_BY_CODE: [RegExp, string][] = [
  [/^111/, 'g-bank'], [/^11[2-9]/, 'g-cash'], [/^120/, 'g-debtors'], [/^12[68]|^14[5-9]/, 'g-loans-adv'], [/^13/, 'g-stock'], [/^1[5-6]/, 'g-fixed'], [/^17/, 'g-investments'],
  [/^210/, 'g-creditors'], [/^22|^25/, 'g-duties'], [/^24/, 'g-provisions'], [/^2[6-9]/, 'g-loans'],
  [/^30|^31/, 'g-capital'], [/^3[2-9]/, 'g-reserves'],
  [/^40[0-5]/, 'g-sales'], [/^5/, 'g-direct-exp'],
]
const FALLBACK: Record<AccountType, string> = { Asset: 'g-current-assets', Liability: 'g-current-liab', Equity: 'g-capital', Income: 'g-indirect-inc', Expense: 'g-indirect-exp' }

export const allGroups = (d: Data): AccountGroup[] => [...PRIMARY_GROUPS, ...(d.accountGroups ?? [])]
export const groupById = (d: Data, id?: string) => (id ? allGroups(d).find(g => g.id === id) : undefined)
/** The group an account sits in: the one chosen for it, else a sensible default from its code and type. */
export function groupOf(d: Data, a: Account): AccountGroup {
  const chosen = groupById(d, a.groupId)
  if (chosen && chosen.type === a.type) return chosen
  const hit = DEFAULT_BY_CODE.find(([re, id]) => re.test(a.code) && groupById(d, id)?.type === a.type)
  return groupById(d, hit ? hit[1] : FALLBACK[a.type])!
}
export const childGroups = (d: Data, parentId?: string) => allGroups(d).filter(g => g.parentId === parentId)
/** Names from the top group down to this one, e.g. Current Assets › Sundry Debtors › Dubai Debtors. */
export function groupPath(d: Data, id: string): string[] {
  const out: string[] = []; let g = groupById(d, id); const seen = new Set<string>()
  while (g && !seen.has(g.id)) { seen.add(g.id); out.unshift(g.name); g = groupById(d, g.parentId) }
  return out
}
export function rootOf(d: Data, id: string): AccountGroup | undefined {
  let g = groupById(d, id); const seen = new Set<string>()
  while (g?.parentId && !seen.has(g.id)) { seen.add(g.id); g = groupById(d, g.parentId) }
  return g
}
const isWithin = (d: Data, id: string, ancestor: string) => { let g = groupById(d, id); const seen = new Set<string>(); while (g && !seen.has(g.id)) { if (g.id === ancestor) return true; seen.add(g.id); g = groupById(d, g.parentId) } return false }
/** Every group as a flat list in tree order, with its depth, for pickers. */
export function groupOptions(d: Data, type?: AccountType): { group: AccountGroup; depth: number }[] {
  const out: { group: AccountGroup; depth: number }[] = []
  const walk = (parentId: string | undefined, depth: number) => { for (const g of childGroups(d, parentId)) { if (!type || g.type === type) { out.push({ group: g, depth }); walk(g.id, depth + 1) } } }
  walk(undefined, 0)
  return out
}

const isPL = (t: AccountType) => t === 'Income' || t === 'Expense'
/** The system accounts that are income or expense by what they are for: they may go anywhere and come back. The other ones hold a
 *  running balance (customers, stock, VAT …), whatever group they are under now. The demo books have no purposes: there the code tells. */
const PL_PURPOSES = new Set(['sales', 'interco_income', 'disposal_gain', 'fx', 'fx_unrealised', 'discount_received', 'cogs', 'price_diff', 'stock_adjust', 'discount_allowed', 'cash_over_short',
  'salaries_expense', 'gratuity_expense', 'commission_expense', 'bank_charges', 'tr_interest', 'rounding', 'interco_expense', 'ct_expense', 'depreciation', 'disposal_loss'])
const keepsBalance = (a: Account) => !!a.system && (a.purpose ? !PL_PURPOSES.has(a.purpose) : a.code < '4000')
/** Why this account cannot take the nature of a group of this type; undefined when it can. The server has the same rules
 *  and the last word (server/src/routes/coa.ts). */
export function moveBlock(a: Account, type: AccountType): string | undefined {
  if (a.type === type) return undefined
  if (a.bank && type !== 'Asset') return tf('{name} is a bank or cash account, so it stays under an asset group.', { name: a.name })
  if (keepsBalance(a) && isPL(type)) return tf('{name} holds a balance PROfixs keeps from your documents, so it stays under an asset, liability or equity group.', { name: a.name })
  if (a.itemUse?.length) return tf('{name} holds entries of items, so it stays under groups of its own nature.', { name: a.name })
  return undefined
}
/** A group and every sub-group under it, with the accounts filed in them. */
export function groupContents(d: Data, id: string): { groups: AccountGroup[]; accounts: Account[] } {
  return { groups: allGroups(d).filter(g => isWithin(d, g.id, id)), accounts: accountsWithin(d, id) }
}

const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ')
function checkName(d: Data, name: string, selfId?: string) {
  if (!name) fail('Enter a group name.')
  if (allGroups(d).some(g => g.id !== selfId && g.name.toLowerCase() === name.toLowerCase())) fail(`A group called “${name}” already exists.`)
  if (d.accounts.some(a => a.name.toLowerCase() === name.toLowerCase())) fail(`“${name}” is already an account name. Use a different group name.`)
}
export function createGroup(d: Data, p: { name: string; parentId: string }): AccountGroup {
  const name = cleanName(p.name)
  const parent = groupById(d, p.parentId) ?? fail('Choose the group it goes under.')
  checkName(d, name)
  const g: AccountGroup = { id: uid('grp'), name, type: parent.type, parentId: parent.id }
  ;(d.accountGroups ??= []).push(g)
  return g
}
export function updateGroup(d: Data, id: string, p: { name?: string; parentId?: string }) {
  const g = (d.accountGroups ?? []).find(x => x.id === id) ?? fail(PRIMARY_GROUPS.some(x => x.id === id) ? 'Primary groups are fixed. Create a sub-group under it instead.' : 'Group not found.')
  if (p.name !== undefined) { const name = cleanName(p.name); checkName(d, name, id); g.name = name }
  if (p.parentId !== undefined && p.parentId !== g.parentId) {
    const parent = groupById(d, p.parentId) ?? fail('Choose the group it goes under.')
    if (isWithin(d, parent.id, g.id)) fail('A group can’t go under itself or one of its own sub-groups.')
    if (parent.type !== g.type) {
      // everything in it takes the new nature with it
      const inside = groupContents(d, g.id)
      for (const a of inside.accounts) { const why = moveBlock(a, parent.type); if (why) fail(why) }
      for (const a of inside.accounts) { a.type = parent.type; a.groupId = groupById(d, a.groupId)?.id ?? g.id }
      for (const x of inside.groups) x.type = parent.type
    }
    g.parentId = parent.id
  }
}
export function deleteGroup(d: Data, id: string) {
  const g = (d.accountGroups ?? []).find(x => x.id === id) ?? fail('Primary groups can’t be deleted.')
  if (childGroups(d, id).length) fail(`Move or delete the sub-groups of ${g.name} first.`)
  if (d.accounts.some(a => groupOf(d, a).id === id)) fail(`Move the accounts in ${g.name} to another group first.`)
  d.accountGroups = (d.accountGroups ?? []).filter(x => x.id !== id)
}
/** Where a main group's codes start when it has no accounts yet, in line with the default chart (1110 bank, 6000 indirect expenses …). */
const GROUP_START: Record<string, number> = {
  'g-fixed': 1500, 'g-investments': 1700, 'g-current-assets': 1400, 'g-bank': 1110, 'g-cash': 1120, 'g-debtors': 1200, 'g-stock': 1300, 'g-loans-adv': 1280, 'g-deposits': 1460,
  'g-loans': 2600, 'g-current-liab': 2300, 'g-duties': 2200, 'g-creditors': 2100, 'g-provisions': 2400, 'g-capital': 3000, 'g-reserves': 3200,
  'g-sales': 4000, 'g-direct-inc': 4050, 'g-indirect-inc': 4100, 'g-purchase': 5000, 'g-direct-exp': 5500, 'g-indirect-exp': 6000,
}
/** The accounts filed in a group or any of its sub-groups. */
function accountsWithin(d: Data, id: string): Account[] { return d.accounts.filter(a => isWithin(d, groupOf(d, a).id, id)) }
/**
 * The ledger code a new account under this group should get: the next free code after the highest one already in the group
 * (its sub-groups included), counting in tens when the codes there end in 0 (6700 → 6710) and in ones otherwise (1285 → 1286).
 * An empty sub-group carries on from the group it sits under; an empty main group starts from its usual block (Bank 1110,
 * Indirect Expenses 6000 …). A code another account already has is skipped. Returns what it is based on too, for the screen.
 */
export function suggestLedgerCode(d: Data, groupId: string): { code: string; basis: string } | null {
  let g = groupById(d, groupId); const seen = new Set<string>()
  const used = new Set(d.accounts.map(a => a.code))
  const free = (start: number, step: number) => { let n = start; while (used.has(String(n)) && n < 99999999) n += step; return n < 100 || n > 99999999 ? null : String(n) }
  while (g && !seen.has(g.id)) {
    seen.add(g.id)
    const codes = accountsWithin(d, g.id).map(a => a.code).filter(c => /^\d{3,8}$/.test(c)).map(Number).sort((x, y) => x - y)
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
    g = groupById(d, g.parentId)
  }
  return null
}
/** A new ledger account under a group: its nature (Asset, Expense …) comes from the group. */
export function addAccountUnder(d: Data, p: { code: string; name: string; groupId: string }) {
  const g = groupById(d, p.groupId) ?? fail('Choose the group the account goes under.')
  const name = cleanName(p.name)
  if (allGroups(d).some(x => x.name.toLowerCase() === name.toLowerCase())) fail(`“${name}” is a group name. Use a different account name.`)
  addAccount(d, { code: p.code, name, type: g.type, groupId: g.id })
}
/** Put an account under any group (it takes the group's nature), and optionally rename it. */
export function updateAccount(d: Data, code: string, p: { name?: string; groupId?: string }) {
  const a = d.accounts.find(x => x.code === code) ?? fail('Account not found.')
  if (p.name !== undefined) {
    const name = cleanName(p.name); if (!name) fail('Enter the account name.')
    if (allGroups(d).some(g => g.name.toLowerCase() === name.toLowerCase())) fail(`“${name}” is a group name. Use a different account name.`)
    a.name = name
  }
  if (p.groupId !== undefined) {
    const g = groupById(d, p.groupId) ?? fail('Choose a group.')
    const why = moveBlock(a, g.type); if (why) fail(why)
    a.type = g.type
    a.groupId = g.id
  }
}

export interface GroupNode { group: AccountGroup; depth: number; total: number; groups: GroupNode[]; accounts: { account: Account; amount: number }[] }
/** The group tree for some natures, with each account's amount and every group's total rolled up from below.
 *  keep: which accounts to list (default: those with a non-zero amount); empty groups are left out unless showEmpty. */
export function groupTree(d: Data, types: AccountType[], amount: (a: Account) => number, o: { showEmpty?: boolean; keep?: (a: Account, amt: number) => boolean; roots?: string[] } = {}): GroupNode[] {
  const keep = o.keep ?? ((_a: Account, amt: number) => Math.abs(amt) >= 0.005)
  const byGroup = new Map<string, { account: Account; amount: number }[]>()
  for (const a of d.accounts) {
    if (!types.includes(a.type)) continue
    const amt = round2(amount(a)); if (!keep(a, amt)) continue
    const g = groupOf(d, a).id; byGroup.set(g, [...(byGroup.get(g) ?? []), { account: a, amount: amt }])
  }
  const build = (g: AccountGroup, depth: number): GroupNode => {
    const groups = childGroups(d, g.id).map(c => build(c, depth + 1)).filter(n => o.showEmpty || n.groups.length || n.accounts.length)
    const accounts = (byGroup.get(g.id) ?? []).sort((x, y) => x.account.code.localeCompare(y.account.code))
    const total = round2(groups.reduce((s, n) => s + n.total, 0) + accounts.reduce((s, x) => s + x.amount, 0))
    return { group: g, depth, total, groups, accounts }
  }
  return childGroups(d, undefined).filter(g => types.includes(g.type) && (!o.roots || o.roots.includes(g.id))).map(g => build(g, 0)).filter(n => o.showEmpty || n.groups.length || n.accounts.length)
}
/** Is this account in cost of sales (under Purchase Accounts or Direct Expenses)? */
export const isDirectExpense = (d: Data, a: Account) => a.type === 'Expense' && DIRECT_ROOTS.includes(rootOf(d, groupOf(d, a).id)?.id ?? '')

/** Demo: a few sub-groups under Indirect Expenses, as a Tally user would set up. */
export function seedAccountGroups(d: Data) {
  d.accountGroups = []
  const put = (name: string, parentId: string, codes: string[]) => {
    const g = createGroup(d, { name, parentId })
    for (const c of codes) if (d.accounts.some(a => a.code === c)) updateAccount(d, c, { groupId: g.id })
    return g
  }
  const admin = put('Administrative Expenses', 'g-indirect-exp', ['6300', '6600', '6700'])
  put('Premises', admin.id, ['6100'])
  put('Staff Costs', 'g-indirect-exp', ['6400', '6410', '6420', '6500'])
  put('Selling & Distribution', 'g-indirect-exp', ['6200', '6800'])
}
