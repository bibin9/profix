/* Ratings from the company's own history, no outside service. The same scoring as the server (server/src/insights.ts):
   customers out of 100 on paying on time (40), what is overdue now (25), margin against the company's average (20),
   returns (10) and buying regularly (5); grade A 80+, B 65+, C 50+, D below. Fewer than two invoices and nothing
   overdue is NEW. Suppliers use the scorecard (Procurement › Supplier Scorecards); for an item the options weigh the
   supplier's last price 50/50 with its score. */
import type { Data } from './types'
import { tf } from './i18n'
import { invoiceBalance, invoiceLines } from './engine'
import { controlsOf, lastRateTable } from './trade'
import { scorecards } from './quality'
import { addDays, daysBetween, round2, today } from './util'

export type Grade = 'A' | 'B' | 'C' | 'D' | 'NEW'
export interface CustomerRating {
  customerId: string; grade: Grade; score: number
  parts: { onTime: number; overdue: number; margin: number; returns: number; regular: number }
  invoices: number; paidOnTimePct: number | null; avgDaysLate: number | null; overdueAmount: number; oldestOverdueDays: number
  marginPct: number | null; returnsPct: number; reasons: string[]; advice: string
}
export type RiskPolicy = 'off' | 'warn' | 'block'
export const riskPolicyOf = (d: Data): RiskPolicy => controlsOf(d).customerRisk ?? 'warn'

const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))

/** The day an invoice was settled in full by receipts (undefined while open). */
function paidOn(d: Data, invId: string, total: number, credits: number) {
  const allocs = [...d.payments.filter(p => p.kind === 'receipt').flatMap(p => p.allocations.filter(a => a.docId === invId).map(a => ({ date: p.date, amount: a.amount }))),
    ...(d.contras ?? []).flatMap(c => c.invoices.filter(a => a.docId === invId).map(a => ({ date: c.date, amount: a.amount })))].sort((a, b) => a.date.localeCompare(b.date))
  let left = total - credits
  if (left <= 0.005) return undefined
  for (const a of allocs) { left -= a.amount; if (left <= 0.005) return a.date }
  return undefined
}

function companyMargin(d: Data) {
  let rev = 0, cost = 0
  for (const inv of d.invoices) for (const l of invoiceLines(d, inv)) { const it = d.items.find(i => i.sku === l.sku); if (!it) continue; rev += l.qty * l.price; cost += l.qty * it.cost }
  return rev ? (rev - cost) / rev : 0
}

export function customerRating(d: Data, customerId: string, asOf = today(), avgMargin = companyMargin(d)): CustomerRating {
  const invs = d.invoices.filter(i => i.customerId === customerId && i.date <= asOf)
  const reasons: string[] = []
  // 1. paid on time: invoices settled by receipts, against their due date
  // invoices settled by receipts against their due date, and those still unpaid past due count as late to today
  const settled = invs.map(i => ({ i, on: paidOn(d, i.id, i.total, i.credits ?? 0) })).filter(x => x.on)
  const unpaidLate = invs.filter(i => invoiceBalance(i) > 0.005 && i.dueDate < asOf)
  const lates = [...settled.map(x => Math.max(0, daysBetween(x.i.dueDate, x.on!))), ...unpaidLate.map(i => daysBetween(i.dueDate, asOf))]
  const onTimeRatio = lates.length ? lates.filter(x => x <= 0).length / lates.length : null
  const avgLate = lates.length ? round2(lates.reduce((a, b) => a + b, 0) / lates.length) : null
  const onTime = onTimeRatio === null ? 30 : Math.round(40 * clamp(onTimeRatio - (avgLate ?? 0) / 120))
  if (onTimeRatio !== null && onTimeRatio < 0.6) reasons.push(avgLate ? tf('Paid only {p}% of invoices on time, on average {n} days late.', { p: Math.round(onTimeRatio * 100), n: Math.round(avgLate) }) : tf('Paid only {p}% of invoices on time.', { p: Math.round(onTimeRatio * 100) }))
  // 2. overdue now
  const open = invs.filter(i => invoiceBalance(i) > 0.005 && i.dueDate < asOf)
  const overdueAmount = round2(open.reduce((s, i) => s + invoiceBalance(i), 0))
  const oldest = open.reduce((m, i) => Math.max(m, daysBetween(i.dueDate, asOf)), 0)
  const overdue = Math.round(25 * clamp(1 - oldest / 90))
  if (oldest > 0) reasons.push(tf(open.length > 1 ? '{n} invoices overdue now, {amt}, the oldest {d} days past due.' : '{n} invoice overdue now, {amt}, the oldest {d} days past due.', { n: open.length, amt: `AED ${overdueAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`, d: oldest }))
  // 3. margin against the company's average
  let rev = 0, cost = 0
  for (const inv of invs) for (const l of invoiceLines(d, inv)) { const it = d.items.find(x => x.sku === l.sku); if (!it) continue; rev += l.qty * l.price; cost += l.qty * it.cost }
  const m = rev ? (rev - cost) / rev : null
  const margin = m === null ? 10 : avgMargin > 0 ? Math.round(20 * clamp(m / avgMargin)) : 10
  if (m !== null && avgMargin > 0 && m < avgMargin * 0.5) reasons.push(tf("Low margin: {a}% against the company's {b}%.", { a: Math.round(m * 100), b: Math.round(avgMargin * 100) }))
  // 4. returns
  const sales = invs.reduce((s, i) => s + i.net, 0)
  const ret = (d.salesReturns ?? []).filter(r => r.customerId === customerId && r.date <= asOf).reduce((s, r) => s + r.net, 0)
  const rp = sales ? ret / sales : 0
  const returns = Math.round(10 * clamp(1 - rp / 0.2))
  if (rp > 0.1) reasons.push(tf('Returns {p}% of sales.', { p: Math.round(rp * 100) }))
  // 5. buys regularly: invoices in the last six months
  const recent = invs.filter(i => i.date >= addDays(asOf, -180)).length
  const regular = Math.round(5 * clamp(recent / 3))
  const score = onTime + overdue + margin + returns + regular
  const isNew = invs.length < 2 && oldest === 0
  const grade: Grade = isNew ? 'NEW' : score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : 'D'
  const advice = grade === 'D' ? 'High risk: take cash or an advance, or get Finance to agree before selling on credit.'
    : grade === 'C' ? 'Watch: keep to the credit limit and collect what is overdue first.'
    : grade === 'NEW' ? 'New customer: not enough history yet. Start within a small credit limit.'
    : grade === 'B' ? 'Good customer.' : 'Very good customer: pays on time.'
  return {
    customerId, grade, score, parts: { onTime, overdue, margin, returns, regular }, invoices: invs.length,
    paidOnTimePct: onTimeRatio === null ? null : Math.round(onTimeRatio * 100), avgDaysLate: avgLate, overdueAmount, oldestOverdueDays: oldest,
    marginPct: m === null ? null : Math.round(m * 1000) / 10, returnsPct: Math.round(rp * 1000) / 10, reasons, advice,
  }
}

export function customerRatings(d: Data, asOf = today()) {
  const avg = companyMargin(d)
  return d.customers.map(c => customerRating(d, c.id, asOf, avg))
}

/** Grade D under the block policy: refused unless Finance gives a reason. Grade C and D under warn: a warning. */
export function riskCheck(d: Data, customerId: string, opts: { canOverride: boolean; reason?: string }) {
  const policy = riskPolicyOf(d)
  if (policy === 'off') return { ok: true as const }
  const r = customerRating(d, customerId)
  if (r.grade !== 'C' && r.grade !== 'D') return { ok: true as const, rating: r }
  if (r.grade === 'D' && policy === 'block') {
    if (!opts.canOverride) return { ok: false as const, rating: r, message: `This customer is rated D (high risk). Only Finance can sell to them on credit. ${r.reasons[0] ?? ''}`.trim() }
    if (!opts.reason?.trim()) return { ok: false as const, rating: r, message: 'This customer is rated D (high risk). Give a reason to sell to them on credit.' }
    return { ok: true as const, rating: r, override: true }
  }
  return { ok: true as const, rating: r, warning: true }
}

/** Who to buy an item from: each supplier that has sold it, by its last price and its scorecard score, best first. */
export function supplierOptions(d: Data, sku: string) {
  const cards = new Map(scorecards(d).map(s => [s.supplierId, s]))
  const rows = lastRateTable(d, 'supplier').filter(r => r.sku === sku)
  if (!rows.length) return []
  const cheapest = Math.min(...rows.map(r => r.last.price))
  return rows.map(r => {
    const c = cards.get(r.partyId)
    const priceScore = cheapest > 0 ? clamp(1 - (r.last.price / cheapest - 1) * 5) * 100 : 100
    const rating = c?.score ?? 60
    return { supplierId: r.partyId, name: d.suppliers.find(s => s.id === r.partyId)?.name ?? r.partyId, lastPrice: r.last.price, lastDate: r.last.date, doc: r.last.doc, grade: c?.grade ?? null, rating, value: Math.round(priceScore * 0.5 + rating * 0.5) }
  }).sort((a, b) => b.value - a.value || a.lastPrice - b.lastPrice)
}

/** The best supplier for several items together: best (as supplierOptions ranks them) for the most of them, then the better
 *  value on average. Undefined when none of the items was ever bought. */
export function bestForItems(d: Data, skus: string[]) {
  const by = new Map<string, { supplierId: string; name: string; grade: string | null; items: number; value: number; options: ReturnType<typeof supplierOptions> }>()
  for (const sku of skus) {
    const o = supplierOptions(d, sku)[0]
    if (!o) continue
    const x = by.get(o.supplierId) ?? { supplierId: o.supplierId, name: o.name, grade: o.grade, items: 0, value: 0, options: [] }
    x.items++; x.value += o.value; x.options.push(o)
    by.set(o.supplierId, x)
  }
  return [...by.values()].sort((a, b) => b.items - a.items || b.value / b.items - a.value / a.items)[0]
}
