/* The personal Home layout (home redesign 10 Dec): which headline cards and widgets show, in what order, size, chart
 * type, colour, breakdown and period. Saved per user and company on the server (PUT /api/me/home-layout), so it follows
 * the user to any browser; the browser-only demo keeps it in this browser. A layout holds choices only, never figures,
 * and a widget the role may not see is skipped however the layout was saved. */
import { SERVER, api } from '../../lib/server'
import type { HomePeriod } from './data'
import { isCustomPeriod } from '../../lib/customPeriod'

export type Starter = 'owner' | 'finance' | 'sales' | 'warehouse' | 'hr'
export type Size = 's' | 'm' | 'l' | 'xl'
export type Viz = 'combo' | 'line' | 'bar' | 'donut' | 'table' | 'list'
export type ThemeId = 'auto' | 'teal' | 'violet' | 'blue' | 'navy' | 'amber'
export type WidgetKind = 'trend' | 'branch' | 'category' | 'channel' | 'customers' | 'products' | 'ar-age' | 'inventory' | 'stock-flow' | 'attention' | 'classic'
  // four charts (12 Dec)
  | 'margin-6m' | 'ageing-both'
  // dashboard ideas (23 Dec)
  | 'daily-sales' | 'quotes' | 'collected' | 'cheques' | 'data-checks' | 'slow-stock' | 'supplier-time'
export type Need = 'sales' | 'finance' | 'stockValue' | 'stock' | 'purchase' | 'checks' | 'reports' | 'none'
export interface KindDef { kind: WidgetKind; title: string; what: string; viz: Viz[]; size: Size; need: Need; measure?: boolean; dims?: string[]; panel: 'lavender' | 'teal' | 'blue' }
export const KINDS: KindDef[] = [
  { kind: 'trend', title: 'Sales and gross profit trend', what: 'Net sales and gross profit by month, with the margin, for the last twelve months.', viz: ['combo', 'line', 'table'], size: 'l', need: 'sales', panel: 'blue' },
  { kind: 'branch', title: 'Branch performance', what: 'Net sales or gross profit by branch, largest first.', viz: ['bar', 'donut', 'table'], size: 's', need: 'sales', measure: true, panel: 'blue' },
  { kind: 'category', title: 'Sales by category', what: 'How net sales or gross profit split across product categories.', viz: ['donut', 'bar', 'table'], size: 's', need: 'sales', measure: true, panel: 'lavender' },
  { kind: 'channel', title: 'Sales channel mix', what: 'Direct invoices, point of sale, project and service billing.', viz: ['donut', 'bar', 'table'], size: 's', need: 'sales', measure: true, panel: 'lavender' },
  { kind: 'customers', title: 'Top customers', what: 'The customers with the most net sales or gross profit.', viz: ['bar', 'table'], size: 'm', need: 'sales', measure: true, panel: 'teal' },
  { kind: 'products', title: 'Top products', what: 'The items with the most net sales or gross profit.', viz: ['bar', 'table'], size: 'm', need: 'sales', measure: true, panel: 'teal' },
  { kind: 'ar-age', title: 'Receivables ageing', what: 'Unpaid customer invoices today by days past due.', viz: ['bar', 'donut', 'table'], size: 's', need: 'finance', panel: 'lavender' },
  { kind: 'inventory', title: 'Inventory value', what: 'Stock on hand today at average cost, by warehouse or category.', viz: ['bar', 'donut', 'table'], size: 'm', need: 'stockValue', dims: ['warehouse', 'category'], panel: 'teal' },
  { kind: 'stock-flow', title: 'Stock received and issued', what: 'Value at cost of goods received and issued each month, with transfers.', viz: ['bar', 'table'], size: 'm', need: 'stock', panel: 'blue' },
  { kind: 'attention', title: 'Needs attention', what: 'Overdue invoices, low stock, approvals, orders to receive and what falls due soon.', viz: ['list'], size: 's', need: 'none', panel: 'blue' },
  // four charts (12 Dec): net sales by month as columns with the gross margin under them, for the last six months
  { kind: 'margin-6m', title: 'Sales and gross margin, last 6 months', what: 'Net sales by month as columns, with the gross margin % for each month under them.', viz: ['combo', 'table'], size: 'm', need: 'sales', panel: 'blue' },
  // four charts (12 Dec): what customers owe and what is owed to suppliers, side by side in the same bands of days past due
  { kind: 'ageing-both', title: 'Receivables and payables by age', what: 'What customers owe and what you owe suppliers today, side by side by days past the due date.', viz: ['bar', 'table'], size: 'm', need: 'finance', panel: 'lavender' },
  // dashboard ideas (23 Dec): on their own tabs, and available here for anyone who wants one on the Overview
  { kind: 'daily-sales', title: 'Daily sales against target', what: 'Each salesperson day by day against the target for a working day, with holidays and days off.', viz: ['table'], size: 'xl', need: 'sales', panel: 'blue' },
  { kind: 'quotes', title: 'Quotations won and lost', what: 'What became of the quotations in the period, and the share that became an order.', viz: ['bar', 'table'], size: 's', need: 'sales', panel: 'lavender' },
  { kind: 'collected', title: 'Collected against due', what: 'Invoices that fell due each month beside the money that came in.', viz: ['bar', 'table'], size: 'm', need: 'finance', panel: 'teal' },
  { kind: 'cheques', title: 'Post-dated cheques', what: 'Cheques received and issued by when they fall due, with those that bounced.', viz: ['bar', 'table'], size: 'm', need: 'finance', panel: 'blue' },
  { kind: 'data-checks', title: 'Data checks', what: 'Totals compared with the ledger, and entries that look doubled, unmatched or without VAT.', viz: ['list'], size: 'xl', need: 'checks', panel: 'blue' },
  { kind: 'slow-stock', title: 'Slow-moving stock', what: 'Stock with no sale or issue in the last 90 days, at average cost.', viz: ['bar', 'table'], size: 'm', need: 'stockValue', panel: 'teal' },
  { kind: 'supplier-time', title: 'Suppliers delivering on time', what: 'Purchase orders received in full by their expected date, by supplier.', viz: ['bar', 'table'], size: 'm', need: 'purchase', panel: 'blue' },
  { kind: 'classic', title: 'Your figures', what: 'The role dashboard that was on Home before, with its own charts and actions.', viz: ['list'], size: 'xl', need: 'reports', panel: 'blue' },
]
export const kindDef = (k: string) => KINDS.find(x => x.kind === k)
export interface WidgetCfg { id: string; kind: WidgetKind; size: Size; viz?: Viz; theme: ThemeId; dim?: string; measure?: 'net' | 'gp'; top?: number; hidden?: boolean }
export interface KpiCfg { id: string; theme?: ThemeId; hidden?: boolean }
export interface HomeLayout { v: 1; starter: Starter; period: HomePeriod; kpis: KpiCfg[]; widgets: WidgetCfg[] }

export const SIZE_LABEL: Record<Size, string> = { s: 'Small', m: 'Medium', l: 'Large', xl: 'Full width' }
export const VIZ_LABEL: Record<Viz, string> = { combo: 'Columns and line', line: 'Lines', bar: 'Bars', donut: 'Donut', table: 'Table', list: 'List' }
export const STARTERS: { id: Starter; label: string; what: string }[] = [
  { id: 'owner', label: 'Owner overview', what: 'Sales and profit, branches, money owed, stock and what needs attention.' },
  { id: 'finance', label: 'Finance', what: 'Receivables ageing, sales and margin, stock value and the payables board.' },
  { id: 'sales', label: 'Sales', what: 'Sales trend, categories, top customers and products.' },
  { id: 'warehouse', label: 'Warehouse', what: 'Stock value, receipts and issues, low stock and orders to receive.' },
  { id: 'hr', label: 'People', what: 'What needs attention for HR, and the HR dashboard.' },
]
/** The KPI cards each kind of user starts with, in this order (the board before the redesign, kept as it was). */
export const KPI_ORDER: Record<Starter, string[]> = {
  owner: ['sales', 'ar', 'cash', 'low', 'ap', 'value', 'po', 'transit', 'so', 'pipe', 'headcount', 'docs'],
  finance: ['sales', 'ar', 'ap', 'cash', 'value', 'po', 'low', 'transit'],
  warehouse: ['low', 'transit', 'po', 'value', 'so'],
  sales: ['so', 'sales', 'pipe', 'low', 'transit'],
  hr: ['headcount', 'docs', 'away'],
}
const w = (kind: WidgetKind, o: Partial<WidgetCfg> = {}): WidgetCfg => ({ id: kind, kind, size: kindDef(kind)!.size, viz: kindDef(kind)!.viz[0], theme: 'auto', ...o })
export const STARTER_WIDGETS: Record<Starter, WidgetCfg[]> = {
  // pie charts (donuts) where the figure is a whole that splits into parts: sales by category, money owed by age, stock value by category (10 Dec)
  owner: [w('trend'), w('attention'), w('category'), w('ar-age', { viz: 'donut' }), w('branch'), w('margin-6m'), w('ageing-both'), w('customers'), w('products'), w('inventory', { dim: 'category', viz: 'donut' }), w('stock-flow'), w('classic')],
  finance: [w('trend'), w('attention'), w('ar-age', { viz: 'donut' }), w('category'), w('ageing-both'), w('margin-6m'), w('branch'), w('customers', { measure: 'gp' }), w('inventory', { dim: 'category', viz: 'donut' }), w('classic')],
  sales: [w('trend'), w('attention'), w('category'), w('customers'), w('margin-6m'), w('branch', { viz: 'donut' }), w('products'), w('classic')],
  warehouse: [w('inventory', { size: 'l' }), w('attention'), w('stock-flow'), w('inventory', { id: 'inventory-cat', dim: 'category', viz: 'donut' }), w('classic')],
  hr: [w('attention', { size: 'm' }), w('classic')],
}
/** The other Home tabs (dashboard ideas, 23 Dec): the same for everyone who may see them; only the Overview is personal. */
export const TAB_WIDGETS: Record<'sales' | 'cash' | 'stock', WidgetCfg[]> = {
  sales: [w('trend'), w('quotes'), w('daily-sales'), w('category'), w('branch'), w('channel'), w('customers'), w('products')],
  cash: [w('collected'), w('cheques'), w('ar-age', { size: 'm' }), w('ageing-both'), w('data-checks')],
  stock: [w('inventory'), w('inventory', { id: 'inventory-cat', dim: 'category', viz: 'donut' }), w('stock-flow'), w('slow-stock'), w('supplier-time')],
}
export function starterLayout(st: Starter): HomeLayout {
  return { v: 1, starter: st, period: '30d', kpis: KPI_ORDER[st].map(id => ({ id })), widgets: STARTER_WIDGETS[st].map(x => ({ ...x })) }
}
const SIZES: Size[] = ['s', 'm', 'l', 'xl'], THEMES: ThemeId[] = ['auto', 'teal', 'violet', 'blue', 'navy', 'amber']
const PERIODS: HomePeriod[] = ['30d', 'mtd', 'last-month', 'qtd', 'ytd', '90d', '12m']
/** A layout as it should be: unknown widgets dropped, each widget given a chart type, size and colour it allows. */
export function normaliseLayout(raw: unknown, fallback: Starter): HomeLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<HomeLayout>
  const starter = STARTERS.some(s => s.id === r.starter) ? r.starter! : fallback
  const base = starterLayout(starter)
  const ids = new Set<string>()
  const widgets = (Array.isArray(r.widgets) ? r.widgets : base.widgets).flatMap(x => {
    const d = kindDef(x?.kind); if (!d || !x.id || ids.has(x.id)) return []
    ids.add(x.id)
    return [{ id: String(x.id).slice(0, 40), kind: d.kind, size: SIZES.includes(x.size) ? x.size : d.size, viz: x.viz && d.viz.includes(x.viz) ? x.viz : d.viz[0], theme: THEMES.includes(x.theme) ? x.theme : 'auto',
      ...(d.dims ? { dim: d.dims.includes(x.dim ?? '') ? x.dim : d.dims[0] } : {}), ...(d.measure ? { measure: x.measure === 'gp' ? 'gp' as const : 'net' as const } : {}),
      ...(x.top ? { top: Math.max(3, Math.min(12, Math.round(x.top))) } : {}), ...(x.hidden ? { hidden: true } : {}) }]
  })
  const kids = new Set<string>()
  const kpis = (Array.isArray(r.kpis) ? r.kpis : base.kpis).flatMap(k => {
    const id = typeof k === 'string' ? k : k?.id; if (!id || kids.has(id)) return []
    kids.add(id); return [{ id, ...(typeof k === 'object' && THEMES.includes(k.theme!) && k.theme !== 'auto' ? { theme: k.theme } : {}), ...(typeof k === 'object' && k.hidden ? { hidden: true } : {}) }]
  })
  return { v: 1, starter, period: PERIODS.includes(r.period!) || isCustomPeriod(r.period) ? r.period! : '30d', kpis, widgets }
}
/** Moves an entry one place earlier or later (the keyboard alternative to dragging). */
export function moveBy<T>(list: T[], i: number, by: number): T[] {
  const j = i + by; if (i < 0 || j < 0 || j >= list.length) return list
  const out = [...list]; const [x] = out.splice(i, 1); out.splice(j, 0, x); return out
}

/* ---------- saving ---------- */
const LOCAL = (company: string, user: string) => `qanat.home.${company}.${user}`
export async function loadLayout(company: string, user: string): Promise<{ layout: unknown; updated: string | null }> {
  if (SERVER) return api<{ layout: unknown; updated: string | null }>('GET', '/me/home-layout')
  try { return { layout: JSON.parse(localStorage.getItem(LOCAL(company, user)) ?? 'null'), updated: null } } catch { return { layout: null, updated: null } }
}
export async function saveLayout(company: string, user: string, l: HomeLayout): Promise<void> {
  if (SERVER) { await api('PUT', '/me/home-layout', l); return }
  localStorage.setItem(LOCAL(company, user), JSON.stringify(l))
}
export async function clearLayout(company: string, user: string): Promise<void> {
  if (SERVER) { await api('DELETE', '/me/home-layout'); return }
  localStorage.removeItem(LOCAL(company, user))
}

/* ---------- filling each row ---------- */
/** Columns each size takes on the 12-column Home grid: on a wide screen, and on a medium one (where small and medium
 *  widgets are half the row and large ones the full row). Narrow screens put every widget on its own row. */
export const SPAN_WIDE: Record<Size, number> = { s: 4, m: 6, l: 8, xl: 12 }
export const SPAN_MID: Record<Size, number> = { s: 6, m: 6, l: 12, xl: 12 }
/** The columns each widget takes so every row is full (UX review 11 Dec: "Sales and gross margin" and "Sales by category"
 *  left a third of the row empty). Widgets keep their order and size; when the next one does not fit in what is left of a
 *  row, the last widget in the row widens to the row's end. */
export function fillRows(sizes: Size[], span: Record<Size, number>, cols = 12, pair?: boolean[]): number[] {
  const out = sizes.map(s => Math.min(cols, span[s]))
  let used = 0, start = 0
  // round 3 (UAT retest): a row of compact cards only (pair: a donut with its legend, or a short bar list) shares the
  // row equally, so a narrow Branch performance no longer sits beside a wide Receivables ageing; any other row widens its last card
  const close = (end: number) => {
    const left = cols - used; if (left <= 0) return
    const n = end - start + 1, even = cols / n
    if (pair && n > 1 && Number.isInteger(even) && out.slice(start, end + 1).every((w, k) => pair[start + k] && w <= even)) for (let k = start; k <= end; k++) out[k] = even
    else out[end] += left
  }
  out.forEach((n, i) => {
    if (used + n > cols) { close(i - 1); used = 0; start = i }
    used += n
    if (i === out.length - 1 && used < cols) close(i)
  })
  return out
}
/** Round 3: the cards that pair at equal widths in fillRows: a donut or legend card (ageing, sales by category, channel,
 *  inventory) and a short bar list (branch, top customers, top products). */
export const PAIRS_EVENLY: WidgetKind[] = ['ar-age', 'category', 'channel', 'inventory', 'branch', 'customers', 'products']
export const pairsEvenly = (kind: WidgetKind) => PAIRS_EVENLY.includes(kind)
/** Round 3: the height of a ranked bar chart. Three bars or more keep the height they had; one or two bars get a short
 *  chart sized to the bars (with a floor, so it still reads as a chart) and their card stops stretching to the row (fewBars). */
export const FEW_BARS_MIN = 96
export function rankBarsHeight(n: number): number {
  return fewBars(n) ? Math.max(FEW_BARS_MIN, n * 36 + 40) : Math.max(120, n * 34 + 16)
}
export const fewBars = (n: number) => n >= 1 && n <= 2
