/* Bank and cash balance over time (four charts, 12 Dec): the running book balance of the bank and cash accounts, from
 * the same journal the Bank & Cash page reads (debits less credits on the account), so the last point is the balance on
 * the account's card there. Amounts are in the company's base currency, as the books hold them. */
import type { JournalEntry } from '../../lib/accounting'
import { addDays, daysBetween, round2 } from '../../lib/util'

export type Step = 'day' | 'week'
export interface BalancePoint { date: string; from: string; balance: number; low: number; moneyIn: number; moneyOut: number }
export interface BalanceSeries { points: BalancePoint[]; opening: number; closing: number; lowest: { date: string; balance: number } | null; belowZeroDays: number; entries: number }
/** The running book balance of one or more bank and cash accounts (summed), from `from` to `to`: the balance at the end of
 *  each day, or of each week (Monday to Sunday, the last part-week ending on `to`). `low` is the lowest end-of-day balance
 *  inside the point, so a week that dipped below zero and came back still shows it. */
export function bankBalanceSeries(entries: JournalEntry[], accounts: string[], from: string, to: string, step: Step = 'day'): BalanceSeries {
  const codes = new Set(accounts)
  let opening = 0, n = 0
  const perDay = new Map<string, { dr: number; cr: number }>()
  for (const e of entries) for (const l of e.lines) {
    if (!codes.has(l.account) || e.date > to) continue
    if (e.date < from) { opening += l.debit - l.credit; continue }
    const d = perDay.get(e.date) ?? { dr: 0, cr: 0 }
    d.dr += l.debit; d.cr += l.credit; perDay.set(e.date, d); n++
  }
  opening = round2(opening)
  const points: BalancePoint[] = []
  let run = opening, lowest: { date: string; balance: number } | null = null, below = 0
  let cur: BalancePoint | null = null
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const m = perDay.get(d)
    if (m) run = round2(run + m.dr - m.cr)
    if (!lowest || run < lowest.balance) lowest = { date: d, balance: run }
    if (run < -0.004) below++
    if (!cur) cur = { date: d, from: d, balance: run, low: run, moneyIn: 0, moneyOut: 0 }
    cur.date = d; cur.balance = run; cur.low = Math.min(cur.low, run)
    if (m) { cur.moneyIn = round2(cur.moneyIn + m.dr); cur.moneyOut = round2(cur.moneyOut + m.cr) }
    // a day is its own point; a week closes on Sunday (UTC day 0) or on the last day
    const close = step === 'day' || d === to || new Date(`${d}T00:00:00Z`).getUTCDay() === 0
    if (close) { points.push(cur); cur = null }
  }
  return { points, opening, closing: run, lowest, belowZeroDays: below, entries: n }
}
/** The steps a window is drawn in: every day up to six months, weeks beyond. */
export const stepFor = (from: string, to: string): Step => (daysBetween(from, to) > 190 ? 'week' : 'day')

/** The points the chart draws (UX review 11 Dec): when the account starts the window at zero and nothing moves for weeks,
 *  the quiet start is left off, so a few days of activity are not squeezed into a jump at the right edge. The chart starts
 *  the day (or week) before the first money in or out, and always shows at least `minPoints` points (two weeks of days),
 *  so the period picker still widens the view for an account with history. Opening balances other than zero keep the
 *  whole window: the flat line then says something. */
export function plotPoints(s: BalanceSeries, minPoints = 14): BalancePoint[] {
  if (Math.abs(s.opening) >= 0.005) return s.points
  const first = s.points.findIndex(p => p.moneyIn || p.moneyOut)
  if (first <= 0) return s.points
  const start = Math.max(0, Math.min(first - 1, s.points.length - minPoints))
  return s.points.slice(start)
}

/** The lowest balance the chart draws (round 3): over the plotted points only, so the line under the chart never names a day
 *  left off the plot ("Lowest balance AED 0 (12 Sep)" over a chart from 28 Nov). For a week it is the week's lowest day, dated
 *  at the week's end. None when nothing moved in the plotted range: a flat line has no lowest point worth naming. */
export function plotLowest(pts: BalancePoint[]): { date: string; balance: number } | null {
  if (!pts.some(p => p.moneyIn || p.moneyOut)) return null
  let low: { date: string; balance: number } | null = null
  for (const p of pts) if (!low || p.low < low.balance) low = { date: p.date, balance: p.low }
  return low
}

/** Where the line and the area turn from blue to red (round 3): only below zero. With nothing below zero there is no red
 *  at all, so a stretch at exactly zero is drawn blue (a gradient stop at the edge painted the lower half of its stroke red). */
export function balanceTint(vals: number[]): { below: boolean; lineOff: number; areaOff: number } {
  if (!vals.length) return { below: false, lineOff: 1, areaOff: 1 }
  const max = Math.max(0, ...vals), min = Math.min(0, ...vals)
  const lineMax = Math.max(...vals), lineMin = Math.min(...vals)
  const below = lineMin < -0.004
  if (!below) return { below, lineOff: 1, areaOff: 1 }
  return { below, lineOff: lineMax <= 0 ? 0 : lineMax / (lineMax - lineMin), areaOff: max - min > 0 ? max / (max - min) : 1 }
}
