/* The dates a calendar is drawn with: weeks start on Monday. */
import { addDays } from './util'

/** Monday is 0. */
export const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7
export const weekStart = (iso: string) => addDays(iso, -weekday(iso))
/** The whole weeks a month is drawn with. */
export function monthDays(iso: string): string[] {
  const first = `${iso.slice(0, 7)}-01`, start = weekStart(first)
  const [y, m] = iso.split('-').map(Number), last = `${iso.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
  const out: string[] = []
  for (let d = start; d <= last || weekday(d) !== 0; d = addDays(d, 1)) out.push(d)
  return out
}
/** The same day `n` months on, or that month's last day when it is shorter. */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}
type Box = { left: number; right: number; top: number; bottom: number }
type Size = { width: number; height: number }
/** Where a calendar stands for its date box: under it, above it when there is no room under it, and never past an edge of the window. */
export function popPlace(box: Box, pop: Size, win: Size, rtl = false, gap = 6, edge = 8): { left: number; top: number } {
  const under = box.bottom + gap, over = box.top - gap - pop.height
  const top = under + pop.height <= win.height - edge ? under : over >= edge ? over : Math.max(edge, win.height - edge - pop.height)
  const left = Math.max(edge, Math.min(rtl ? box.right - pop.width : box.left, win.width - edge - pop.width))
  return { left: Math.round(left), top: Math.round(top) }
}
