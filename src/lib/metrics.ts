import { NO } from './noName'
import { dealValue, deliveredLines, invoiceBalance, key, lowStock, stockAsOf, stockLineValue, transitLines, whInScope, VAT_RATE, type Index } from './engine'
import { stageProb } from './stages'
import { addDays, daysBetween, round2 } from './util'
import { profitLines } from '../reports/mis/profit'

const ON_SERVER = (import.meta as { env?: { VITE_SERVER?: string } }).env?.VITE_SERVER === '1'

/** Quantities of different items added up per unit of measure (review 11 Dec, problem 18): bundles, rolls, lengths and
 *  pieces are never added together into one 'units' figure. Largest first. */
export function byUnit(idx: Index, lines: { sku: string; qty: number }[]): [string, number][] {
  const m = new Map<string, number>()
  for (const l of lines) if (l.qty) { const u = idx.items.get(l.sku)?.uom ?? 'PCS'; m.set(u, round2((m.get(u) ?? 0) + l.qty)) }
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}
/** "10 ROLL · 15 PCS", at most three units and then "+2 more units". */
export function fmtByUnit(units: [string, number][], fmt: (n: number) => string = n => String(n)): string {
  if (!units.length) return '0'
  const shown = units.slice(0, 3).map(([u, q]) => `${fmt(q)} ${u}`).join(' · ')
  return units.length > 3 ? `${shown} · +${units.length - 3} more units` : shown
}

/** Sales, cost and gross profit from the posted invoice lines (credit notes taken off): the same lines as Sales Profitability.
 *  A line whose goods have not gone out has no cost yet: it counts in the sales and stays out of the margin. */
export function salesFromLines(idx: Index, from: string, to: string, branch = 'all') {
  let revenue = 0, costed = 0, cogs = 0
  const orders = new Set<string>(), byCat = new Map<string, { revenue: number; costed: number; margin: number }>()
  for (const l of profitLines(idx)) {
    if (!l.sku || l.date < from || l.date > to || (branch !== 'all' && l.branchId !== branch)) continue
    if (l.kind === 'sale') orders.add(l.invoiceId)
    const cat = idx.items.get(l.sku)?.category || NO.category, e = byCat.get(cat) ?? { revenue: 0, costed: 0, margin: 0 }
    revenue += l.net; e.revenue += l.net
    if (l.cost != null) { costed += l.net; cogs += l.cost; e.costed += l.net; e.margin += l.net - l.cost }
    byCat.set(cat, e)
  }
  return { revenue: round2(revenue), cogs: round2(cogs), margin: round2(costed - cogs), pct: costed ? (costed - cogs) / costed : 0, orders: orders.size, byCat }
}
/** Company-level figures shared by Insights and the role dashboards. Everything comes from the posted records. */
export function salesBetween(idx: Index, from: string, to: string, branch = 'all') {
  // On the server a sale is the tax invoice (a direct invoice has no sales order), with the cost its own goods posted.
  // The demo keeps reading its sales orders as before.
  if (ON_SERVER) return salesFromLines(idx, from, to, branch)
  const whs = new Set(whInScope(idx, branch, 'all').map(w => w.id))
  const cost = new Map<string, number>()
  for (const m of idx.sorted) if (m.kind === 'ISSUE') cost.set(m.refNo + '|' + m.sku, idx.movCost.get(m.id) ?? 0)
  let revenue = 0, cogs = 0, orders = 0
  const byCat = new Map<string, { revenue: number; costed: number; margin: number }>()
  const add = (sku: string, r: number, c: number) => {
    revenue += r; cogs += c
    const cat = idx.items.get(sku)?.category || NO.category; const e = byCat.get(cat) ?? { revenue: 0, costed: 0, margin: 0 }
    e.revenue += r; e.costed += r; e.margin += r - c; byCat.set(cat, e)
  }
  for (const so of idx.data.salesOrders) {
    if (!whs.has(so.wh)) continue
    const ls = deliveredLines(so).filter(l => l.date >= from && l.date <= to)
    if (ls.length) orders++
    for (const l of ls) add(l.sku, l.qty * l.price, l.qty * (cost.get(l.no + '|' + l.sku) ?? 0))
  }
  // returns reverse revenue and cost of goods in the period they come back
  for (const r of idx.data.salesReturns ?? []) {
    if (r.date < from || r.date > to || !whs.has(r.wh)) continue
    for (const l of r.lines) add(l.sku, -l.qty * l.price, -l.qty * l.cost)
  }
  return { revenue: round2(revenue), cogs: round2(cogs), margin: round2(revenue - cogs), pct: revenue ? (revenue - cogs) / revenue : 0, orders, byCat }
}
export function receivables(idx: Index, asOf: string, branch = 'all') {
  let total = 0, overdue = 0, over60 = 0
  for (const i of idx.data.invoices) {
    if (i.date > asOf || (branch !== 'all' && i.branchId !== branch)) continue
    const b = invoiceBalance(i); if (b <= 0) continue
    total += b; const late = daysBetween(i.dueDate, asOf)
    if (late > 0) overdue += b; if (late > 60) over60 += b
  }
  return { total: round2(total), overdue: round2(overdue), over60: round2(over60) }
}
/** Illustrative payables: a supplier bill is assumed on each goods receipt (incl. 5% VAT) and paid on its due date (receipt + supplier credit days). */
export function payables(idx: Index, asOf: string) {
  let total = 0, dueSoon = 0
  for (const po of idx.data.pos) for (const r of po.receipts) {
    const due = addDays(r.date, idx.suppliers.get(po.supplierId)?.creditDays ?? 30)
    if (r.date > asOf || due < asOf) continue
    const v = r.lines.reduce((s, l) => s + l.qty * (po.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0) * (1 + VAT_RATE)
    total += v; if (daysBetween(asOf, due) <= 14) dueSoon += v
  }
  return { total: round2(total), dueSoon: round2(dueSoon) }
}
export function inventory(idx: Index, asOf: string, branch = 'all') {
  const st = stockAsOf(idx, asOf); let value = 0
  for (const w of whInScope(idx, branch, 'all')) for (const it of idx.data.items) { const q = st.get(key(it.sku, w.id)) ?? 0; if (q) value += stockLineValue(idx, it.sku, q, asOf) }
  const low = lowStock(idx, new Set(whInScope(idx, branch, 'all').map(w => w.id)))
  const transit = transitLines(idx, asOf).filter(l => l.outstanding > 0 && (branch === 'all' || idx.whs.get(l.transfer.toWh)?.branchId === branch || idx.whs.get(l.transfer.fromWh)?.branchId === branch))
  return { value: round2(value), low: low.length, lowSkus: new Set(low.map(l => l.sku)).size, transitUnits: transit.reduce((s, l) => s + l.outstanding, 0),
    transitByUnit: byUnit(idx, transit.map(l => ({ sku: l.sku, qty: l.outstanding }))), transitValue: round2(transit.reduce((s, l) => s + l.value, 0)) }
}
export function pipeline(idx: Index, from: string, to: string) {
  const open = idx.data.deals.filter(d => !['Won', 'Lost'].includes(d.stage))
  const wonIn = idx.data.deals.filter(d => d.stage === 'Won' && (d.history.at(-1)?.date ?? '') >= from && (d.history.at(-1)?.date ?? '') <= to)
  const closed = idx.data.deals.filter(d => d.stage === 'Won' || d.stage === 'Lost')
  return {
    open: round2(open.reduce((s, d) => s + dealValue(d), 0)), weighted: round2(open.reduce((s, d) => s + dealValue(d) * stageProb(idx.data, d.stage), 0)), openCount: open.length,
    won: round2(wonIn.reduce((s, d) => s + dealValue(d), 0)), winRate: closed.length ? closed.filter(d => d.stage === 'Won').length / closed.length : 0,
    lateCount: open.filter(d => d.expectedClose < to).length,
  }
}
export function monthly(idx: Index, today: string, months = 6, branch = 'all') {
  const out: { name: string; from: string; to: string; revenue: number; margin: number }[] = []
  const [y, m] = today.split('-').map(Number)
  for (let i = months - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1)); const end = new Date(Date.UTC(y, m - i, 0))
    const from = dt.toISOString().slice(0, 10); const to = end.toISOString().slice(0, 10) > today ? today : end.toISOString().slice(0, 10)
    const s = salesBetween(idx, from, to, branch)
    out.push({ name: dt.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }), from, to, revenue: Math.round(s.revenue), margin: Math.round(s.margin) })
  }
  return out
}
export const change = (cur: number, prev: number) => (prev ? (cur - prev) / Math.abs(prev) : cur ? 1 : 0)
