import { D, Decimal } from './money.js'

/** One entry of a customer's or supplier's account as the statements read it from the journal. */
interface Entry { jv: string; source_type: string; purpose: string; narration: string; debit: string; credit: string }

/**
 * An advance set against an invoice or bill is posted on both sides of the party's account: off the advance and off what
 * they owe. The statement listed both, so one application read as AED 100 debited and AED 100 credited and both totals
 * grew by money that never moved (client, 26 Dec). The two become one row holding only what the balance moved by, which is
 * nothing unless part of it sits on a branch the reader does not see. `applied` is the amount then, and the row says so.
 */
export function oneRowPerAdvance<T extends Entry>(rows: T[], kind: 'customer' | 'supplier', cur = 'AED'): (T & { applied?: string })[] {
  const at = new Map<string, number>(), groups: T[][] = []
  for (const r of rows) {
    const i = r.source_type === 'advance_application' ? at.get(r.jv) : undefined
    if (i !== undefined) { groups[i]!.push(r); continue }
    if (r.source_type === 'advance_application') at.set(r.jv, groups.length)
    groups.push([r])
  }
  return groups.map(g => {
    const first = g[0]!
    if (g.length === 1) return first
    const sum = (of: 'debit' | 'credit') => g.reduce((s, r) => s.plus(r[of]), D(0))
    const debit = sum('debit'), credit = sum('credit'), net = debit.minus(credit)
    const row = { ...first, debit: Decimal.max(net, 0).toFixed(2), credit: Decimal.max(net.neg(), 0).toFixed(2) }
    if (!net.isZero()) return row
    const owed = g.filter(r => r.purpose === 'ar' || r.purpose === 'ap').reduce((s, r) => s.plus(r.debit).minus(r.credit), D(0))
    const back = kind === 'customer' ? owed.gt(0) : owed.lt(0) // taken back from the invoice or bill: they owe it again
    const applied = debit.toFixed(2)
    return { ...row, applied, narration: `${first.narration}. ${back ? `${cur} ${applied} is on the advance again; the balance does not change`
      : `${cur} ${applied} used, already counted when the advance was ${kind === 'customer' ? 'received' : 'paid'}`}` }
  })
}
