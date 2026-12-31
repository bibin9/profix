/* Profitability facts and helpers for the MIS reports.
 *
 * One fact per invoiced line (and one negative fact per returned line), built only from posted records:
 * - Net sales: the line's net amount after line discount, excluding VAT, in the company's base currency (foreign-currency documents are
 *   already held in the base currency at their own rate, so nothing is converted again here).
 * - Cost: the cost the stock issue actually posted for the goods on that invoice (its delivery note, or the invoice
 *   itself when it took the goods out), at the moving average (or FIFO) cost the books used at that moment.
 *   Returns use the cost the credit note put back. Nothing falls back to the current purchase price or the item's
 *   standard cost: a stock line with no posted issue yet is "not costed yet" and kept out of the margin.
 * - Gross profit = net sales − recognised cost of goods sold. Gross margin % = gross profit ÷ net sales.
 *   Markup % = gross profit ÷ cost. Ratios are weighted totals, never averages of row percentages.
 */
import { NO } from '../../lib/noName'
import type { Index } from '../../lib/engine'
import { deliveriesOf, invoiceLines } from '../../lib/engine'
import { areaOf, regionOf } from '../../lib/salesperf'
import { addDays, currencyCode, daysBetween, round2 } from '../../lib/util'
import { t } from '../../lib/i18n'
import { costRestricted, postedUnitCost } from '../../lib/costAccess'

export type CostStatus = 'posted' | 'return' | 'no-stock' | 'pending' | 'partial' | 'restricted'
export interface ProfitLine {
  id: string; kind: 'sale' | 'return'; date: string; month: string
  invoiceId: string; invoice: string; doc: string
  /** 15 Dec: the sales order a line bills, on an invoice over several orders */
  soId?: string
  customerId: string; customer: string; customerType: string; businessType: string; slab: string; region: string; area: string
  salesmanId: string; salesman: string; branchId: string; branch: string; warehouse: string; channel: string
  sku: string; item: string; category: string; group: string; brand: string; division: string; department: string; template: string
  qty: number; list: number; discount: number; net: number
  /** Recognised cost of goods sold; null when the line has not been costed yet. */
  cost: number | null; gp: number | null; status: CostStatus; currency: string
}

/** Row names the report makes itself ("No category", the sales channels, the regions) are said in the screen's language (round 6,
 *  Arabic report pages); names from the books (items, customers, warehouses) stay exactly as entered. A pair of names joined
 *  with " › " is read part by part. */
export const SYSTEM_ROWS: readonly string[] = [...Object.values(NO), 'Not set', 'Not assigned', 'Not a variant', 'Walk-in customer', 'Services', 'Point of sale', 'Direct invoice',
  'Project billing', 'Service call', 'Counter sales', 'GCC & export', 'Dubai', 'Abu Dhabi', 'Northern Emirates']
/** The key of lines without an item (labour, call-out charges); every other field has its own words (lib/noName). */
export const NO_KEY = 'Not set'
const SYSTEM_ROW_SET = new Set(SYSTEM_ROWS)
export const sysLabel = (s: string): string => s.split(' › ').map(p => (SYSTEM_ROW_SET.has(p) ? t(p) : p)).join(' › ')

export const STATUS_LABEL: Record<CostStatus, string> = {
  posted: 'Cost posted at delivery', return: 'Cost put back by the credit note', 'no-stock': 'Service or non-stock: no stock cost',
  pending: 'Not costed yet: goods not issued', partial: 'Part costed: some goods not issued yet',
  restricted: 'Restricted: cost is not shown for your role',
}

const month = (d: string) => d.slice(0, 7)

const factsKept = new WeakMap<Index, readonly ProfitLine[]>()
/** Every profit fact in the books, worked out once for the books as they stand: Home, dashboards and reports share it.
 *  Each caller gets its own list of the same lines, so one may sort its list without moving another's. */
export function profitLines(idx: Index): ProfitLine[] {
  let f = factsKept.get(idx)
  if (!f) { f = makeProfitLines(idx); factsKept.set(idx, f) }
  return [...f]
}
function makeProfitLines(idx: Index): ProfitLine[] {
  const d = idx.data
  // the role may not see cost: the server sent none, so no line has a cost, a gross profit or a margin (not zero)
  const hidden = costRestricted(d)
  // stock issues by every key a sale can carry: document id, document number and posting reference
  const issues = new Map<string, string[]>()
  const mov = new Map<string, { sku: string; qty: number; cost: number }>()
  for (const m of idx.sorted) {
    if (m.kind !== 'ISSUE' || m.qty >= 0) continue
    // the cost the issue posted, a posted zero included (free goods stay at zero); the books' own average only for a
    // movement that carries no posted cost (the browser demo)
    const unit = postedUnitCost(m as { unitCost?: number | null; srvId?: number }, () => idx.movCost.get(m.id) ?? 0)
    mov.set(m.id, { sku: m.sku, qty: -m.qty, cost: -m.qty * unit })
    for (const k of new Set([m.docId, m.docNo, m.refNo].filter(Boolean))) { const a = issues.get(k) ?? []; a.push(m.id); issues.set(k, a) }
  }
  // deliveries that belong to an invoice (sales order flow)
  const delKeys = new Map<string, string[]>()
  for (const so of d.salesOrders) {
    const ds = [...deliveriesOf(so), ...((so as { serverDeliveries?: { invoiceId: string; event: { id: string; no: string } }[] }).serverDeliveries ?? [])]
    for (const x of ds) {
      const inv = x.invoiceId || (so as { invoiceId?: string }).invoiceId
      if (!inv) continue
      const a = delKeys.get(inv) ?? []; a.push(x.event.id, x.event.no); delKeys.set(inv, a)
    }
  }
  const sm = new Map((d.salesmen ?? []).map(s => [s.id, s]))
  const pos = new Set((d.posSales ?? []).map(p => p.invoiceId))
  const soById = new Map(d.salesOrders.map(s => [s.id, s]))
  const out: ProfitLine[] = []
  const invById = new Map(d.invoices.map(i => [i.id, i]))
  const head = (invId: string) => invById.get(invId)
  const party = (customerId: string) => {
    const c = idx.customers.get(customerId) as (ReturnType<typeof idx.customers.get> & { customerType?: string; category?: string; slab?: string; country?: string }) | undefined
    return { customer: c?.name ?? 'Walk-in customer', customerType: c?.customerType || NO.customerType, businessType: c?.category || NO.businessType, slab: c?.slab || NO.slab, region: regionOf(c), area: areaOf(c) || NO.area }
  }
  const itemAttrs = (sku: string, name?: string) => {
    const it = idx.items.get(sku)
    return { item: it?.name ?? name ?? sku, category: it?.category || NO.category, group: it?.group || NO.group, brand: it?.brand || NO.brand, division: it?.division || NO.division, department: it?.department || NO.department, template: it?.variantOf ? (idx.items.get(it.variantOf)?.name ?? it.variantOf) : '' }
  }
  const channelOf = (inv: { id: string; posShiftId?: string; projectId?: string; serviceId?: string }) =>
    pos.has(inv.id) || inv.posShiftId ? 'Point of sale' : inv.projectId ? 'Project billing' : inv.serviceId ? 'Service call' : 'Direct invoice'

  for (const inv of d.invoices) {
    if (inv.opening) continue // balances brought in from the old books: not a sale in these books
    const so = inv.soId ? soById.get(inv.soId) : undefined
    const keys = [inv.id, inv.no, inv.deliveryNo ?? '', ...(inv.issueDocs ?? []), ...(delKeys.get(inv.id) ?? [])].filter(Boolean)
    const ids = new Set(keys.flatMap(k => issues.get(k) ?? []))
    const bySku = new Map<string, { qty: number; cost: number }>()
    for (const id of ids) { const m = mov.get(id)!; const e = bySku.get(m.sku) ?? { qty: 0, cost: 0 }; e.qty += m.qty; e.cost += m.cost; bySku.set(m.sku, e) }
    const p = party(inv.customerId)
    const s = sm.get(inv.salesmanId ?? '')
    const base = { invoiceId: inv.id, invoice: inv.no, doc: inv.no, date: inv.date, month: month(inv.date), customerId: inv.customerId, ...p,
      salesmanId: inv.salesmanId ?? '', salesman: s?.name ?? NO.salesman, branchId: inv.branchId, branch: idx.branches.get(inv.branchId)?.name ?? NO.branch,
      warehouse: so ? idx.whs.get(so.wh)?.name ?? NO.warehouse : NO.warehouse, channel: channelOf(inv), currency: inv.fx?.currency ?? currencyCode() }
    const lines = invoiceLines(d, inv)
    lines.forEach((l, n) => {
      const it = idx.items.get(l.sku) as (ReturnType<typeof idx.items.get> & { kind?: string }) | undefined
      const net = round2(l.qty * l.price)
      const list = round2(l.qty * ((l as { list?: number }).list ?? l.price))
      const pool = bySku.get(l.sku)
      let cost: number | null = null, status: CostStatus
      if (hidden) status = 'restricted'
      else if (it?.kind === 'service' || it?.kind === 'nonstock') { cost = 0; status = 'no-stock' }
      else if (pool && pool.qty > 0.0001) {
        const take = Math.min(l.qty, pool.qty), unit = pool.cost / pool.qty
        cost = round2(take * unit); pool.qty -= take; pool.cost -= take * unit
        status = take < l.qty - 0.0001 ? 'partial' : 'posted'
        if (status === 'partial') cost = null
      } else status = 'pending'
      out.push({ id: `${inv.id}#${n}`, kind: 'sale', ...base, ...(inv.soIds?.length ? { soId: (l as { soId?: string }).soId || inv.soId } : {}), sku: l.sku, ...itemAttrs(l.sku), qty: l.qty, list, discount: round2(list - net), net, cost, gp: cost == null ? null : round2(net - cost), status })
    })
    // project and service-call invoices: lines without an item (labour, stages, call-out charges)
    if (!lines.length) (inv.serviceLines ?? []).forEach((l, n) => {
      const net = round2(l.qty * l.price)
      out.push({ id: `${inv.id}#s${n}`, kind: 'sale', ...base, sku: '', item: l.description, category: 'Services', group: 'Services', brand: NO.brand, division: NO.division, department: NO.department, template: '',
        qty: l.qty, list: net, discount: 0, net, ...(hidden ? { cost: null, gp: null, status: 'restricted' as const } : { cost: 0, gp: net, status: 'no-stock' as const }) })
    })
  }
  for (const r of d.salesReturns ?? []) {
    const inv = head(r.invoiceId)
    const p = party(r.customerId)
    const s = sm.get(inv?.salesmanId ?? '')
    r.lines.forEach((l, n) => {
      const it = idx.items.get(l.sku) as (ReturnType<typeof idx.items.get> & { kind?: string }) | undefined
      // the cost the credit note put back, a posted zero included
      const net = round2(-l.qty * l.price), cost = round2(-l.qty * (l.cost ?? 0)), svc = it?.kind === 'service' || it?.kind === 'nonstock'
      out.push({ id: `${r.id}#${n}`, kind: 'return', date: r.date, month: month(r.date), invoiceId: r.invoiceId, invoice: inv?.no ?? '', doc: r.creditNoteNo, customerId: r.customerId, ...p,
        salesmanId: inv?.salesmanId ?? '', salesman: s?.name ?? NO.salesman, branchId: inv?.branchId ?? idx.whs.get(r.wh)?.branchId ?? '', branch: idx.branches.get(inv?.branchId ?? idx.whs.get(r.wh)?.branchId ?? '')?.name ?? NO.branch,
        warehouse: idx.whs.get(r.wh)?.name ?? NO.warehouse, channel: inv ? channelOf(inv) : 'Direct invoice', currency: inv?.fx?.currency ?? currencyCode(),
        sku: l.sku, ...itemAttrs(l.sku), qty: -l.qty, list: net, discount: 0, net,
        ...(hidden ? { cost: null, gp: null, status: 'restricted' as const } : { cost: svc ? 0 : cost, gp: round2(net - cost), status: svc ? 'no-stock' as const : 'return' as const }) })
    })
  }
  return out
}

/* ---------- filters ---------- */
export interface ProfitFilter { from: string; to: string; branch: string; customer?: string; salesman?: string; category?: string; brand?: string; sku?: string; channel?: string; customerType?: string }
export const inPeriod = (l: ProfitLine, f: Pick<ProfitFilter, 'from' | 'to'>) => l.date >= f.from && l.date <= f.to
export function filterLines(lines: ProfitLine[], f: ProfitFilter): ProfitLine[] {
  return lines.filter(l => inPeriod(l, f) && (f.branch === 'all' || l.branchId === f.branch) && (!f.customer || l.customerId === f.customer) && (!f.salesman || l.salesmanId === f.salesman)
    && (!f.category || l.category === f.category) && (!f.brand || l.brand === f.brand) && (!f.sku || l.sku === f.sku) && (!f.channel || l.channel === f.channel) && (!f.customerType || l.customerType === f.customerType))
}

/* ---------- aggregation ---------- */
export interface Agg {
  key: string; label: string; qty: number; list: number; discount: number; net: number
  /** Net sales of the lines that carry a recognised cost, their cost and gross profit. */
  costedNet: number; cost: number; gp: number
  uncostedNet: number; uncostedLines: number; returnsNet: number; lines: number; docs: number; belowCost: number
  /** Lines whose cost the role may not see (counted in uncostedLines too). */
  restrictedLines: number
}
export function emptyAgg(key = 'total', label = 'Total'): Agg {
  return { key, label, qty: 0, list: 0, discount: 0, net: 0, costedNet: 0, cost: 0, gp: 0, uncostedNet: 0, uncostedLines: 0, returnsNet: 0, lines: 0, docs: 0, belowCost: 0, restrictedLines: 0 }
}
function addTo(a: Agg, l: ProfitLine, docs: Set<string>) {
  a.qty += l.qty; a.list += l.list; a.discount += l.discount; a.net += l.net; a.lines++
  if (l.kind === 'return') a.returnsNet += l.net
  if (l.status === 'restricted') a.restrictedLines++
  if (l.cost == null) { a.uncostedNet += l.net; a.uncostedLines++ } else { a.costedNet += l.net; a.cost += l.cost; a.gp += l.net - l.cost }
  if (l.kind === 'sale' && l.gp != null && l.gp < -0.005) a.belowCost++
  docs.add(l.kind === 'sale' ? l.invoiceId : l.doc)
}
const fix = (a: Agg) => { for (const k of ['qty', 'list', 'discount', 'net', 'costedNet', 'cost', 'gp', 'uncostedNet', 'returnsNet'] as const) a[k] = round2(a[k]); return a }
export function total(lines: ProfitLine[]): Agg {
  const a = emptyAgg(), docs = new Set<string>()
  for (const l of lines) addTo(a, l, docs)
  a.docs = docs.size
  return fix(a)
}
export function groupBy(lines: ProfitLine[], key: (l: ProfitLine) => string, label: (l: ProfitLine) => string = key): Agg[] {
  const m = new Map<string, { a: Agg; docs: Set<string> }>()
  for (const l of lines) {
    const k = key(l) || NO_KEY
    let e = m.get(k); if (!e) { e = { a: emptyAgg(k, label(l) || NO.item), docs: new Set() }; m.set(k, e) }
    addTo(e.a, l, e.docs)
  }
  return [...m.values()].map(({ a, docs }) => { a.docs = docs.size; return fix(a) }).sort((x, y) => y.net - x.net)
}

/* ---------- ratios: null means "not applicable", never zero ---------- */
/** Gross margin %, as a fraction. Not applicable when costed net sales are zero or negative. */
export const marginOf = (a: Pick<Agg, 'gp' | 'costedNet'>): number | null => (a.costedNet > 0.005 ? a.gp / a.costedNet : null)
/** Markup %, as a fraction. Not applicable when cost is zero or negative (services, free stock). */
export const markupOf = (a: Pick<Agg, 'gp' | 'cost'>): number | null => (a.cost > 0.005 ? a.gp / a.cost : null)
export const shareOf = (part: number, whole: number): number | null => (whole > 0.005 ? part / whole : null)
/** Change in a percentage measure, in percentage points. */
export const pointsChange = (cur: number | null, prev: number | null): number | null => (cur == null || prev == null ? null : (cur - prev) * 100)
export const changeOf = (cur: number, prev: number): number | null => (Math.abs(prev) > 0.005 ? (cur - prev) / Math.abs(prev) : null)

/* ---------- periods ---------- */
export interface Period { from: string; to: string; label: string }
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
export function presets(t: string): (Period & { id: string })[] {
  const [y, m] = t.split('-').map(Number); const q = Math.floor((m - 1) / 3)
  return [
    { id: 'mtd', label: 'This month', from: iso(y, m - 1, 1), to: t },
    { id: 'last-month', label: 'Last month', from: iso(y, m - 2, 1), to: iso(y, m - 1, 0) },
    { id: 'qtd', label: 'This quarter', from: iso(y, q * 3, 1), to: t },
    { id: 'last-quarter', label: 'Last quarter', from: iso(y, q * 3 - 3, 1), to: iso(y, q * 3, 0) },
    { id: 'ytd', label: 'Year to date', from: `${y}-01-01`, to: t },
    { id: 'last-year', label: 'Last year', from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
    { id: '90d', label: 'Last 90 days', from: addDays(t, -89), to: t },
    { id: '12m', label: 'Last 12 months', from: iso(y, m - 12, 1), to: t },
  ]
}
export type CompareMode = 'previous' | 'last-year' | 'none'
/** The comparison period: the same number of days just before, or the same dates a year earlier. */
export function comparePeriod(p: Pick<Period, 'from' | 'to'>, mode: CompareMode): Period | null {
  if (mode === 'none') return null
  if (mode === 'last-year') {
    const back = (s: string) => { const [y, m, d] = s.split('-').map(Number); return iso(y - 1, m - 1, Math.min(d, new Date(Date.UTC(y - 1, m, 0)).getUTCDate())) }
    return { from: back(p.from), to: back(p.to), label: 'Same period last year' }
  }
  const days = daysBetween(p.from, p.to) + 1
  const to = addDays(p.from, -1)
  return { from: addDays(to, -(days - 1)), to, label: `Previous ${days} days` }
}
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []; let [y, m] = from.split('-').map(Number); const [ty, tm] = to.split('-').map(Number)
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } if (out.length > 240) break }
  return out
}

/** 31 Dec: the months a table or chart by month shows: from the first month with a record to the last, so a long period does not
 *  open on a row of empty months with the figures out of sight. A month in between without any stays, as a gap. With no record
 *  at all, the last twelve months of the period. */
export function monthsWithRecords(found: Iterable<string>, from: string, to: string): string[] {
  const a = from.slice(0, 7), b = to.slice(0, 7), ms = [...found].filter(m => m >= a && m <= b).sort()
  return ms.length ? monthsBetween(ms[0]!, ms.at(-1)!) : monthsBetween(from, to).slice(-12)
}

/* ---------- customers: new or returning ---------- */
/** A customer is new in a period when their first invoice in these books falls inside it; returning when they bought before it. */
export function firstPurchase(lines: ProfitLine[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const l of lines) if (l.kind === 'sale') { const f = m.get(l.customerId); if (!f || l.date < f) m.set(l.customerId, l.date) }
  return m
}

/* ---------- concentration ---------- */
/** Smallest number of rows (largest first) that make up `cut` of the total, and the share the top rows hold. */
export function concentration(rows: { value: number }[], cut = 0.8) {
  const pos = rows.filter(r => r.value > 0).sort((a, b) => b.value - a.value)
  const tot = pos.reduce((s, r) => s + r.value, 0)
  let run = 0, n = 0
  for (const r of pos) { run += r.value; n++; if (run >= cut * tot - 0.005) break }
  const top5 = pos.slice(0, 5).reduce((s, r) => s + r.value, 0)
  return { total: tot, count: pos.length, toCut: tot > 0 ? n : 0, top5Share: tot > 0 ? top5 / tot : null }
}

/* ---------- profit bridge (price, volume, mix, cost) ----------
   Method: items matched by SKU and the same stock unit in both periods. For matched items:
   volume = (Q1 − Q0) × average margin per unit of the whole matched set in period 0;
   mix    = Σ (Q1 − Q0) × m0 − volume (some items carry more margin per unit than others);
   price  = Σ Q1 × (P1 − P0);  cost = −Σ Q1 × (C1 − C0).
   Items sold in only one of the periods, returns and uncosted lines are shown as their own bars, so the bars add
   up exactly to the change in gross profit. */
export interface BridgeStep { label: string; value: number; note: string }
export function profitBridge(prev: ProfitLine[], cur: ProfitLine[]): { start: number; end: number; steps: BridgeStep[]; matched: number } {
  const sale = (ls: ProfitLine[]) => ls.filter(l => l.kind === 'sale' && l.cost != null && l.sku)
  const roll = (ls: ProfitLine[]) => { const m = new Map<string, { q: number; r: number; c: number }>(); for (const l of sale(ls)) { const e = m.get(l.sku) ?? { q: 0, r: 0, c: 0 }; e.q += l.qty; e.r += l.net; e.c += l.cost!; m.set(l.sku, e) } return m }
  const p0 = roll(prev), p1 = roll(cur)
  const gpOf = (ls: ProfitLine[]) => ls.reduce((s, l) => s + (l.gp ?? 0), 0)
  const start = round2(gpOf(prev)), end = round2(gpOf(cur))
  let price = 0, cost = 0, vm = 0, newItems = 0, lostItems = 0, q0 = 0, q1 = 0, g0 = 0, matched = 0
  for (const [sku, a] of p0) { const b = p1.get(sku); if (!b || a.q <= 0 || b.q <= 0) continue; q0 += a.q; q1 += b.q; g0 += a.r - a.c; matched++ }
  const m0avg = q0 ? g0 / q0 : 0
  for (const [sku, b] of p1) {
    const a = p0.get(sku)
    if (!a || a.q <= 0 || b.q <= 0) { newItems += b.r - b.c; continue }
    const P0 = a.r / a.q, P1 = b.r / b.q, C0 = a.c / a.q, C1 = b.c / b.q
    price += b.q * (P1 - P0); cost -= b.q * (C1 - C0); vm += (b.q - a.q) * (P0 - C0)
  }
  for (const [sku, a] of p0) { const b = p1.get(sku); if (!b || b.q <= 0 || a.q <= 0) lostItems -= a.r - a.c }
  const volume = (q1 - q0) * m0avg, mix = vm - volume
  const other = (ls: ProfitLine[]) => ls.filter(l => !(l.kind === 'sale' && l.cost != null && l.sku)).reduce((s, l) => s + (l.gp ?? 0), 0)
  const returnsEtc = other(cur) - other(prev)
  const steps: BridgeStep[] = [
    { label: 'Volume', value: round2(volume), note: 'More or fewer units of items sold in both periods, at the earlier average margin per unit.' },
    { label: 'Mix', value: round2(mix), note: 'A shift towards items with more (or less) margin per unit.' },
    { label: 'Price', value: round2(price), note: 'Higher or lower selling prices on items sold in both periods.' },
    { label: 'Cost', value: round2(cost), note: 'Higher or lower cost per unit on items sold in both periods (higher cost lowers profit).' },
    { label: 'Items new to this period', value: round2(newItems), note: 'Gross profit of items not sold in the comparison period.' },
    { label: 'Items not sold this period', value: round2(lostItems), note: 'Gross profit the comparison period had from items not sold now.' },
    { label: 'Returns, services and other', value: round2(returnsEtc), note: 'Returns, service lines and lines without an item code.' },
  ]
  // rounding: the last step absorbs any cent difference so the bridge closes exactly
  const diff = round2(end - start - steps.reduce((s, x) => s + x.value, 0))
  if (Math.abs(diff) >= 0.01) steps[steps.length - 1].value = round2(steps[steps.length - 1].value + diff)
  return { start, end, steps, matched }
}

/* ---------- what-if (never written anywhere) ---------- */
export interface Scenario { pricePct: number; costPct: number; discountPct: number; volumePct: number }
/** Scenario on the costed lines: net sales × (1 + price %) × (1 − extra discount %) × (1 + volume %); cost × (1 + cost %) × (1 + volume %). */
export function whatIf(a: Pick<Agg, 'costedNet' | 'cost'>, s: Scenario) {
  const vol = 1 + s.volumePct / 100
  const net = a.costedNet * (1 + s.pricePct / 100) * (1 - s.discountPct / 100) * vol
  const cost = a.cost * (1 + s.costPct / 100) * vol
  return { net: round2(net), cost: round2(cost), gp: round2(net - cost), margin: net > 0.005 ? (net - cost) / net : null }
}
