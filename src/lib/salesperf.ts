/* Sales performance for a trading company: monthly targets per salesman, who sold the most, which area and which
   customer type the revenue came from, what each type of customer bought, and how the customer base is moving
   (new, returning, slipping away). Every figure is net sales before VAT from the invoices, group-company sales left
   out, so it agrees with Salesman Reports and the Sales Reports screen. */
import { NO } from './noName'
import type { Data, Invoice, Party } from './types'
import { PostingError, invoiceLines, type Index } from './engine'
import { audit } from './approvals'
import { UNTAGGED, invoiceProfit, salesmenOf } from './trade'
import { addDays, daysBetween, round2, today } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/* ================= targets ================= */
/** A target for one salesman for one month, AED before VAT. Months without one use the salesman's standing monthly target. */
export interface SalesmanTarget { salesmanId: string; month: string; amount: number }

export const monthOf = (iso: string) => iso.slice(0, 7)
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
export function addMonths(month: string, n: number) {
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) - 1 + n
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12
  return `${yy}-${String(mm + 1).padStart(2, '0')}`
}
export const monthLabel = (month: string) => new Date(month + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })

export function targetOf(d: Data, salesmanId: string, month: string) {
  const t = (d.salesmanTargets ?? []).find(x => x.salesmanId === salesmanId && x.month === month)
  return t ? t.amount : salesmenOf(d).find(s => s.id === salesmanId)?.target ?? 0
}
/** Set one salesman's target for a month (blank month keeps the standing target). */
export function setSalesmanTarget(d: Data, salesmanId: string, month: string, amount: number, by: string) {
  const s = salesmenOf(d).find(x => x.id === salesmanId) ?? fail('Choose a salesman from the list.')
  if (!/^\d{4}-\d{2}$/.test(month)) fail('Choose a month.')
  if (!(amount >= 0) || !isFinite(amount)) fail('A target must be zero or more.')
  const list = (d.salesmanTargets ??= [])
  const ex = list.find(x => x.salesmanId === salesmanId && x.month === month)
  const was = targetOf(d, salesmanId, month)
  if (ex) ex.amount = round2(amount); else list.push({ salesmanId, month, amount: round2(amount) })
  audit(d, by, `smt-${salesmanId}-${month}`, `${s.code} ${month}`, 'Sales target set', `${s.name}: AED ${round2(was).toFixed(2)} → AED ${round2(amount).toFixed(2)}`)
}
/** Copy every salesman's target for one month to the months given, raised (or cut) by a percentage. */
export function copyTargets(d: Data, from: string, months: string[], upliftPct: number, by: string) {
  if (!months.length) fail('Choose at least one month to copy to.')
  if (!isFinite(upliftPct) || upliftPct < -90 || upliftPct > 500) fail('The change must be between -90% and +500%.')
  let n = 0
  for (const s of salesmenOf(d).filter(x => x.active)) {
    const base = targetOf(d, s.id, from)
    for (const m of months) { setSalesmanTarget(d, s.id, m, Math.round(base * (1 + upliftPct / 100) / 1000) * 1000, by); n++ }
  }
  return n
}

/* ================= the sales facts every report is built from ================= */
const UAE = new Set(['Dubai', 'Abu Dhabi', 'Al Ain', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Fujairah', 'Umm Al Quwain', 'Jebel Ali'])
/** Region a customer sits in: the emirate (Abu Dhabi includes Al Ain), the Northern Emirates, or GCC and export. */
export function regionOf(c?: Pick<Party, 'city' | 'country'>) {
  if (!c) return 'Counter sales'
  if (c.country && c.country !== 'AE') return 'GCC & export'
  if (c.city === 'Dubai' || c.city === 'Jebel Ali') return 'Dubai'
  if (c.city === 'Abu Dhabi' || c.city === 'Al Ain') return 'Abu Dhabi'
  if (UAE.has(c.city)) return 'Northern Emirates'
  return c.city ? 'GCC & export' : NO.region
}
export const areaOf = (c?: Pick<Party, 'city' | 'area'>) => c ? (c.area ? `${c.area}, ${c.city}` : c.city || NO.area) : 'Counter sales'

export interface Fact {
  invoiceId: string; no: string; date: string; month: string
  salesmanId: string; salesman: string; salesmanArea: string
  customerId: string; customer: string; region: string; area: string; city: string
  category: string; customerType: string; slab: string
  /** cost and margin cover `costedNet` only: the part of the net sales whose cost is known (never 100% on goods not issued) */
  net: number; costedNet: number; cost: number; margin: number; total: number; paid: number
}
/** Customers' sales tagged with salesman, region, area, category and type. Group-company invoices are left out. */
export function salesFacts(idx: Index, from?: string, to?: string, branch = 'all'): Fact[] {
  const d = idx.data, profit = invoiceProfit(idx)
  const sm = new Map(salesmenOf(d).map(s => [s.id, s]))
  return d.invoices.filter(i => !i.interco && !i.opening && (!from || i.date >= from) && (!to || i.date <= to) && (branch === 'all' || i.branchId === branch)).map(i => {
    const c = idx.customers.get(i.customerId); const s = sm.get(i.salesmanId ?? '')
    const { costedNet, cost, margin } = profit(i)
    return { invoiceId: i.id, no: i.no, date: i.date, month: monthOf(i.date), salesmanId: s?.id ?? UNTAGGED, salesman: s?.name ?? (i.posShiftId ? 'Counter (POS)' : NO.salesman), salesmanArea: s?.area ?? '',
      customerId: i.customerId, customer: c?.name ?? 'Walk-in customer', region: regionOf(c), area: areaOf(c), city: c?.city ?? '',
      category: c?.category || NO.businessType, customerType: c?.customerType || NO.customerType, slab: c?.slab || NO.slab,
      net: i.net, costedNet, cost, margin, total: i.total, paid: i.paid }
  })
}

const sum = <T,>(xs: T[], f: (x: T) => number) => round2(xs.reduce((s, x) => s + f(x), 0))
/** Gross margin on the sales that carry a cost; null when there are sales but none is costed yet. */
const grossOf = (fs: Fact[]) => { const net = sum(fs, f => f.net), base = sum(fs, f => f.costedNet), gp = sum(fs, f => f.margin); return { margin: net && !base ? null : gp, marginPct: base ? gp / base : net ? null : 0 } }
const groupBy = <T,>(xs: T[], k: (x: T) => string) => { const m = new Map<string, T[]>(); for (const x of xs) { const key = k(x); const a = m.get(key); if (a) a.push(x); else m.set(key, [x]) } return m }
/** The period of the same length just before [from, to]. */
export function previousPeriod(from: string, to: string) { const days = daysBetween(from, to) + 1; const pTo = addDays(from, -1); return { from: addDays(pTo, -(days - 1)), to: pTo } }
export const growth = (cur: number, prev: number) => prev > 0 ? (cur - prev) / prev : cur > 0 ? null : 0

/** A salesman's target for any period: each month's target, pro rata for part months. */
export function targetForPeriod(d: Data, salesmanId: string, from: string, to: string) {
  let t = 0
  for (let m = monthOf(from); m <= monthOf(to); m = addMonths(m, 1)) {
    const a = m === monthOf(from) ? from : `${m}-01`, b = m === monthOf(to) ? to : `${m}-${daysInMonth(m)}`
    t += targetOf(d, salesmanId, m) * (daysBetween(a, b) + 1) / daysInMonth(m)
  }
  return round2(t)
}

/* ================= this month against target ================= */
export type Pace = 'Achieved' | 'On track' | 'Behind' | 'At risk' | 'Closed'
export interface TargetRow { id: string; code: string; name: string; area: string; target: number; actual: number; pct: number | null; gap: number; forecast: number; forecastPct: number | null; perDay: number; pace: Pace; invoices: number }
/** Each active salesman's month: target, sold so far, the forecast at today's pace and what is needed per day to close the gap. */
export function monthTargets(idx: Index, month: string, asOf = today(), branch = 'all'): TargetRow[] {
  const d = idx.data
  const start = `${month}-01`, end = `${month}-${daysInMonth(month)}`
  const facts = salesFacts(idx, start, end, branch)
  const past = end < asOf, future = start > asOf
  const elapsed = past ? daysInMonth(month) : future ? 0 : daysBetween(start, asOf) + 1
  const left = daysInMonth(month) - elapsed
  return salesmenOf(d).filter(s => s.active || facts.some(f => f.salesmanId === s.id)).map(s => {
    const mine = facts.filter(f => f.salesmanId === s.id)
    const target = targetOf(d, s.id, month), actual = sum(mine, f => f.net)
    const forecast = past ? actual : elapsed ? round2(actual / elapsed * daysInMonth(month)) : 0
    const gap = round2(Math.max(0, target - actual))
    const pct = target ? actual / target : null, forecastPct = target ? forecast / target : null
    const pace: Pace = target && actual >= target ? 'Achieved' : past ? 'Closed' : forecastPct == null || forecastPct >= 1 ? 'On track' : forecastPct >= 0.8 ? 'Behind' : 'At risk'
    return { id: s.id, code: s.code, name: s.name, area: s.area, target, actual, pct, gap, forecast, forecastPct, perDay: left > 0 ? round2(gap / left) : 0, pace, invoices: mine.length }
  }).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))
}
/** Target and achievement per salesman per month, for the trend and the target grid. */
export function targetHistory(idx: Index, months: string[], branch = 'all') {
  const facts = salesFacts(idx, `${months[0]}-01`, `${months.at(-1)}-${daysInMonth(months.at(-1)!)}`, branch)
  return salesmenOf(idx.data).filter(s => s.active).map(s => ({ id: s.id, name: s.name, area: s.area, standing: s.target,
    months: months.map(m => { const actual = sum(facts.filter(f => f.salesmanId === s.id && f.month === m), f => f.net); const target = targetOf(idx.data, s.id, m); return { month: m, target, actual, pct: target ? actual / target : null } }) }))
}

/* ================= leaderboard ================= */
export interface LeaderRow { id: string; rank: number; name: string; area: string; net: number; prev: number; growth: number | null; margin: number | null; marginPct: number | null; invoices: number; customers: number; newCustomers: number; avgInvoice: number; collectedPct: number; target: number; achieved: number | null; share: number }
/** Who brought in the most, with growth on the previous period, margin, new customers won, collections and target. */
export function leaderboard(idx: Index, from: string, to: string, branch = 'all'): LeaderRow[] {
  const d = idx.data
  const cur = salesFacts(idx, from, to, branch), p = previousPeriod(from, to), prev = salesFacts(idx, p.from, p.to, branch)
  const first = firstSale(idx)
  const total = sum(cur, f => f.net)
  const ids = new Set([...cur.map(f => f.salesmanId), ...salesmenOf(d).filter(s => s.active).map(s => s.id)])
  const rows = [...ids].map(id => {
    const s = salesmenOf(d).find(x => x.id === id)
    const mine = cur.filter(f => f.salesmanId === id), net = sum(mine, f => f.net), pr = sum(prev.filter(f => f.salesmanId === id), f => f.net)
    const tot = sum(mine, f => f.total), paid = sum(mine, f => f.paid)
    const custs = new Set(mine.map(f => f.customerId))
    const fresh = [...custs].filter(c => { const fs = first.get(c); return fs && fs.date >= from && fs.date <= to && fs.salesmanId === id }).length
    const target = s ? targetForPeriod(d, id, from, to) : 0
    return { id, rank: 0, name: s?.name ?? mine[0]?.salesman ?? NO.salesman, area: s?.area ?? '', net, prev: pr, growth: growth(net, pr), ...grossOf(mine), invoices: mine.length, customers: custs.size, newCustomers: fresh,
      avgInvoice: mine.length ? round2(net / mine.length) : 0, collectedPct: tot ? paid / tot : 0, target, achieved: target ? net / target : null, share: total ? net / total : 0 }
  }).filter(r => r.net || r.target).sort((a, b) => b.net - a.net)
  rows.forEach((r, i) => { r.rank = i + 1 })
  return rows
}
/** The award cards on top of the leaderboard: most sales, best margin, most new customers, best target achievement. */
export function stars(rows: LeaderRow[]) {
  const real = rows.filter(r => r.id !== UNTAGGED && r.net > 0)
  const bestOf = (rs: LeaderRow[], f: (r: LeaderRow) => number) => rs.length ? [...rs].sort((a, b) => f(b) - f(a))[0] : undefined
  const best = (f: (r: LeaderRow) => number) => bestOf(real, f)
  return { top: best(r => r.net), margin: bestOf(real.filter(r => r.marginPct != null), r => r.marginPct!), hunter: best(r => r.newCustomers), target: best(r => r.achieved ?? -1), growth: best(r => r.growth ?? -1) }
}

/* ================= by region and area ================= */
export interface AreaRow { key: string; region: string; net: number; prev: number; growth: number | null; share: number; customers: number; invoices: number; margin: number | null; marginPct: number | null; top: string; topNet: number; topShare: number; salesmen: Record<string, number> }
/** Revenue by region or by area, the salesman who brought most in each, and the split by salesman. */
export function byArea(idx: Index, from: string, to: string, level: 'region' | 'area' = 'region', branch = 'all'): AreaRow[] {
  const cur = salesFacts(idx, from, to, branch), p = previousPeriod(from, to), prev = salesFacts(idx, p.from, p.to, branch)
  const total = sum(cur, f => f.net)
  const k = (f: Fact) => level === 'region' ? f.region : f.area
  const prevBy = groupBy(prev, k)
  return [...groupBy(cur, k)].map(([key, fs]) => {
    const net = sum(fs, f => f.net), pr = sum(prevBy.get(key) ?? [], f => f.net)
    const salesmen = Object.fromEntries([...groupBy(fs, f => f.salesman)].map(([n, x]) => [n, sum(x, f => f.net)]))
    const [top, topNet] = Object.entries(salesmen).sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
    return { key, region: fs[0].region, net, prev: pr, growth: growth(net, pr), share: total ? net / total : 0, customers: new Set(fs.map(f => f.customerId)).size, invoices: fs.length, ...grossOf(fs), top, topNet, topShare: net ? topNet / net : 0, salesmen }
  }).sort((a, b) => b.net - a.net)
}

/* ================= by business type and customer type ================= */
/** The business types a trader's customers usually fall into; a company can type in its own as well. */
export const BUSINESS_TYPES = ['Contractor', 'Interior fit-out', 'Facility management', 'Hospitality', 'Education', 'Healthcare', 'Industrial', 'Retail & malls', 'Distributor', 'Government', 'Real estate developer', 'Walk-in'] as const
export type CustomerDim = 'customerType' | 'category' | 'slab' | 'region'
export const CUSTOMER_DIMS: { id: CustomerDim; label: string }[] = [{ id: 'category', label: 'Business type' }, { id: 'customerType', label: 'Customer type' }, { id: 'slab', label: 'Customer slab (ABC)' }, { id: 'region', label: 'Region' }]
export interface SegmentRow { key: string; net: number; prev: number; growth: number | null; share: number; customers: number; perCustomer: number; invoices: number; marginPct: number | null; topCategory: string; topItem: string; topSalesman: string }
/** Revenue per customer type (or segment, slab, region): how many customers, spend per customer, margin, and what they buy most. */
export function bySegment(idx: Index, from: string, to: string, dim: CustomerDim, branch = 'all'): SegmentRow[] {
  const cur = salesFacts(idx, from, to, branch), p = previousPeriod(from, to), prev = salesFacts(idx, p.from, p.to, branch)
  const total = sum(cur, f => f.net), prevBy = groupBy(prev, f => f[dim])
  const lines = factLines(idx, cur)
  return [...groupBy(cur, f => f[dim])].map(([key, fs]) => {
    const net = sum(fs, f => f.net), pr = sum(prevBy.get(key) ?? [], f => f.net), customers = new Set(fs.map(f => f.customerId)).size
    const ls = lines.filter(l => l.fact[dim] === key)
    const topOf = (k: (l: typeof ls[number]) => string) => [...groupBy(ls, k)].map(([n, x]) => [n, sum(x, l => l.amount)] as const).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    const topSalesman = [...groupBy(fs, f => f.salesman)].map(([n, x]) => [n, sum(x, f => f.net)] as const).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
    return { key, net, prev: pr, growth: growth(net, pr), share: total ? net / total : 0, customers, perCustomer: customers ? round2(net / customers) : 0, invoices: fs.length, marginPct: grossOf(fs).marginPct, topCategory: topOf(l => l.category), topItem: topOf(l => l.item), topSalesman }
  }).sort((a, b) => b.net - a.net)
}
/** Invoice lines with the item's category and name, for "what did each type of customer buy". */
export function factLines(idx: Index, facts: Fact[]) {
  const byId = new Map(idx.data.invoices.map(i => [i.id, i] as [string, Invoice]))
  return facts.flatMap(fact => invoiceLines(idx.data, byId.get(fact.invoiceId)!).map(l => { const it = idx.items.get(l.sku); return { fact, sku: l.sku, item: it?.name ?? l.sku, category: it?.category || NO.category, brand: it?.brand ?? '', qty: l.qty, amount: round2(l.qty * l.price) } }))
}
/** Rows by customer dimension, columns by item category: what was sold to which kind of customer. */
export function segmentMatrix(idx: Index, from: string, to: string, dim: CustomerDim, col: 'category' | 'brand' | 'item' = 'category', branch = 'all', maxCols = 8) {
  const lines = factLines(idx, salesFacts(idx, from, to, branch))
  const ranked = [...groupBy(lines, l => l[col] || NO[col])].map(([k, x]) => [k, sum(x, l => l.amount)] as const).sort((a, b) => b[1] - a[1]).map(([k]) => k)
  // the biggest columns, the rest together as Other
  const keep = new Set(ranked.length > maxCols ? ranked.slice(0, maxCols - 1) : ranked)
  const colOf = (l: { category: string; brand: string; item: string }) => keep.has(l[col] || NO[col]) ? l[col] || NO[col] : 'All other'
  const cols = ranked.length > maxCols ? [...keep, 'All other'] : ranked
  const rows = [...groupBy(lines, l => l.fact[dim])].map(([key, ls]) => {
    const cells = Object.fromEntries(cols.map(c => [c, sum(ls.filter(l => colOf(l) === c), l => l.amount)]))
    return { key, cells, total: sum(ls, l => l.amount) }
  }).sort((a, b) => b.total - a.total)
  return { cols, rows }
}

/* ================= customer base ================= */
export type CustomerStatus = 'New' | 'Returning' | 'Slipping' | 'Dormant'
export interface BaseRow { id: string; name: string; code: string; region: string; area: string; customerType: string; category: string; salesman: string; first: string; last: string; daysSince: number; net: number; prev: number; lifetime: number; invoices: number; status: CustomerStatus; abc: 'A' | 'B' | 'C' | '' }
/** Each customer's first sale (and who made it). */
export function firstSale(idx: Index) {
  const out = new Map<string, { date: string; salesmanId: string }>()
  for (const i of [...idx.data.invoices].filter(i => !i.interco && !i.opening).sort((a, b) => a.date.localeCompare(b.date))) if (!out.has(i.customerId)) out.set(i.customerId, { date: i.date, salesmanId: i.salesmanId ?? UNTAGGED })
  return out
}
/** Every customer who has ever bought: new this period, returning, slipping (bought last period, not this one) or dormant;
 *  ABC class on this period's sales (A = the customers making the first 80% of revenue, B the next 15%, C the rest). */
export function customerBase(idx: Index, from: string, to: string, branch = 'all'): BaseRow[] {
  const all = salesFacts(idx, undefined, to, branch), p = previousPeriod(from, to)
  const rows: BaseRow[] = [...groupBy(all, f => f.customerId)].filter(([id]) => id !== 'c-walkin').map(([id, fs]) => {
    fs.sort((a, b) => a.date.localeCompare(b.date))
    const inP = fs.filter(f => f.date >= from), inPrev = fs.filter(f => f.date >= p.from && f.date <= p.to)
    const c = idx.customers.get(id)
    const first = fs[0].date, last = fs.at(-1)!.date
    const status: CustomerStatus = first >= from ? 'New' : inP.length ? 'Returning' : inPrev.length ? 'Slipping' : 'Dormant'
    return { id, name: fs[0].customer, code: c?.code ?? '', region: fs[0].region, area: fs[0].area, customerType: fs[0].customerType, category: fs[0].category, salesman: fs.at(-1)!.salesman,
      first, last, daysSince: daysBetween(last, to), net: sum(inP, f => f.net), prev: sum(inPrev, f => f.net), lifetime: sum(fs, f => f.net), invoices: inP.length, status, abc: '' as const }
  }).sort((a, b) => b.net - a.net || b.lifetime - a.lifetime)
  const total = sum(rows, r => r.net); let run = 0
  for (const r of rows) { if (!r.net) continue; const before = run; run += r.net; r.abc = before < total * 0.8 ? 'A' : before < total * 0.95 ? 'B' : 'C' }
  return rows
}
export function baseSummary(rows: BaseRow[]) {
  const active = rows.filter(r => r.net > 0), prevActive = rows.filter(r => r.prev > 0)
  const kept = prevActive.filter(r => r.net > 0).length
  const total = sum(active, r => r.net)
  const top = active.slice(0, Math.max(1, Math.ceil(active.length * 0.2)))
  return { customers: rows.length, active: active.length, fresh: rows.filter(r => r.status === 'New').length, slipping: rows.filter(r => r.status === 'Slipping').length, dormant: rows.filter(r => r.status === 'Dormant').length,
    retention: prevActive.length ? kept / prevActive.length : null, topShare: total ? sum(top, r => r.net) / total : 0, topCount: top.length, perCustomer: active.length ? round2(total / active.length) : 0,
    newRevenue: sum(rows.filter(r => r.status === 'New'), r => r.net), atRisk: sum(rows.filter(r => r.status === 'Slipping'), r => r.prev) }
}
