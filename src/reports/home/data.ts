/* The figures behind the Home dashboard (home redesign 10 Dec).
 *
 * Nothing here has its own definition of a figure: sales, cost and gross profit come from the invoice-line profit facts
 * that Executive MIS and Profitability use (mis/profit.ts), receivables from the same open-invoice balances as the
 * Receivables Ageing report, and stock value from the same stock-on-hand and moving-average cost as Stock on Hand &
 * Valuation. So a figure on Home can be checked line for line against the report it opens.
 *
 * Rules kept here:
 * - Gross profit is net sales less the cost posted by the stock issue. A line with no posted cost yet is not counted as
 *   zero cost: it is kept out of gross profit and margin, and its net sales are reported as "not costed yet".
 * - Margins are total gross profit ÷ total costed net sales, never averages of row percentages.
 * - Amounts are in the company's base currency, as the profit facts and the ledger already hold them.
 * - A cross-filter (the user's selection on a chart) is applied only where the figure carries that field; every
 *   result says whether the selection applied, so a widget never shows an unfiltered total as if it were filtered.
 */
import { NO } from '../../lib/noName'
import { STD_BOUNDS, lateBand, overdueLabels } from '../../lib/ageBuckets'
import { costRestricted } from '../../lib/costAccess'
import type { Index } from '../../lib/engine'
import { t as tr } from '../../lib/i18n'
import { avgCostAsOf, invoiceBalance, key, lowStock, stockAsOf, whInScope } from '../../lib/engine'
import { addDays, daysBetween, fmtRange, monthLabel, round2 } from '../../lib/util'
import { customDates, isCustomPeriod, type CustomPeriod } from '../../lib/customPeriod'
import { comparePeriod, marginOf, monthsBetween, presets, profitLines, total, type ProfitLine } from '../mis/profit'

/* ---------- periods ---------- */
export type HomePeriod = '30d' | 'mtd' | 'last-month' | 'qtd' | 'ytd' | '90d' | '12m' | CustomPeriod
export const HOME_PERIODS: { id: HomePeriod; label: string }[] = [
  { id: '30d', label: 'Last 30 days' }, { id: 'mtd', label: 'This month' }, { id: 'last-month', label: 'Last month' }, { id: 'qtd', label: 'This quarter' },
  { id: 'ytd', label: 'Year to date' }, { id: '90d', label: 'Last 90 days' }, { id: '12m', label: 'Last 12 months' },
]
export interface Range { id: HomePeriod; from: string; to: string; label: string }
export function periodRange(id: HomePeriod, today: string): Range {
  const own = customDates(id)
  if (own) return { id, ...own, label: fmtRange(own.from, own.to) }
  if (id === '30d') return { id, from: addDays(today, -29), to: today, label: 'Last 30 days' }
  const p = presets(today).find(x => x.id === id) ?? presets(today).find(x => x.id === 'mtd')!
  return { id, from: p.from, to: p.to, label: HOME_PERIODS.find(x => x.id === id)?.label ?? p.label }
}
/** The same period on the MIS reports, which know '30d' and any two dates as custom dates. */
export const misPreset = (id: HomePeriod) => (id === '30d' || isCustomPeriod(id) ? 'custom' : id)
/** The comparison: the same number of days just before (as the MIS reports' "previous period"). */
export const previousRange = (r: Range) => comparePeriod(r, 'previous')!

/* ---------- scope and selection ---------- */
export interface Scope { idx: Index; today: string; branch: string; warehouse: string; branches: 'all' | string[] }
export type SelDim = 'month' | 'branch' | 'category' | 'customer' | 'item' | 'channel'
export interface Selection { dim: SelDim; value: string; label: string; from: string }
export const SEL_LABEL: Record<SelDim, string> = { month: 'Month', branch: 'Branch', category: 'Category', customer: 'Customer', item: 'Item', channel: 'Channel' }
/** Whether a filter took effect on a result, did not apply to it, or there was nothing to filter. */
export interface Applied { applied: boolean; reason?: string }

const lineKey: Record<SelDim, (l: ProfitLine) => string> = { month: l => l.month, branch: l => l.branchId, category: l => l.category, customer: l => l.customerId, item: l => l.sku, channel: l => l.channel }

/* ---------- when these books were loaded in this browser (the "figures loaded" time on Home) ---------- */
const loadCache = new WeakMap<Index, Date>()
export function loadedTime(idx: Index): Date {
  let d = loadCache.get(idx)
  if (!d) { d = new Date(); loadCache.set(idx, d) }
  return d
}

/* ---------- the profit facts, worked out once per load of the books ---------- */
const factCache = new WeakMap<Index, ProfitLine[]>()
export function facts(idx: Index): ProfitLine[] {
  let f = factCache.get(idx)
  if (!f) { f = profitLines(idx); factCache.set(idx, f) }
  return f
}
const ownBranch = (s: Scope) => (b: string) => (s.branch === 'all' || b === s.branch) && (s.branches === 'all' || s.branches.includes(b))
/** Sales lines in the period and the branch in the top bar (and only the branches the user may see). */
export function salesIn(s: Scope, from: string, to: string): ProfitLine[] {
  const ok = ownBranch(s)
  return facts(s.idx).filter(l => l.date >= from && l.date <= to && ok(l.branchId))
}
export function select(lines: ProfitLine[], sel: Selection | null, skip?: SelDim): ProfitLine[] {
  if (!sel || sel.dim === skip) return lines
  const k = lineKey[sel.dim]
  return lines.filter(l => k(l) === sel.value)
}

/* ---------- totals ---------- */
export interface Totals { net: number; costedNet: number; cost: number; gp: number; margin: number | null; uncostedNet: number; uncostedLines: number; invoices: number; returnsNet: number; qty: number
  /** The role may not see cost: gross profit and margin are Restricted, not zero or 100%. */
  restricted: boolean }
export function totals(lines: ProfitLine[]): Totals {
  // money figures come from the one shared calculation (mis/profit.ts total and marginOf), so Home, Executive MIS and
  // Profitability can never disagree on gross profit or margin (UX review 11 Dec, problem 1)
  const a = total(lines)
  let qty = 0
  const inv = new Set<string>()
  for (const l of lines) { qty += l.kind === 'return' ? -Math.abs(l.qty) : l.qty; if (l.kind !== 'return') inv.add(l.invoiceId) }
  return { net: a.net, costedNet: a.costedNet, cost: a.cost, gp: a.gp, margin: marginOf(a), uncostedNet: a.uncostedNet, uncostedLines: a.uncostedLines, invoices: inv.size, returnsNet: a.returnsNet, qty: round2(qty), restricted: a.restrictedLines > 0 }
}
export const changeOf = (cur: number, prev: number | null | undefined): number | null => (prev == null || Math.abs(prev) < 0.005 ? null : (cur - prev) / Math.abs(prev))

/* ---------- sales and gross profit by month ---------- */
export interface MonthPoint { month: string; name: string; net: number; gp: number | null; costedNet: number; margin: number | null; uncostedNet: number; invoices: number; inPeriod: boolean; prevYear: number | null }
const monthName = (m: string) => monthLabel(m)
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) }
/** The twelve months to this month (or more, when the period is longer), so the period is seen in its context. */
export function salesTrend(s: Scope, r: Range, sel: Selection | null): { data: MonthPoint[]; applied: Applied } {
  const first = addDays(`${s.today.slice(0, 7)}-01`, -330).slice(0, 7)
  const start = r.from.slice(0, 7) < first ? r.from.slice(0, 7) : first
  const months = monthsBetween(`${start}-01`, s.today)
  const lines = select(salesIn(s, `${addDays(`${start}-01`, -366).slice(0, 7)}-01`, s.today), sel, 'month')
  const by = new Map<string, ProfitLine[]>()
  for (const l of lines) { const a = by.get(l.month); if (a) a.push(l); else by.set(l.month, [l]) }
  const lastYear = (m: string) => { const [y, mo] = m.split('-'); return `${Number(y) - 1}-${mo}` }
  const hasHistory = (m: string) => by.has(lastYear(m))
  const data = months.map(m => {
    const t = totals(by.get(m) ?? [])
    // a month whose sales have no posted cost has no gross profit to show (not zero)
    return { month: m, name: monthName(m), net: t.net, gp: t.costedNet > 0.005 || t.cost > 0.005 ? t.gp : null, costedNet: t.costedNet, margin: t.margin, uncostedNet: t.uncostedNet, invoices: t.invoices,
      inPeriod: monthEnd(m) >= r.from && `${m}-01` <= r.to, prevYear: hasHistory(m) ? totals(by.get(lastYear(m))!).net : null }
  })
  return { data, applied: sel ? (sel.dim === 'month' ? { applied: false, reason: 'The selected month is highlighted.' } : { applied: true }) : { applied: false } }
}

/* ---------- breakdowns of sales ---------- */
export type SalesDim = 'branch' | 'category' | 'channel' | 'customer' | 'item'
export interface Slice { key: string; name: string; value: number; net: number; gp: number; margin: number | null; share: number | null; prev: number | null; count: number; others?: number }
const dimName: Record<SalesDim, (l: ProfitLine) => string> = { branch: l => l.branch, category: l => l.category, channel: l => l.channel, customer: l => l.customer, item: l => `${l.sku} ${l.item}`.trim() }
/** Net sales (or gross profit) grouped by one field, largest first. Small groups after `top` become "Others" for share charts. */
export function salesBy(s: Scope, r: Range, dim: SalesDim, measure: 'net' | 'gp', sel: Selection | null, opt: { top?: number; others?: boolean } = {}): { rows: Slice[]; total: number; more: number; applied: Applied; uncostedNet: number } {
  // gross profit for a role that may not see cost: no bars at zero, the widget says Restricted (SME review 14 Dec)
  if (measure === 'gp' && costRestricted(s.idx.data)) return { rows: [], total: 0, more: 0, applied: { applied: false }, uncostedNet: 0 }
  const own = sel?.dim === dim ? null : sel
  const cur = select(salesIn(s, r.from, r.to), own)
  const p = previousRange(r)
  const prev = select(salesIn(s, p.from, p.to), own)
  const k = lineKey[dim]
  const group = (ls: ProfitLine[]) => { const m = new Map<string, ProfitLine[]>(); for (const l of ls) { const x = k(l) || 'Not set'; const a = m.get(x); if (a) a.push(l); else m.set(x, [l]) } return m }
  const g = group(cur), gp = group(prev)
  const val = (t: Totals) => (measure === 'gp' ? t.gp : t.net)
  let rows: Slice[] = [...g].map(([key, ls]) => { const t = totals(ls); const pt = gp.get(key); return { key, name: dimName[dim](ls[0]) || tr(NO.item), value: val(t), net: t.net, gp: t.gp, margin: t.margin, share: null, prev: pt ? val(totals(pt)) : null, count: t.invoices } })
  rows = rows.filter(x => Math.abs(x.value) > 0.004).sort((a, b) => b.value - a.value)
  const total = round2(rows.reduce((a, x) => a + x.value, 0))
  for (const x of rows) x.share = total > 0.005 ? x.value / total : null
  const top = opt.top ?? 8
  let more = 0
  if (rows.length > top) {
    more = rows.length - top
    if (opt.others) {
      const rest = rows.slice(top - 1)
      const sum = (f: (x: Slice) => number) => round2(rest.reduce((a, x) => a + f(x), 0))
      const net = sum(x => x.net), gpv = sum(x => x.gp)
      rows = [...rows.slice(0, top - 1), { key: '__others', name: `${tr('Others')} (${rest.length})`, value: sum(x => x.value), net, gp: gpv, margin: null, share: total > 0.005 ? sum(x => x.value) / total : null, prev: null, count: rest.reduce((a, x) => a + x.count, 0), others: rest.length }]
    } else rows = rows.slice(0, top)
  }
  const unc = totals(cur).uncostedNet
  return { rows, total, more, uncostedNet: unc, applied: !sel ? { applied: false } : sel.dim === dim ? { applied: false, reason: 'The selection is highlighted here.' } : { applied: true } }
}

/* ---------- receivables ageing (balances today) ---------- */
export const AGE_BUCKETS = ['Not due', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days'] as const
export interface AgeRow { name: string; value: number; count: number; share: number | null }
export interface OpenInvoice { id: string; no: string; customerId: string; customer: string; branchId: string; date: string; dueDate: string; balance: number; late: number }
export function openInvoices(s: Scope): OpenInvoice[] {
  const ok = ownBranch(s), out: OpenInvoice[] = []
  for (const i of s.idx.data.invoices) {
    if (i.date > s.today || !ok(i.branchId)) continue
    const bal = invoiceBalance(i); if (bal <= 0) continue
    out.push({ id: i.id, no: i.no, customerId: i.customerId, customer: s.idx.customers.get(i.customerId)?.name ?? i.customerId, branchId: i.branchId, date: i.date, dueDate: i.dueDate, balance: bal, late: daysBetween(i.dueDate, s.today) })
  }
  return out
}
export function receivablesAgeing(s: Scope, sel: Selection | null, bounds: number[] = STD_BOUNDS): { rows: AgeRow[]; total: number; overdue: number; applied: Applied } {
  let inv = openInvoices(s)
  let applied: Applied = { applied: false }
  if (sel) {
    if (sel.dim === 'branch') { inv = inv.filter(i => i.branchId === sel.value); applied = { applied: true } }
    else if (sel.dim === 'customer') { inv = inv.filter(i => i.customerId === sel.value); applied = { applied: true } }
    else applied = { applied: false, reason: `Receivables are balances today; they are not split by ${SEL_LABEL[sel.dim].toLowerCase()}.` }
  }
  const rows: AgeRow[] = ['Not due', ...overdueLabels(bounds)].map(name => ({ name, value: 0, count: 0, share: null }))
  for (const i of inv) { const r = rows[lateBand(i.late, bounds)]; r.value += i.balance; r.count++ }
  const total = round2(rows.reduce((a, r) => a + r.value, 0))
  for (const r of rows) { r.value = round2(r.value); r.share = total > 0.005 ? r.value / total : null }
  return { rows, total, overdue: round2(total - rows[0].value), applied }
}

/* ---------- inventory value (balances today) ---------- */
export function inventoryBy(s: Scope, by: 'warehouse' | 'category', sel: Selection | null, top = 8): { rows: Slice[]; total: number; more: number; applied: Applied; whs: number } {
  const own = s.branches === 'all' ? null : new Set(s.branches)
  let whs = whInScope(s.idx, s.branch, s.warehouse).filter(w => !own || own.has(w.branchId))
  let applied: Applied = { applied: false }
  if (sel) {
    if (sel.dim === 'branch') { whs = whs.filter(w => w.branchId === sel.value); applied = { applied: true } }
    else if (sel.dim === 'category' || sel.dim === 'item') applied = { applied: true }
    else applied = { applied: false, reason: `Stock value is a balance today; it is not split by ${SEL_LABEL[sel.dim].toLowerCase()}.` }
  }
  const st = stockAsOf(s.idx, s.today), vals = new Map<string, { name: string; value: number }>()
  let total = 0
  for (const w of whs) for (const it of s.idx.data.items) {
    if (sel?.dim === 'category' && (it.category || NO.category) !== sel.value) continue
    if (sel?.dim === 'item' && it.sku !== sel.value) continue
    const q = st.get(key(it.sku, w.id)) ?? 0; if (!q) continue
    // round 10 follow-up: each line rounds to the fils, as the stock valuation report does, so the totals agree to the fils
    const v = round2(q * avgCostAsOf(s.idx, it.sku, s.today)); total += v
    const k = by === 'warehouse' ? w.id : it.category || NO.category
    const e = vals.get(k) ?? { name: by === 'warehouse' ? w.name : it.category || tr(NO.category), value: 0 }
    e.value += v; vals.set(k, e)
  }
  const tot = round2(total)
  const all = [...vals].map(([k, e]) => ({ key: k, name: e.name, value: round2(e.value), net: 0, gp: 0, margin: null, share: tot > 0.005 ? e.value / tot : null, prev: null, count: 0 })).filter(r => Math.abs(r.value) > 0.004).sort((a, b) => b.value - a.value)
  return { rows: all.slice(0, top), total: tot, more: Math.max(0, all.length - top), applied, whs: whs.length }
}

/* ---------- stock received and issued, by month (value at cost) ---------- */
export interface FlowPoint { month: string; name: string; received: number; issued: number; transfersIn: number; transfersOut: number }
export function stockFlow(s: Scope, months: number, sel: Selection | null): { data: FlowPoint[]; applied: Applied } {
  const own = s.branches === 'all' ? null : new Set(s.branches)
  let whs = whInScope(s.idx, s.branch, s.warehouse).filter(w => !own || own.has(w.branchId))
  let applied: Applied = { applied: false }
  if (sel) {
    if (sel.dim === 'branch') { whs = whs.filter(w => w.branchId === sel.value); applied = { applied: true } }
    else if (sel.dim === 'category' || sel.dim === 'item') applied = { applied: true }
    else if (sel.dim === 'month') applied = { applied: false, reason: 'The selected month is highlighted.' }
    else applied = { applied: false, reason: `Stock movements are not split by ${SEL_LABEL[sel.dim].toLowerCase()}.` }
  }
  const ids = new Set(whs.map(w => w.id))
  const list = monthsBetween(`${addDays(`${s.today.slice(0, 7)}-01`, -31 * (months - 1)).slice(0, 7)}-01`, s.today).slice(-months)
  const pts = new Map(list.map(m => [m, { month: m, name: monthName(m), received: 0, issued: 0, transfersIn: 0, transfersOut: 0 }]))
  for (const m of s.idx.sorted) {
    if (m.date > s.today || !ids.has(m.wh) || m.kind === 'OPENING') continue
    const p = pts.get(m.date.slice(0, 7)); if (!p) continue
    if (sel?.dim === 'category' && (s.idx.items.get(m.sku)?.category || NO.category) !== sel.value) continue
    if (sel?.dim === 'item' && m.sku !== sel.value) continue
    const v = Math.abs(m.qty) * (s.idx.movCost.get(m.id) ?? 0)
    if (m.kind === 'RECEIPT') p.received += v; else if (m.kind === 'RETURN_OUT') p.received -= v
    else if (m.kind === 'ISSUE') p.issued += m.qty < 0 ? v : -v
    else if (m.kind === 'RETURN_IN') p.issued -= v
    else if (m.kind === 'TRANSFER_IN') p.transfersIn += v; else if (m.kind === 'TRANSFER_OUT') p.transfersOut += v
  }
  return { data: [...pts.values()].map(p => ({ ...p, received: round2(p.received), issued: round2(p.issued), transfersIn: round2(p.transfersIn), transfersOut: round2(p.transfersOut) })), applied }
}

/* ---------- low stock (for the attention list) ---------- */
export function lowStockRows(s: Scope) {
  const own = s.branches === 'all' ? null : new Set(s.branches)
  return lowStock(s.idx, new Set(whInScope(s.idx, s.branch, s.warehouse).filter(w => !own || own.has(w.branchId)).map(w => w.id)))
}

/* ---------- transfers still in transit (for the attention list) ---------- */
/** Round 9 (UAT retest): every transfer with quantity still on the way, a partly received one too and one dispatched today,
 *  as the Stock in transit tile and the transfers list count them; one entry per transfer, oldest dispatch first. `partly`
 *  says that some of it has already arrived. Rows are the Stock in Transit report's rows. */
export function transitAttention<R extends { _tid: string; transfer: string; days: number; received: number; outstanding: number }>(rows: R[]): { row: R; partly: boolean }[] {
  const arrived = new Set(rows.filter(r => r.received > 0).map(r => r._tid))
  const docs = new Map<string, R>()
  for (const r of rows) if (r.outstanding > 0 && !docs.has(r._tid)) docs.set(r._tid, r)
  return [...docs.values()].sort((a, b) => b.days - a.days || a.transfer.localeCompare(b.transfer)).map(row => ({ row, partly: arrived.has(row._tid) }))
}
