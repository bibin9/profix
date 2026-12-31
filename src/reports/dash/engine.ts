/* My dashboards: the widget catalogue, templates and the figures behind each widget.
   Every figure comes from the books through the same functions the reports use (invoice-line profit facts, the
   receivables and payables lists, the ledger's cash accounts and the stock movements). A widget whose figure the
   books cannot give, or that the role may not see, says so instead of showing a number. Dashboards are saved per user
   and per company in this browser. */
import { NO, noName } from '../../lib/noName'
import { STD_BOUNDS, lateBand, overdueLabels } from '../../lib/ageBuckets'
import type { Index } from '../../lib/engine'
import { invoiceBalance, key, lowStock, stockAsOf, stockLineValue, whInScope } from '../../lib/engine'
import { cashPosition, entriesForBranch, journalFor, payablesFromBills } from '../../lib/accounting'
import { addDays, daysBetween, fmtRange, monthLabel, round2, uid } from '../../lib/util'
import { customDates, isCustomPeriod, type CustomPeriod } from '../../lib/customPeriod'
import { comparePeriod, filterLines, marginOf, presets, profitLines, type ProfitLine } from '../mis/profit'
import { toneOf, type MetricTone } from '../rx/palette'

export type MeasureId = 'net' | 'gp' | 'cost' | 'margin' | 'qty' | 'invoices' | 'customers' | 'ar' | 'ar-overdue' | 'ap' | 'cash' | 'stock' | 'low-stock'
export type DimId = 'month' | 'customer' | 'item' | 'category' | 'brand' | 'branch' | 'salesman' | 'channel' | 'region' | 'age' | 'warehouse'
export type VizId = 'kpi' | 'trend' | 'bar' | 'donut' | 'pie' | 'table'
const customPer = (p: PeriodId) => { const d = customDates(p); return d && { id: 'custom', ...d, label: fmtRange(d.from, d.to) } }
export type PeriodId = 'mtd' | 'last-month' | 'qtd' | 'ytd' | '90d' | '12m' | CustomPeriod
export type SizeId = 's' | 'm' | 'l'
export type Access = 'sales' | 'finance' | 'inventory'

export interface MeasureDef { id: MeasureId; label: string; kind: 'aed' | 'pct' | 'num'; flow: boolean; access: Access; dims: DimId[]; tone: MetricTone; fav: 'up' | 'down' | 'none'; what: string }
const SALES_DIMS: DimId[] = ['month', 'customer', 'item', 'category', 'brand', 'branch', 'salesman', 'channel', 'region']
export const MEASURES: MeasureDef[] = [
  { id: 'net', label: 'Net sales', kind: 'aed', flow: true, access: 'sales', dims: SALES_DIMS, tone: 'blue', fav: 'up', what: 'Invoiced line amounts after discounts, less returns, excluding VAT.' },
  { id: 'gp', label: 'Gross profit', kind: 'aed', flow: true, access: 'sales', dims: SALES_DIMS, tone: 'teal', fav: 'up', what: 'Net sales of costed lines less their cost of goods sold.' },
  { id: 'cost', label: 'Cost of goods sold', kind: 'aed', flow: true, access: 'sales', dims: SALES_DIMS, tone: 'violet', fav: 'none', what: 'Cost posted by the stock issues for the costed lines.' },
  { id: 'margin', label: 'Gross margin', kind: 'pct', flow: true, access: 'sales', dims: SALES_DIMS, tone: 'teal', fav: 'up', what: 'Gross profit ÷ net sales of costed lines.' },
  { id: 'qty', label: 'Quantity sold', kind: 'num', flow: true, access: 'sales', dims: SALES_DIMS, tone: 'navy', fav: 'up', what: 'Units invoiced, less units returned.' },
  { id: 'invoices', label: 'Invoices', kind: 'num', flow: true, access: 'sales', dims: SALES_DIMS, tone: 'navy', fav: 'up', what: 'Sales invoices with at least one line in the period.' },
  { id: 'customers', label: 'Customers buying', kind: 'num', flow: true, access: 'sales', dims: ['month', 'branch', 'salesman', 'channel', 'region'], tone: 'navy', fav: 'up', what: 'Customers with at least one invoice in the period.' },
  { id: 'ar', label: 'Receivables', kind: 'aed', flow: false, access: 'finance', dims: ['customer', 'age', 'branch'], tone: 'navy', fav: 'none', what: 'Unpaid customer invoices today, including VAT.' },
  { id: 'ar-overdue', label: 'Overdue receivables', kind: 'aed', flow: false, access: 'finance', dims: ['customer', 'branch'], tone: 'amber', fav: 'down', what: 'Unpaid customer invoices past their due date today.' },
  { id: 'ap', label: 'Payables', kind: 'aed', flow: false, access: 'finance', dims: [], tone: 'violet', fav: 'none', what: 'Unpaid supplier bills today, including VAT.' },
  { id: 'cash', label: 'Cash and bank', kind: 'aed', flow: false, access: 'finance', dims: [], tone: 'teal', fav: 'none', what: 'Ledger balance of every bank and cash account today.' },
  { id: 'stock', label: 'Inventory value', kind: 'aed', flow: false, access: 'inventory', dims: ['category', 'warehouse', 'item'], tone: 'violet', fav: 'none', what: 'Quantity on hand today at the moving average cost.' },
  { id: 'low-stock', label: 'Locations below reorder', kind: 'num', flow: false, access: 'inventory', dims: [], tone: 'amber', fav: 'down', what: 'Item and warehouse pairs below their reorder level.' },
]
export const measureById = (id: string) => MEASURES.find(m => m.id === id)
export const DIMS: { id: DimId; label: string }[] = [
  { id: 'month', label: 'Month' }, { id: 'customer', label: 'Customer' }, { id: 'item', label: 'Item' }, { id: 'category', label: 'Category' }, { id: 'brand', label: 'Brand' },
  { id: 'branch', label: 'Branch' }, { id: 'salesman', label: 'Salesman' }, { id: 'channel', label: 'Channel' }, { id: 'region', label: 'Region' }, { id: 'age', label: 'Days overdue' }, { id: 'warehouse', label: 'Warehouse' },
]
export const VIZ: { id: VizId; label: string; what: string }[] = [
  { id: 'kpi', label: 'Figure', what: 'One figure with its change and a sparkline.' },
  { id: 'trend', label: 'Trend', what: 'A line over the months (or days) of the period.' },
  { id: 'bar', label: 'Bar chart', what: 'The top entries of a breakdown, largest first.' },
  { id: 'donut', label: 'Share', what: 'How the total splits across a few groups.' },
  { id: 'pie', label: 'Pie chart', what: 'A full pie of how the total splits, with each slice\'s value and share.' },
  { id: 'table', label: 'Top list', what: 'A ranked table of a breakdown.' },
]
export const PERIODS: { id: PeriodId; label: string }[] = [
  { id: 'mtd', label: 'This month' }, { id: 'last-month', label: 'Last month' }, { id: 'qtd', label: 'This quarter' }, { id: 'ytd', label: 'Year to date' }, { id: '90d', label: 'Last 90 days' }, { id: '12m', label: 'Last 12 months' },
]
/** Which shapes a measure can take: balances have no time series, and breakdowns need a dimension. */
export function vizFor(m: MeasureDef): VizId[] {
  const out: VizId[] = ['kpi']
  if (m.flow) out.push('trend')
  if (m.dims.some(d => d !== 'month')) out.push('bar', 'table')
  if (m.dims.some(d => d !== 'month') && m.kind !== 'pct') out.push('donut', 'pie')
  return out
}
export const dimsFor = (m: MeasureDef, viz: VizId): DimId[] => viz === 'kpi' ? [] : viz === 'trend' ? ['month'] : m.dims.filter(d => d !== 'month')

export interface Widget { id: string; title?: string; viz: VizId; measure: MeasureId; dim?: DimId; period: PeriodId; size: SizeId; theme: string; top?: number }
export interface Dashboard { id: string; name: string; widgets: Widget[] }
export interface DashStore { boards: Dashboard[]; active: string }

/** A widget as it should be: the shape, breakdown and size the measure allows. */
export function normalise(w: Widget): Widget {
  const m = measureById(w.measure) ?? MEASURES[0]
  const viz = vizFor(m).includes(w.viz) ? w.viz : 'kpi'
  const dims = dimsFor(m, viz)
  const dim = dims.length ? (w.dim && dims.includes(w.dim) ? w.dim : dims[0]) : undefined
  return { ...w, measure: m.id, viz, dim, period: PERIODS.some(p => p.id === w.period) || isCustomPeriod(w.period) ? w.period : 'ytd', size: (['s', 'm', 'l'] as SizeId[]).includes(w.size) ? w.size : viz === 'kpi' ? 's' : 'm', theme: w.theme || 'auto', top: Math.min(20, Math.max(3, w.top ?? 8)) }
}
/** Pie and donut show parts of a whole: they get every group, and the chart groups the small ones as Others. */
const PART_MAX = 500
export const isPart = (v: VizId) => v === 'donut' || v === 'pie'
export const defaultTitle = (w: Widget) => {
  const m = measureById(w.measure)!; const d = DIMS.find(x => x.id === w.dim)
  return w.viz === 'kpi' ? m.label : w.viz === 'trend' ? `${m.label} by month` : isPart(w.viz) ? `${m.label} share by ${d?.label.toLowerCase()}` : w.viz === 'table' ? `Top ${d?.label.toLowerCase()} by ${m.label.toLowerCase()}` : `${m.label} by ${d?.label.toLowerCase()}`
}

/* ---------- templates ---------- */
const W = (viz: VizId, measure: MeasureId, o: Partial<Widget> = {}): Widget => normalise({ id: '', viz, measure, period: 'ytd', size: viz === 'kpi' ? 's' : 'm', theme: 'auto', ...o })
export interface Template { id: string; name: string; what: string; access: Access; widgets: Widget[] }
export const TEMPLATES: Template[] = [
  { id: 'sales', name: 'Sales overview', what: 'Net sales, gross profit, margin and invoices, the monthly trend, top customers and items, the split by branch and gross profit by category.', access: 'sales', widgets: [
    W('kpi', 'net', { theme: 'blue' }), W('kpi', 'gp', { theme: 'teal' }), W('kpi', 'margin'), W('kpi', 'invoices'),
    W('trend', 'net', { period: '12m', size: 'l' }), W('bar', 'net', { dim: 'customer' }), W('donut', 'net', { dim: 'branch' }), W('table', 'net', { dim: 'item' }), W('bar', 'gp', { dim: 'category' }),
  ] },
  { id: 'profit', name: 'Profitability', what: 'Gross profit, cost and margin, gross profit by month, category and salesman, and a pie of gross profit by category.', access: 'sales', widgets: [
    W('kpi', 'gp', { theme: 'teal' }), W('kpi', 'cost', { theme: 'violet' }), W('kpi', 'margin'), W('kpi', 'net', { theme: 'blue' }),
    W('trend', 'gp', { period: '12m', size: 'l' }), W('bar', 'gp', { dim: 'category' }), W('bar', 'gp', { dim: 'salesman' }), W('table', 'margin', { dim: 'customer' }), W('pie', 'gp', { dim: 'category' }),
  ] },
  { id: 'cash', name: 'Cash and receivables', what: 'Receivables, overdue, payables and cash today, ageing and who owes most.', access: 'finance', widgets: [
    W('kpi', 'cash', { theme: 'teal' }), W('kpi', 'ar', { theme: 'blue' }), W('kpi', 'ar-overdue'), W('kpi', 'ap', { theme: 'violet' }),
    W('bar', 'ar', { dim: 'age' }), W('table', 'ar', { dim: 'customer' }), W('donut', 'ar', { dim: 'branch' }),
  ] },
  { id: 'stock', name: 'Inventory', what: 'Stock value and low stock today, value by category and warehouse.', access: 'inventory', widgets: [
    W('kpi', 'stock', { theme: 'violet' }), W('kpi', 'low-stock'),
    W('bar', 'stock', { dim: 'category' }), W('donut', 'stock', { dim: 'warehouse' }), W('table', 'stock', { dim: 'item', size: 'l' }),
  ] },
]
export function fromTemplate(t: Template, name = t.name): Dashboard {
  return { id: uid(), name, widgets: t.widgets.map(w => ({ ...w, id: uid() })) }
}

/* ---------- figures ---------- */
export interface DashCtx { idx: Index; today: string; branch: string; branches: 'all' | string[]; /** the day limits of an ageing breakdown; unset, 30, 60, 90 */ ageBounds?: number[] }
export type Result =
  | { kind: 'value'; value: number | null; prev: number | null; spark: number[]; note?: string; missing?: string; applied?: Applied }
  | { kind: 'series'; data: { name: string; value: number; key?: string }[]; more: number; missing?: string; applied?: Applied }
export interface Cache { lines?: ProfitLine[]; je?: ReturnType<typeof journalFor> }

export const periodOf = (p: PeriodId, today: string) => customPer(p) ?? presets(today).find(x => x.id === p) ?? presets(today).find(x => x.id === 'ytd')!
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) }
// in the reader's language, as every other chart's months (UX review 11 Dec, Arabic)
const monthName = (m: string) => monthLabel(m)

function linesIn(ctx: DashCtx, cache: Cache, from: string, to: string) {
  cache.lines ??= profitLines(ctx.idx)
  const own = ctx.branches === 'all' ? null : new Set(ctx.branches)
  return filterLines(cache.lines, { from, to, branch: ctx.branch }).filter(l => !own || own.has(l.branchId))
}
function flowValue(m: MeasureId, ls: ProfitLine[]): number | null {
  if (!ls.length) return m === 'margin' ? null : 0
  if (m === 'invoices') return new Set(ls.filter(l => l.kind === 'sale').map(l => l.invoiceId)).size
  if (m === 'customers') return new Set(ls.filter(l => l.kind === 'sale').map(l => l.customerId)).size
  let net = 0, gp = 0, cost = 0, costed = 0, qty = 0
  for (const l of ls) { net += l.net; qty += l.kind === 'return' ? -Math.abs(l.qty) : l.qty; if (l.cost != null && l.gp != null) { cost += l.cost; gp += l.gp; costed += l.net } }
  return m === 'net' ? round2(net) : m === 'gp' ? round2(gp) : m === 'cost' ? round2(cost) : m === 'qty' ? round2(qty) : marginOf({ gp, costedNet: costed })
}
const dimKey: Partial<Record<DimId, (l: ProfitLine) => string>> = {
  customer: l => l.customer, item: l => `${l.sku} ${l.item}`.trim(), category: l => l.category, brand: l => l.brand, branch: l => l.branch,
  salesman: l => l.salesman, channel: l => l.channel, region: l => l.region, month: l => l.month,
}
function topList(m: Map<string, number>, top: number, label: string) {
  const all = [...m].map(([name, value]) => ({ name: name || noName(label), value: round2(value) })).filter(x => Math.abs(x.value) > 0.004)
  all.sort((a, b) => b.value - a.value)
  return { data: all.slice(0, top), more: Math.max(0, all.length - top) }
}

/** A cross-filter picked on one widget (a bar, a slice, a row or a month), applied to the others, as on Home. */
export interface DashSel { dim: DimId; value: string; label: string; from: string }
/** Whether a selection could be applied to a widget, and if not, why ("highlighted" means the widget shows the picked group itself). */
export interface Applied { applied: boolean; reason?: string }
const DIM_WORD: Partial<Record<DimId, string>> = { month: 'month', customer: 'customer', item: 'item', category: 'category', brand: 'brand', branch: 'branch', salesman: 'salesman', channel: 'channel', region: 'region', age: 'days overdue', warehouse: 'warehouse' }
const notSplit = (what: string, d: DimId): Applied => ({ applied: false, reason: `${what} is not split by ${DIM_WORD[d] ?? d}.` })
const HIGHLIGHT: Applied = { applied: false, reason: 'highlighted' }
/** Which month (or day) a trend point covers: the key a month selection carries. */
const inBucket = (l: ProfitLine, v: string) => (v.length === 7 ? l.month === v : l.date === v)

/** The figure (or breakdown) a widget shows, after the selection made on another widget, if any. */
export function compute(w0: Widget, ctx: DashCtx, cache: Cache = {}, sel0: DashSel | null = null): Result {
  const w = normalise(w0); const m = measureById(w.measure)!; const { idx, today } = ctx
  const sel = sel0 && sel0.from !== w.id ? sel0 : null
  // the widget the selection was made on keeps all its groups and highlights the picked one
  const own = sel0 && sel0.from === w.id ? HIGHLIGHT : undefined
  const per = periodOf(w.period, today)
  if (m.flow) {
    // a flow measure filters its sales lines by the selection; a breakdown by the same dimension highlights instead
    const same = sel && w.viz !== 'kpi' && (w.viz === 'trend' ? sel.dim === 'month' : w.dim === sel.dim)
    const keyFn = sel ? dimKey[sel.dim] : undefined
    const pick = (ls: ProfitLine[]) => !sel || same || !keyFn ? ls : ls.filter(l => sel.dim === 'month' ? inBucket(l, sel.value) : keyFn(l) === sel.value)
    const applied: Applied | undefined = own ?? (!sel ? undefined : same ? HIGHLIGHT : keyFn ? { applied: true } : notSplit(m.label, sel.dim))
    if (w.viz === 'kpi') {
      const cur = pick(linesIn(ctx, cache, per.from, per.to))
      const cmp = comparePeriod(per, 'previous')
      // a month picked on a trend has no "previous period" of its own here, so the change is left out
      const prevLines = cmp && sel?.dim !== 'month' ? pick(linesIn(ctx, cache, cmp.from, cmp.to)) : []
      // sparkline: the six months ending with the period
      const months: string[] = []; for (let i = 5; i >= 0; i--) months.push(addDays(`${per.to.slice(0, 7)}-01`, -i * 28).slice(0, 7))
      const uniq = [...new Set(months)]
      const spark = uniq.map(mo => flowValue(m.id, pick(linesIn(ctx, cache, `${mo}-01`, monthEnd(mo) > per.to ? per.to : monthEnd(mo)))) ?? 0)
      return { kind: 'value', value: flowValue(m.id, cur), prev: prevLines.length ? flowValue(m.id, prevLines) : null, spark, missing: m.id === 'margin' && !cur.length ? 'No costed sales in this period.' : undefined, applied }
    }
    const ls = pick(linesIn(ctx, cache, per.from, per.to))
    if (w.viz === 'trend') {
      const days = daysBetween(per.from, per.to)
      const buckets = new Map<string, ProfitLine[]>()
      if (days <= 62) for (let d = per.from; d <= per.to; d = addDays(d, 1)) buckets.set(d, [])
      else { let mo = per.from.slice(0, 7); while (mo <= per.to.slice(0, 7)) { buckets.set(mo, []); mo = addDays(`${mo}-28`, 7).slice(0, 7) } }
      for (const l of ls) buckets.get(days <= 62 ? l.date : l.month)?.push(l)
      const data = [...buckets].map(([k, v]) => ({ name: days <= 62 ? `${k.slice(8, 10)}/${k.slice(5, 7)}` : monthName(k), key: k, value: flowValue(m.id, v) ?? 0 }))
      return { kind: 'series', data, more: 0, missing: ls.length ? undefined : 'No sales in this period.', applied }
    }
    const fn = dimKey[w.dim ?? 'customer']!
    const groups = new Map<string, ProfitLine[]>(); for (const l of ls) { const k = fn(l); const a = groups.get(k); if (a) a.push(l); else groups.set(k, [l]) }
    const vals = new Map([...groups].map(([k, v]) => [k, flowValue(m.id, v) ?? 0]))
    const r = topList(vals, isPart(w.viz) ? PART_MAX : w.top ?? 8, DIMS.find(d => d.id === w.dim)?.label ?? 'Name')
    return { kind: 'series', ...r, missing: ls.length ? undefined : 'No sales in this period.', applied }
  }
  // balances today: a month or a sales-only dimension does not apply to them
  const owned = ctx.branches === 'all' ? null : new Set(ctx.branches)
  const branchOk = (b: string) => (ctx.branch === 'all' || b === ctx.branch) && (!owned || owned.has(b))
  const same = sel && w.viz !== 'kpi' && w.dim === sel.dim
  if (m.id === 'ar' || m.id === 'ar-overdue') {
    const can = sel && (sel.dim === 'branch' || sel.dim === 'customer' || sel.dim === 'age')
    const applied: Applied | undefined = own ?? (!sel ? undefined : same ? HIGHLIGHT : can ? { applied: true } : notSplit(m.label, sel.dim))
    const bounds = ctx.ageBounds ?? STD_BOUNDS, bands = ['Not due', ...overdueLabels(bounds)]
    const vals = new Map<string, number>(); let total = 0
    for (const i of idx.data.invoices) {
      if (i.date > today || !branchOk(i.branchId)) continue
      const bal = invoiceBalance(i); if (bal <= 0.005) continue
      const late = daysBetween(i.dueDate, today); if (m.id === 'ar-overdue' && late <= 0) continue
      const age = bands[lateBand(late, bounds)]!
      const br = idx.branches.get(i.branchId)?.name ?? i.branchId
      const cu = idx.data.customers.find(c => c.id === i.customerId)?.name ?? i.customerId
      if (can && !same && sel && (sel.dim === 'branch' ? br : sel.dim === 'customer' ? cu : age) !== sel.value) continue
      total += bal
      const k = w.dim === 'age' ? age : w.dim === 'branch' ? br : cu
      vals.set(k, (vals.get(k) ?? 0) + bal)
    }
    if (w.viz === 'kpi') return { kind: 'value', value: round2(total), prev: null, spark: [], applied }
    // every age, from not due to the oldest
    if (w.dim === 'age') return { kind: 'series', data: bands.map(name => ({ name, value: round2(vals.get(name) ?? 0) })).filter(x => Math.abs(x.value) > 0.004), more: 0, applied }
    return { kind: 'series', ...topList(vals, isPart(w.viz) ? PART_MAX : w.top ?? 8, DIMS.find(d => d.id === w.dim)?.label ?? 'Name'), applied }
  }
  if (m.id === 'ap') return { kind: 'value', value: ctx.branch === 'all' && !owned ? payablesFromBills(idx, today).total : null, prev: null, spark: [], missing: 'Supplier bills are not split by branch.', applied: own ?? (sel ? notSplit(m.label, sel.dim) : undefined) }
  if (m.id === 'cash') {
    cache.je ??= journalFor(idx)
    const je = ctx.branch === 'all' ? cache.je : entriesForBranch(cache.je, ctx.branch)
    return { kind: 'value', value: owned && ctx.branch === 'all' ? null : round2(cashPosition(idx, je, today)), prev: null, spark: [], missing: 'Choose one of your branches to see its cash.', applied: own ?? (sel ? notSplit(m.label, sel.dim) : undefined) }
  }
  const whs = whInScope(idx, ctx.branch, 'all').filter(x => !owned || owned.has(x.branchId))
  if (m.id === 'low-stock') return { kind: 'value', value: lowStock(idx, new Set(whs.map(x => x.id))).length, prev: null, spark: [], applied: own ?? (sel ? notSplit(m.label, sel.dim) : undefined) }
  // inventory value
  const can = sel && (sel.dim === 'warehouse' || sel.dim === 'item' || sel.dim === 'category' || sel.dim === 'branch')
  const applied: Applied | undefined = own ?? (!sel ? undefined : same ? HIGHLIGHT : can ? { applied: true } : notSplit(m.label, sel.dim))
  const st = stockAsOf(idx, today); const vals = new Map<string, number>(); let total = 0
  for (const wh of whs) for (const it of idx.data.items) {
    const q = st.get(key(it.sku, wh.id)) ?? 0; if (q <= 0) continue
    const keys: Partial<Record<DimId, string>> = { warehouse: wh.name, item: `${it.sku} ${it.name}`, category: it.category || NO.category, branch: idx.branches.get(wh.branchId)?.name ?? wh.branchId }
    if (can && !same && sel && keys[sel.dim] !== sel.value) continue
    const v = stockLineValue(idx, it.sku, q, today); total += v
    const k = keys[w.dim === 'warehouse' || w.dim === 'item' ? w.dim : 'category']!
    vals.set(k, (vals.get(k) ?? 0) + v)
  }
  if (w.viz === 'kpi') return { kind: 'value', value: whs.length ? round2(total) : null, prev: null, spark: [], missing: 'No warehouse in this branch.', applied }
  return { kind: 'series', ...topList(vals, isPart(w.viz) ? PART_MAX : w.top ?? 8, DIMS.find(d => d.id === w.dim)?.label ?? 'Name'), applied }
}

/* ---------- saving ---------- */
export const DASH_KEY = 'qanat.myDash'
export function parseStore(raw: string | null | undefined): DashStore | null {
  try {
    const v = JSON.parse(raw ?? 'null')
    if (!v || !Array.isArray(v.boards)) return null
    const boards: Dashboard[] = v.boards.filter((b: Dashboard) => b && typeof b.id === 'string' && typeof b.name === 'string' && Array.isArray(b.widgets))
      .map((b: Dashboard) => ({ id: b.id, name: b.name.slice(0, 60), widgets: b.widgets.filter(w => w && measureById(w.measure)).map(normalise) }))
    if (!boards.length) return null
    return { boards, active: boards.some(b => b.id === v.active) ? v.active : boards[0].id }
  } catch { return null }
}
/** Moves a widget one place earlier or later. */
export function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by; if (i < 0 || j < 0 || j >= list.length) return list
  const out = [...list]; [out[i], out[j]] = [out[j], out[i]]; return out
}
export const toneOfMeasure = (id: MeasureId): MetricTone => measureById(id)?.tone ?? toneOf(id)
