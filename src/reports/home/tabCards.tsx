/* The headline cards of the Home tabs (dashboard ideas, 23 Dec). A figure Home already has a card for is that same card;
 * only the figures with no card before are worked out here, and only while their tab is open. */
import { AlertTriangle, CalendarClock, HandCoins, Hourglass, Percent, ScrollText, Target, Truck } from 'lucide-react'
import { t as tr, tf, tCount } from '../../lib/i18n'
import { fmtAEDShort, monthLabel } from '../../lib/util'
import { marginMeaningful } from '../mis/fmt'
import type { Card } from '../Home'
import type { Range, Scope, Totals } from './data'
import { SLOW_DAYS, USUAL_DAYS, chequesBy, collectedDue, dailyGrid, quotesBy, slowStock, supplierTimes, type TabId } from './tabFigures'

/** The cards of each tab, in order. One the role may not see is left out. */
export const TAB_KPIS: Record<Exclude<TabId, 'overview'>, string[]> = {
  sales: ['sales', 'gp', 'target', 'quotes'],
  cash: ['ar', 'collected', 'bounced', 'ap', 'cheques', 'cash'],
  stock: ['value', 'low', 'slow', 'transit', 'po', 'ontime'],
}
const whole = (v: number | null) => (v == null ? '–' : `${Math.round(v * 100)}%`)
/** Where each card leads; an entry is missing when the role may not open that screen. */
export type CardGo = Partial<Record<'gp' | 'target' | 'quotes' | 'collected' | 'cheques' | 'slow' | 'ontime', () => void>>
export function tabCards(tab: TabId, s: Scope, r: Range, sales: Totals | null, see: { stockValue: boolean; purchase: boolean }, go: CardGo): Card[] {
  const period = `${tr('Period')} · ${tr(r.label)}`, month = monthLabel(s.today.slice(0, 7)), out: Card[] = []
  if (tab === 'sales') {
    if (sales) out.push({ key: 'gp', label: 'Gross profit', value: sales.restricted ? tr('Restricted') : fmtAEDShort(sales.gp), basis: period, tone: 'teal', icon: <Percent size={18} />, onClick: go.gp,
      sub: sales.restricted ? tr('Gross profit is restricted for your role.') : sales.margin == null ? tr('gross profit not available: no posted cost yet') : marginMeaningful(sales.margin) ? `${(sales.margin * 100).toFixed(1)}% ${tr('margin')}` : tr('margin not meaningful: sales are very small') })
    const g = dailyGrid(s, USUAL_DAYS, s.today.slice(0, 7), null).total
    out.push({ key: 'target', label: 'Sales target', value: g.target ? whole(g.counted / g.target) : '–', basis: month, tone: 'blue', icon: <Target size={18} />, onClick: go.target,
      sub: g.target ? tf('{sold} sold of {target} for the month', { sold: fmtAEDShort(g.counted), target: fmtAEDShort(g.target) }) : tr('No targets set for this month') })
    const q = quotesBy(s, r, null)
    out.push({ key: 'quotes', label: 'Quotations to orders', value: whole(q.rate), basis: period, tone: 'navy', icon: <ScrollText size={18} />, onClick: go.quotes, sub: q.count ? tf('{won} of {n} became an order', { won: q.won, n: q.count }) : tr('No quotations were sent in this period.') })
  }
  if (tab === 'cash') {
    const c = collectedDue(s, 1, null).data[0], ch = chequesBy(s, r, null).rows, sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0)
    const wait = ch.slice(0, 3), n = sum(wait.map(x => x.receivedList.length)), b = ch[5]
    out.push({ key: 'collected', label: 'Collected this month', value: fmtAEDShort(c.collected), basis: month, tone: 'green', icon: <HandCoins size={18} />, onClick: go.collected, sub: tf('{due} fell or falls due this month', { due: fmtAEDShort(c.due) }) })
    out.push({ key: 'cheques', label: 'Customer cheques, next 30 days', value: fmtAEDShort(sum(wait.map(x => x.received))), basis: tr('Balance today'), tone: 'blue', icon: <CalendarClock size={18} />, onClick: go.cheques,
      sub: `${tCount(n, 'cheque', 'cheques')} · ${tf('{amount} to suppliers', { amount: fmtAEDShort(sum(wait.map(x => x.issued))) })}`, alert: false })
    out.push({ key: 'bounced', label: 'Bounced cheques', value: fmtAEDShort(b.received), basis: period, tone: b.received ? 'red' : 'navy', alert: b.received > 0, icon: <AlertTriangle size={18} />, onClick: go.cheques, sub: tCount(b.receivedList.length, 'cheque', 'cheques') })
  }
  if (tab === 'stock') {
    if (see.stockValue) {
      const x = slowStock(s, null)
      out.push({ key: 'slow', label: 'Slow-moving stock', value: fmtAEDShort(x.total), basis: tr('Balance today'), tone: x.total ? 'amber' : 'navy', icon: <Hourglass size={18} />, onClick: go.slow, sub: `${tCount(x.rows.length, 'item', 'items')} · ${tf('no sale or issue in {n} days', { n: SLOW_DAYS })}` })
    }
    if (see.purchase) {
      const x = supplierTimes(s, null)
      out.push({ key: 'ontime', label: 'Suppliers on time', value: whole(x.pct), basis: tr('Last 90 days'), tone: 'navy', icon: <Truck size={18} />, onClick: go.ontime, sub: x.orders ? tf('on time: {ok} of {n} orders', { ok: x.onTime, n: x.orders }) : tr('No purchase orders were expected in the last 90 days.') })
    }
  }
  return out
}
