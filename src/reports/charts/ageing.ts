/* Receivables and payables ageing side by side (four charts, 12 Dec). Receivables are open invoice balances
 * (invoiceBalance) and payables open bill balances (billBalance), both with VAT, each aged by days past its due date, as
 * the Receivables Ageing report and the Home payables card count them. Base currency. */
import type { Index } from '../../lib/engine'
import { invoiceBalance } from '../../lib/engine'
import { billBalance } from '../../lib/accounting'
import { daysBetween, round2 } from '../../lib/util'
import { STD_BOUNDS, lateBand, overdueLabels } from '../../lib/ageBuckets'
import { inBranch, type BranchScope } from './scope'

export const AGE_BANDS = ['Current', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days'] as const
export type AgeBand = typeof AGE_BANDS[number]
/** The band of a balance that is `late` days past its due date (0 or less: not due yet). */
export const ageBand = (late: number): number => lateBand(late)
export interface AgeRow { band: string; receivable: number; payable: number; invoices: number; bills: number }
export interface Ageing { rows: AgeRow[]; receivable: number; payable: number; recOverdue: number; payOverdue: number }
/** What customers owe and what is owed to suppliers on `asOf`, both with VAT, in the same five bands: unpaid invoices and
 *  bills dated on or before `asOf` in the branches in scope, aged by days past their due date. */
export function ageingBoth(idx: Index, asOf: string, s: BranchScope, bounds: number[] = STD_BOUNDS): Ageing {
  const ok = inBranch(s)
  const rows: AgeRow[] = ['Current', ...overdueLabels(bounds)].map(band => ({ band, receivable: 0, payable: 0, invoices: 0, bills: 0 }))
  for (const i of idx.data.invoices) {
    if (i.date > asOf || !ok(i.branchId)) continue
    const bal = invoiceBalance(i); if (bal <= 0.005) continue
    const r = rows[lateBand(daysBetween(i.dueDate, asOf), bounds)]; r.receivable += bal; r.invoices++
  }
  for (const b of idx.data.bills) {
    if (b.date > asOf || !ok(b.branchId)) continue
    const bal = billBalance(b); if (bal <= 0.005) continue
    const r = rows[lateBand(daysBetween(b.dueDate, asOf), bounds)]; r.payable += bal; r.bills++
  }
  for (const r of rows) { r.receivable = round2(r.receivable); r.payable = round2(r.payable) }
  const receivable = round2(rows.reduce((a, r) => a + r.receivable, 0)), payable = round2(rows.reduce((a, r) => a + r.payable, 0))
  return { rows, receivable, payable, recOverdue: round2(receivable - rows[0].receivable), payOverdue: round2(payable - rows[0].payable) }
}

/** Round 3: two series side by side where one is under 5% of the other (receivables 10.2K, payables 89): the small one is
 *  a sliver on the same honest axis, so each bar is labelled with its value and a bar above zero is drawn at least
 *  MIN_BAR_PX high. A zero stays zero. */
export const MIN_BAR_PX = 3
export function lopsided(a: number, b: number, ratio = 0.05): boolean {
  const lo = Math.min(Math.abs(a), Math.abs(b)), hi = Math.max(Math.abs(a), Math.abs(b))
  return lo > 0.004 && lo < hi * ratio
}
export const minBarPx = (value: number, on: boolean) => (on && Math.abs(value) > 0.004 ? MIN_BAR_PX : 0)
