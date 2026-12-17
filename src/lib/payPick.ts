/* Receive from a customer or pay a supplier against the open documents the user picks (17 Dec).
 * Each open invoice or bill has a tick and an amount box:
 *  - nothing typed in any row: as before. The amount goes to the ticked documents (or all of them when none is ticked),
 *    oldest first, and the last one it reaches may be part-paid.
 *  - an amount typed in a row: that row gets exactly that amount. Any other ticked row gets its full balance.
 *    The amount received or paid starts at their sum. A lower amount is refused; a higher one is the advance part.
 */
import { round2 } from './util'

export type PickDoc = { id: string; no: string; balance: number }
export type PickPlan = {
  /** what each document gets, in the order given (oldest first), only rows with something to allocate */
  rows: { id: string; amount: number }[]
  /** amount the picked rows need: the sum of typed amounts and full balances of other ticked rows (rows mode), else what is due */
  needed: number
  /** true when at least one row has its own amount typed */
  byRow: boolean
  /** a reason the plan cannot be saved, in plain words */
  error?: string
}

export const typedAmount = (v: string | undefined) => {
  if (v == null || v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? round2(n) : NaN
}

/**
 * docs: the open documents, oldest first. ticked: their ids that are ticked. typed: amounts typed per id.
 * total: the amount received or paid (a number, or null when the user has not typed one).
 */
export function planPicks(docs: PickDoc[], ticked: string[], typed: Record<string, string>, total: number | null): PickPlan {
  for (const d of docs) {
    const t = typedAmount(typed[d.id])
    if (t == null) continue
    if (!(t >= 0) || Number.isNaN(t)) return { rows: [], needed: 0, byRow: true, error: `Enter an amount of zero or more for ${d.no}.` }
    if (t > d.balance + 0.005) return { rows: [], needed: 0, byRow: true, error: `${d.no} has only ${d.balance.toFixed(2)} open; ${t.toFixed(2)} was entered.` }
  }
  const byRow = docs.some(d => { const t = typedAmount(typed[d.id]); return t != null && t > 0 })
  if (!byRow) {
    const pool = docs.filter(d => !ticked.length || ticked.includes(d.id))
    const needed = round2(pool.reduce((s, d) => s + d.balance, 0))
    let left = round2(total ?? needed); const rows: PickPlan['rows'] = []
    for (const d of pool) { if (left <= 0.005) break; const a = round2(Math.min(left, d.balance)); rows.push({ id: d.id, amount: a }); left = round2(left - a) }
    return { rows, needed, byRow: false }
  }
  const rows = docs.filter(d => ticked.includes(d.id) || (typedAmount(typed[d.id]) ?? 0) > 0)
    .map(d => { const t = typedAmount(typed[d.id]); return { id: d.id, amount: t != null ? t : d.balance } })
    .filter(r => r.amount > 0.005)
  const needed = round2(rows.reduce((s, r) => s + r.amount, 0))
  if (total != null && total < needed - 0.005) return { rows, needed, byRow, error: `The amounts in the rows add up to ${needed.toFixed(2)}, more than the ${total.toFixed(2)} entered. Raise the amount or lower a row.` }
  return { rows, needed, byRow }
}
