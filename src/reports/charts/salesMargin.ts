/* Sales and gross margin by month (four charts, 12 Dec): the figures behind the Home chart of the last six months.
 * Net sales, cost and gross profit come from the invoice-line profit facts that Home, Executive MIS and Profitability use
 * (home/data.ts salesIn and totals, built on mis/profit.ts), so a month here equals that month in Profitability: net of
 * VAT, in the company's base currency, and a line with no posted cost is kept out of the margin, not counted at zero cost. */
import { addDays, monthLabel, round2 } from '../../lib/util'
import { marginMeaningful } from '../mis/fmt'
import { monthsBetween } from '../mis/profit'
import { salesIn, totals, type Scope } from '../home/data'
import type { ProfitLine } from '../mis/profit'

export interface MarginMonth { month: string; name: string; net: number; costedNet: number; cost: number; gp: number | null; margin: number | null; uncostedNet: number; invoices: number }
/** The last `n` calendar months to the month of `s.today` (this month included, so far), one point each. Gross margin is
 *  gross profit ÷ costed net sales of that month; a month with no posted cost has no margin (null, not zero), and a margin
 *  too large to mean anything (tiny sales) is also left out. `only` narrows the lines (a selection made on Home). */
export function salesMarginMonths(s: Scope, n = 6, only?: (lines: ProfitLine[]) => ProfitLine[]): MarginMonth[] {
  const end = s.today.slice(0, 7)
  const first = monthsBetween(`${addDays(`${end}-01`, -31 * (n - 1)).slice(0, 7)}-01`, s.today).slice(-n)
  const all = salesIn(s, `${first[0]}-01`, s.today)
  const lines = only ? only(all) : all
  const by = new Map<string, typeof lines>()
  for (const l of lines) { const a = by.get(l.month); if (a) a.push(l); else by.set(l.month, [l]) }
  return first.map(m => {
    const t = totals(by.get(m) ?? [])
    const costed = t.costedNet > 0.005 || t.cost > 0.005
    return { month: m, name: monthLabel(m), net: t.net, costedNet: t.costedNet, cost: t.cost, gp: costed ? t.gp : null,
      margin: costed && marginMeaningful(t.margin) ? t.margin : null, uncostedNet: t.uncostedNet, invoices: t.invoices }
  })
}
/** The whole window's figures, from the same facts (the margin is of the totals, never an average of monthly margins). */
export function salesMarginTotal(rows: MarginMonth[]) {
  const net = round2(rows.reduce((a, r) => a + r.net, 0)), costedNet = round2(rows.reduce((a, r) => a + r.costedNet, 0))
  const gp = round2(rows.reduce((a, r) => a + (r.gp ?? 0), 0))
  const margin = costedNet > 0.005 ? gp / costedNet : null
  return { net, costedNet, gp, margin: marginMeaningful(margin) ? margin : null }
}

