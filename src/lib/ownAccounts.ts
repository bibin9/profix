import { CHART } from './accounting'
import type { Account } from './types'

/* UAT review, 31 Dec: the chart said "0 of your own" while the company had added SUDHEESH, MAKKA, MAKKARU and others, as only
   groups were counted. An account is the company's own when it is not one of those a new company starts with. */
const STANDARD = new Set(CHART.map(a => a.code))
/** The server says which are the company's own; the demo's books start from the standard chart. */
export const isOwnAccount = (a: Account, server: boolean) => (server ? !!a.own : !a.system && !STANDARD.has(a.code))

const FILLER = new Set(['new', 'old', 'account', 'accounts', 'ac', 'the', 'and', 'of', 'for', 'to', 'no', 'other'])
/** A name as its telling words, each by its first five letters, so Salary and Salaries are the same. */
const stems = (name: string) => [...new Set(name.toLowerCase().replace(/a\/c/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1 && !FILLER.has(w)).map(w => w.slice(0, 5)))]
/** Accounts of the same nature that may be the same thing under another name: every telling word of the shorter name is in the
 *  other (MAKKA and MAKKARU, Petty Cash New and Petty Cash, Salary and Salaries & Allowances). extra: how many more telling words
 *  the longer one may have. A hint while typing, never a refusal. */
export function similarAccounts(name: string, type: string | undefined, accounts: Account[], except?: string, extra = 1): Account[] {
  const mine = stems(name)
  if (!mine.length || name.trim().length < 3) return []
  return accounts.filter(a => {
    if (a.code === except || (type && a.type !== type)) return false
    const its = stems(a.name)
    const [few, many] = mine.length <= its.length ? [mine, its] : [its, mine]
    return few.length > 0 && many.length - few.length <= extra && few.every(w => many.includes(w)) && (few.length > 1 || few[0]!.length > 3)
  }).slice(0, 3)
}
/** Pairs that look like the same thing twice, at least one of them the company's own. An own account that says more than another
 *  (Rent Warehouse beside Rent) is a separate one; one that says less than a standard account (Salary beside Salaries & Allowances)
 *  is not. */
export function lookAlikes(accounts: Account[], own: (a: Account) => boolean): [Account, Account][] {
  const out: [Account, Account][] = [], seen = new Set<string>()
  for (const a of accounts.filter(own)) for (const b of similarAccounts(a.name, a.type, accounts, a.code, 1)) {
    const more = stems(b.name).length - stems(a.name).length
    if (more && (more < 0 || own(b))) continue
    const k = [a.code, b.code].sort().join('|')
    if (!seen.has(k)) { seen.add(k); out.push([a, b]) }
  }
  return out
}
