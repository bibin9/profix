/* The Home dashboard's charts and lists (home redesign 10 Dec). Loaded after the rest of Home, with the chart library.
 * Every chart can be read without a mouse: values are written on the bars or in the legend, a tooltip opens on hover,
 * keyboard focus and tap, each chart switches to a table, and a click (or Enter on a legend row) selects a category,
 * which filters the other widgets that carry that field. Widgets that cannot be filtered by it say so. */
import { costRestricted } from '../../lib/costAccess'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  AlertTriangle, ArrowDown, ArrowUp, BarChart3, CalendarClock, CheckSquare, ChevronDown, ChevronUp, ClipboardList, ExternalLink, EyeOff, Filter, GripVertical, IdCard,
  PackageSearch, ReceiptText, Table2, Truck, Wallet,
} from 'lucide-react'
import { isScreenBased } from '../../lib/screens'
import { useApp, defaultFilters, type Route } from '../../lib/store'
import { t as tr, isRtl, getLang, listComma } from '../../lib/i18n'
import { useChartMotion } from '../../lib/motion'
import { useSteadyChart } from '../../lib/chartData'
import { currencyCode, cx, daysBetween, fmtAED, fmtAEDShort, fmtQty } from '../../lib/util'
import { balances, billBalance, journalFor } from '../../lib/accounting'
import { overdrawnAccounts } from '../../lib/moneyfigures'
import { pendingFor } from '../../lib/approvals'
import { reportById } from '../defs'
import { useGoReport } from '../dashBits'
import { openMisView } from '../mis/catalog'
import { widgetTheme, SLICES } from '../rx/palette'
import { ThinTrend, tooThinForTrend } from '../rx/ThinTrend'
import {
  SEL_LABEL, inventoryBy, lowStockRows, openInvoices, receivablesAgeing, salesBy, salesTrend, stockFlow,
  type Applied, type Range, type Scope, type SelDim, type Selection, type Slice,
} from './data'
import { fewBars, fillRows, kindDef, pairsEvenly, rankBarsHeight, SIZE_LABEL, SPAN_MID, SPAN_WIDE, type Size, type WidgetCfg } from './layout'
import { select, transitAttention } from './data'
import { apDueDetail, apDueTitle, attTitle, lowDetail, overdrawnDetail, overdueDetail, poDetail, transitDetail } from './attentionText'
import { salesMarginMonths, salesMarginTotal } from '../charts/salesMargin'
import { AgeBucketPicker } from '../../components/AgeBucketPicker'
import { bandName, bandTone, useAgeBounds } from '../../lib/ageBuckets'
import { slant } from '../charts/AgeBar'
import { ageingBoth } from '../charts/ageing'
import { LINE_H, mostLines, WrapTick } from '../charts/WrapTick'
import { AgeingBars, AgeingLegend, AgeingStats, AgeingTable } from '../charts/AgeingChart'
import { CheckW, ChequeW, CollectW, DailyW, QuoteW, SlowW, SupplierW, billList, invoiceList, useList } from './TabWidgets'
import { ageingBills, ageingInvoices } from './tabFigures'

/* ---------- formatting ---------- */
export const money = (v: number) => (v < -0.004 ? `−${fmtAED(-v)}` : fmtAED(v))
export const short = (v: number) => (v < -0.004 ? `−${fmtAEDShort(-v)}` : fmtAEDShort(v))
export const pct = (v: number | null | undefined, dp = 1) => (v == null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(dp)}%`)
export const axisNum = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${sg}${Math.round(a)}` }
/** Bar-end labels: short and without the currency, which the widget names once in its subtitle. */
export const compact = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${sg}${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K` : `${sg}${Math.round(a)}` }
const clip = (s: string, n = 22) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const change = (cur: number, prev: number | null) => (prev == null || Math.abs(prev) < 0.005 ? null : (cur - prev) / Math.abs(prev))
/** Metric colours: the same on every chart (sales blue, gross profit teal, cost violet, comparison amber). */
export const C = { net: '#3275CC', gp: '#087F83', cost: '#7054D6', prior: '#B57616', navy: '#22345C', grid: 'var(--hd-grid)', axis: 'var(--hd-axis)', late: ['#087F83', '#D19A3A', '#B57616', '#9A4A1E', '#B42318'] }
export const axisTick = { fontSize: 12, fill: 'var(--hd-axis)' }

/* ---------- the frame every widget sits in ---------- */
export interface EditCtl { on: boolean; index: number; count: number; move: (by: number) => void; resize: (s: Size) => void; hide: () => void; dragStart: () => void; dragOver: () => void; drop: () => void; configure: () => void }
export function Frame({ cfg, title, meta, basis, tools, applied, sel, children, foot, edit, testid, few, compact }: {
  cfg: WidgetCfg; title: string; meta: string; basis: 'period' | 'balance' | 'list'; tools?: ReactNode; applied?: Applied; sel: Selection | null; children: ReactNode; foot?: ReactNode; edit?: EditCtl; testid: string
  /** One or two bars: the card keeps the height of its chart instead of stretching to the tallest card in the row (round 3). */
  few?: boolean
  /** Round 6: a trend with too few months to draw keeps the height of its figures and note, not the height of its row. */
  compact?: boolean
}) {
  const d = kindDef(cfg.kind)!
  const th = cfg.theme !== 'auto' ? widgetTheme(cfg.theme, 'blue') : null
  const fill = useContext(FillCtx).get(cfg.id)
  const style = th || fill ? ({ ...(th ? { '--hw-bg': th.soft, '--hw-edge': th.line, '--hw-accent': th.chart } : {}), ...(fill ? { '--hw-span': fill.wide, '--hw-span-m': fill.mid } : {}) } as React.CSSProperties) : undefined
  const hid = `hw-h-${cfg.id}`
  return (
    <section className={cx('hw', `hw-${cfg.size}`, fill && 'hw-fill', few && 'hw-few', compact && 'hw-compact', `hw-panel-${d.panel}`, th && 'hw-themed', edit?.on && 'hw-editing')} style={style} aria-labelledby={hid} data-testid={testid}
      draggable={edit?.on || undefined} onDragStart={edit?.on ? e => { e.dataTransfer.effectAllowed = 'move'; edit.dragStart() } : undefined}
      onDragOver={edit?.on ? e => { e.preventDefault(); edit.dragOver() } : undefined} onDrop={edit?.on ? e => { e.preventDefault(); edit.drop() } : undefined}>
      <header className="hw-head">
        {edit?.on && <span className="hw-grip" aria-hidden title={tr('Drag to move')}><GripVertical size={16} /></span>}
        <div className="hw-titles">
          <h3 id={hid}>{tr(title)}</h3>
          <p className="hw-meta"><span className={`hw-basis hw-basis-${basis}`}>{basis === 'period' ? tr('Period') : basis === 'balance' ? tr('Balance today') : tr('Today')}</span> {meta}</p>
        </div>
        {!edit?.on && tools && <div className="hw-tools">{tools}</div>}
        {edit?.on && <div className="hw-tools hw-edit-tools" role="group" aria-label={`${tr('Arrange')} ${tr(title)}`}>
          <button type="button" className="hw-icon" onClick={() => edit.move(-1)} disabled={edit.index === 0} aria-label={`${tr('Move earlier')}: ${tr(title)}`} data-testid={`${testid}-up`}><ArrowUp size={15} /></button>
          <button type="button" className="hw-icon" onClick={() => edit.move(1)} disabled={edit.index === edit.count - 1} aria-label={`${tr('Move later')}: ${tr(title)}`} data-testid={`${testid}-down`}><ArrowDown size={15} /></button>
          <select className="hw-size" value={cfg.size} onChange={e => edit.resize(e.target.value as Size)} aria-label={`${tr('Size')}: ${tr(title)}`} data-testid={`${testid}-size`}>
            {(['s', 'm', 'l', 'xl'] as Size[]).map(s => <option key={s} value={s}>{tr(SIZE_LABEL[s])}</option>)}
          </select>
          <button type="button" className="hw-icon" onClick={edit.configure} aria-label={`${tr('Change')}: ${tr(title)}`} data-testid={`${testid}-config`}><Filter size={15} /></button>
          <button type="button" className="hw-icon" onClick={edit.hide} aria-label={`${tr('Hide')}: ${tr(title)}`} data-testid={`${testid}-hide`}><EyeOff size={15} /></button>
        </div>}
      </header>
      {sel && applied && (applied.applied
        ? <p className="hw-filter hw-filter-on" data-testid={`${testid}-filtered`}><Filter size={13} aria-hidden /> {tr('Filtered by')} {tr(SEL_LABEL[sel.dim])}: <b>{sel.label}</b></p>
        : applied.reason ? <p className="hw-filter hw-filter-off" data-testid={`${testid}-not-filtered`}><Filter size={13} aria-hidden /> {tr(applied.reason)}{/highlighted/.test(applied.reason) ? '' : ` ${tr('Showing all.')}`}</p> : null)}
      <div className="hw-body">{children}</div>
      {foot && <div className="hw-foot">{foot}</div>}
    </section>
  )
}
export function ViewToggle({ table, set, testid }: { table: boolean; set: (v: boolean) => void; testid: string }) {
  return <button type="button" className="hw-tool" aria-pressed={table} onClick={() => set(!table)} data-testid={`${testid}-table`} title={tr(table ? 'Show the chart' : 'Show as a table')}>
    {table ? <BarChart3 size={15} aria-hidden /> : <Table2 size={15} aria-hidden />}<span>{tr(table ? 'Chart' : 'Table')}</span></button>
}
export function OpenLink({ label, go, testid }: { label: string; go: () => void; testid: string }) {
  // Home is view only for a role given screens one by one (16 Dec): no way out to report screens it cannot open
  const { role } = useApp()
  if (isScreenBased(role.perms)) return null
  return <button type="button" className="hw-tool" onClick={go} data-testid={`${testid}-open`} title={tr(label)}><ExternalLink size={15} aria-hidden /><span>{tr('Report')}</span></button>
}
export function Empty({ children, kind = 'none' }: { children: ReactNode; kind?: 'none' | 'zero' | 'denied' }) {
  return <div className={`hw-empty hw-empty-${kind}`} role="status"><span className="hw-empty-art" aria-hidden /><p>{children}</p></div>
}

/* ---------- tooltips ---------- */
interface TipRow { label: string; value: string; tone?: string }
export function TipBox({ title, rows, hint }: { title: string; rows: TipRow[]; hint?: string }) {
  return <div className="hd-tip" role="status"><b>{title}</b>{rows.map(r => <div key={r.label} className="hd-tip-row"><span>{r.tone && <i style={{ background: r.tone }} aria-hidden />}{r.label}</span><span className="num">{r.value}</span></div>)}{hint && <em>{hint}</em>}</div>
}
export type TipProps = { active?: boolean; payload?: readonly { payload?: unknown }[] }

/* ---------- widgets ---------- */
export interface DashProps {
  scope: Scope; range: Range; sel: Selection | null; setSel: (s: Selection | null) => void; from: string
  widgets: WidgetCfg[]; edit: (cfg: WidgetCfg, i: number, n: number) => EditCtl | undefined
  allowed: (cfg: WidgetCfg) => boolean; classic: ReactNode; people: { docs: { days: number }[]; leaveReq: number; seeHr: boolean }
}
/** The columns each widget takes on a wide and a medium screen, so each row is full (fillRows). */
const FillCtx = createContext<Map<string, { wide: number; mid: number }>>(new Map())
export function HomeDash(p: DashProps) {
  const vis = p.widgets.filter(w => !w.hidden && p.allowed(w))
  // every row of widgets is full: the last widget in a row widens to the row's end (UX review 11 Dec)
  // round 3: a donut or legend card and a short bar list in one row share it equally
  const pair = vis.map(w => pairsEvenly(w.kind))
  const sizes: Size[] = vis.map(w => w.size), wide = fillRows(sizes, SPAN_WIDE, 12, pair), mid = fillRows(sizes, SPAN_MID, 12, pair)
  const fill = new Map(vis.map((w, i) => [w.id, { wide: wide[i], mid: mid[i] }]))
  return (
    <FillCtx.Provider value={fill}>
    <div className="hd-grid" data-testid="home-widgets">
      {vis.map((w, i) => <Widget key={w.id} {...p} cfg={w} edit={p.edit(w, i, vis.length)} />)}
      {!vis.length && <Empty>{tr('No widgets are shown. Choose Customize home to add some.')}</Empty>}
    </div>
    </FillCtx.Provider>
  )
}
function Widget(p: Omit<DashProps, 'edit' | 'widgets'> & { cfg: WidgetCfg; edit?: EditCtl }) {
  switch (p.cfg.kind) {
    case 'trend': return <TrendW {...p} />
    case 'branch': case 'category': case 'channel': case 'customers': case 'products': return <SalesBreakW {...p} />
    case 'ar-age': return <AgeW {...p} />
    case 'inventory': return <InventoryW {...p} />
    case 'stock-flow': return <FlowW {...p} />
    case 'attention': return <AttentionW {...p} />
    case 'margin-6m': return <MarginW {...p} />
    case 'ageing-both': return <AgeBothW {...p} />
    case 'daily-sales': return <DailyW {...p} />
    case 'quotes': return <QuoteW {...p} />
    case 'collected': return <CollectW {...p} />
    case 'cheques': return <ChequeW {...p} />
    case 'data-checks': return <CheckW {...p} />
    case 'slow-stock': return <SlowW {...p} />
    case 'supplier-time': return <SupplierW {...p} />
    case 'classic': return <Frame cfg={p.cfg} title="Your figures" meta={tr('Your role dashboard')} basis="list" sel={null} edit={p.edit} testid="home-dash">{p.classic}</Frame>
  }
}
export type WP = Omit<DashProps, 'edit' | 'widgets'> & { cfg: WidgetCfg; edit?: EditCtl }
export const toggleSel = (p: WP, dim: SelDim, value: string, label: string) => p.setSel(p.sel?.dim === dim && p.sel.value === value ? null : { dim, value, label, from: p.cfg.id })
export const isSel = (p: WP, dim: SelDim, value: string) => p.sel?.dim === dim && p.sel.value === value
export const dimmed = (p: WP, dim: SelDim, value: string) => p.sel?.dim === dim && p.sel.value !== value
const misWhere = (s: Selection | null) => {
  if (!s) return []
  const field = s.dim === 'category' ? 'category' : s.dim === 'customer' ? 'customerId' : s.dim === 'item' ? 'sku' : s.dim === 'channel' ? 'channel' : null
  return field ? [{ field, value: s.value, label: s.label }] : []
}
const misPeriod = (r: Range, sel: Selection | null) => {
  if (sel?.dim === 'month') { const [y, m] = sel.value.split('-').map(Number); return { from: `${sel.value}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), preset: 'custom', compare: 'previous' } }
  return { from: r.from, to: r.to, preset: r.id === '30d' ? 'custom' : r.id, compare: 'previous' }
}

/** What a gross profit with no figure says: Restricted when the role may not see cost (SME review 14 Dec), else no posted cost. */
const noGp = (s: { idx: { data: { costRestricted?: boolean } } }) => costRestricted(s.idx.data) ? tr('Restricted') : tr('not available: no posted cost')

/* Sales and gross profit by month: the dominant chart. */
function TrendW(p: WP) {
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const lang = getLang() // month names follow the reader's language, so they are worked out again when it changes
  const { data, applied } = useMemo(() => salesTrend(p.scope, p.range, p.sel), [p.scope, p.range, p.sel, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const any = data.some(d => Math.abs(d.net) > 0.004)
  const cc = currencyCode()
  const tip = ({ active, payload }: TipProps) => {
    const d = active ? (payload?.[0]?.payload as typeof data[number] | undefined) : undefined
    if (!d) return null
    const yoy = change(d.net, d.prevYear)
    return <TipBox title={d.name} rows={[
      { label: tr('Net sales'), value: money(d.net), tone: C.net }, { label: tr('Gross profit'), value: d.gp == null ? noGp(p.scope) : money(d.gp), tone: C.gp }, { label: tr('Gross margin'), value: pct(d.margin) },
      ...(d.uncostedNet && !costRestricted(p.scope.idx.data) ? [{ label: tr('Not costed yet'), value: money(d.uncostedNet) }] : []), { label: tr('Invoices'), value: String(d.invoices) },
      ...(d.prevYear != null ? [{ label: tr('Same month last year'), value: `${money(d.prevYear)}${yoy != null ? ` (${yoy > 0 ? '+' : ''}${pct(yoy, 0)})` : ''}`, tone: C.prior }] : []),
    ]} hint={tr('Click to filter the other widgets to this month')} />
  }
  const pick = (m?: string) => { const d = data.find(x => x.month === m); if (d) toggleSel(p, 'month', d.month, d.name) }
  const selMonth = p.sel?.dim === 'month' ? p.sel.value : null
  const go = () => openMisView('trend', { p: misPeriod(p.range, null), where: misWhere(p.sel) })
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(data)
  const thin = any && !table && tooThinForTrend(data, ['net'])
  return (
    <Frame compact={thin} cfg={p.cfg} title="Sales and gross profit trend" meta={`${tr('Net sales and gross profit by month')}${listComma()}${cc} ${tr('excl. VAT')} · ${tr('shaded: the selected period')}`} basis="period" applied={applied} sel={p.sel} edit={p.edit} testid="hw-trend"
      tools={<><ViewToggle table={table} set={setTable} testid="hw-trend" /><OpenLink label="Open Profitability by period" go={go} testid="hw-trend" /></>}
      foot={costRestricted(p.scope.idx.data) ? <span className="hw-legend" data-testid="hw-trend-restricted"><i style={{ background: C.net }} aria-hidden />{tr('Net sales')} <span className="muted">{tr('Gross profit is restricted for your role.')}</span></span>
        : <span className="hw-legend"><i style={{ background: C.net }} aria-hidden />{tr('Net sales')} <i className="ln" style={{ background: C.gp }} aria-hidden />{tr('Gross profit')} <span className="muted">{tr('Gross profit counts only lines with a posted cost.')}</span></span>}>
      {!any ? <Empty>{tr('No sales in the last twelve months for this scope.')}</Empty> : !table && tooThinForTrend(data, ['net'])
        ? <ThinTrend rows={data} of={data.length} testid="hw-trend-thin" series={costRestricted(p.scope.idx.data) ? [{ key: 'net', label: 'Net sales', fmt: money }] : [{ key: 'net', label: 'Net sales', fmt: money }, { key: 'gp', label: 'Gross profit', fmt: money }]} />
        : table
        ? <DataTable testid="hw-trend-tbl" caption={tr('Net sales and gross profit by month')} cols={[tr('Month'), tr('Net sales'), tr('Gross profit'), tr('Margin'), tr('Not costed'), tr('Same month last year')]}
          rows={data.map(d => ({ key: d.month, cells: [d.name, money(d.net), d.gp == null ? (costRestricted(p.scope.idx.data) ? tr('Restricted') : '–') : money(d.gp), pct(d.margin), d.uncostedNet && !costRestricted(p.scope.idx.data) ? money(d.uncostedNet) : '–', d.prevYear != null ? money(d.prevYear) : '–'], on: () => pick(d.month), sel: selMonth === d.month }))} />
        // round 8: the chart fills its card (hw-chart-fill), so a taller neighbour leaves no empty band under it
        : <div className="hw-chart hw-chart-fill" style={{ height: p.cfg.size === 's' ? 230 : 300 }}>
          <ResponsiveContainer width="100%" height="100%">
            {p.cfg.viz === 'line'
              ? <LineChart data={data} margin={{ top: 20, right: 12, bottom: 0, left: 0 }} onClick={(e: { activeLabel?: string | number; activeTooltipIndex?: number | string | null }) => pick(data[Number(e?.activeTooltipIndex)]?.month)} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={C.grid} />
                <XAxis reversed={isRtl()} dataKey="name" tick={axisTick} tickLine={false} interval="preserveStartEnd" />
                <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={axisNum} width={48} axisLine={false} tickLine={false} label={{ value: cc, position: 'top', offset: 8, fontSize: 11, fill: 'var(--hd-axis)' }} />
                <Tooltip content={tip} />
                <Line dataKey="net" name={tr('Net sales')} stroke={C.net} strokeWidth={2.5} dot={{ r: 3 }} {...anim} />
                <Line dataKey="gp" name={tr('Gross profit')} stroke={C.gp} strokeWidth={2.5} dot={{ r: 3 }} {...anim} />
              </LineChart>
              : <ComposedChart data={data} margin={{ top: 20, right: 12, bottom: 0, left: 0 }} onClick={(e: { activeTooltipIndex?: number | string | null }) => pick(data[Number(e?.activeTooltipIndex)]?.month)} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={C.grid} />
                <XAxis reversed={isRtl()} dataKey="name" tick={axisTick} tickLine={false} interval="preserveStartEnd" />
                <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={axisNum} width={48} axisLine={false} tickLine={false} label={{ value: cc, position: 'top', offset: 8, fontSize: 11, fill: 'var(--hd-axis)' }} />
                <Tooltip content={tip} cursor={{ fill: 'rgba(50,117,204,.08)' }} />
                <ReferenceLine y={0} stroke="var(--hd-axis)" />
                <Bar dataKey="net" name={tr('Net sales')} radius={[6, 6, 0, 0]} maxBarSize={34} cursor="pointer" {...anim}>
                  {data.map(d => <Cell key={d.month} fill={C.net} fillOpacity={selMonth ? (selMonth === d.month ? 1 : 0.3) : d.inPeriod ? 1 : 0.42} stroke={selMonth === d.month ? 'var(--hd-sel)' : undefined} strokeWidth={selMonth === d.month ? 2 : 0} />)}
                </Bar>
                <Line dataKey="gp" name={tr('Gross profit')} stroke={C.gp} strokeWidth={2.5} dot={{ r: 3, fill: C.gp }} activeDot={{ r: 5 }} {...anim} />
              </ComposedChart>}
          </ResponsiveContainer>
        </div>}
    </Frame>
  )
}

/* Branch, category, channel, customer and product breakdowns of sales. */
const BREAK: Record<string, { dim: 'branch' | 'category' | 'channel' | 'customer' | 'item'; title: string; mis: string }> = {
  branch: { dim: 'branch', title: 'Branch performance', mis: 'branch' }, category: { dim: 'category', title: 'Sales by category', mis: 'category' },
  channel: { dim: 'channel', title: 'Sales channel mix', mis: 'channel' }, customers: { dim: 'customer', title: 'Top customers', mis: 'customer' }, products: { dim: 'item', title: 'Top products', mis: 'item' },
}
function SalesBreakW(p: WP) {
  const b = BREAK[p.cfg.kind]
  const { openDrawer } = useApp()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const measure = p.cfg.measure ?? 'net'
  const donut = p.cfg.viz === 'donut'
  const lang = getLang() // round 8: "Not set" and "Others" in the reader's language
  const r = useMemo(() => salesBy(p.scope, p.range, b.dim, measure, p.sel, { top: p.cfg.top ?? (donut ? 6 : 8), others: donut }), [p.scope, p.range, b.dim, measure, p.sel, p.cfg.top, donut, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const mLabel = measure === 'gp' ? tr('Gross profit') : tr('Net sales')
  const color = p.cfg.theme !== 'auto' ? widgetTheme(p.cfg.theme, 'blue').chart : measure === 'gp' ? C.gp : C.net
  const title = b.title.replace('Sales by', measure === 'gp' ? 'Gross profit by' : 'Sales by')
  const testid = `hw-${p.cfg.id}`
  const pick = (s: Slice) => { if (s.key !== '__others') toggleSel(p, b.dim, s.key, s.name) }
  const source = b.dim === 'customer' ? (s: Slice) => openDrawer({ kind: 'party', type: 'customers', id: s.key }) : b.dim === 'item' ? (s: Slice) => openDrawer({ kind: 'item', sku: s.key }) : undefined
  const go = () => openMisView(b.mis, { p: misPeriod(p.range, p.sel), where: misWhere(p.sel?.dim === b.dim ? null : p.sel) })
  const single = b.dim === 'branch' && r.rows.length === 1 && p.scope.branch !== 'all'
  // branch figures are by selling branch; VAT 201 box 1 adds up every branch in an emirate, so say which this is (UAT 11 Dec)
  const meta = `${mLabel}${listComma()}${currencyCode()} ${tr('excl. VAT')} · ${tr(p.range.label)}${b.dim === 'branch' ? ` · ${tr('by selling branch, less credit notes')}` : ''}`
  const tipFor = (s: Slice) => <TipBox title={s.name} rows={[
    { label: mLabel, value: money(s.value), tone: color }, ...(s.share != null ? [{ label: tr('Share of total'), value: pct(s.share) }] : []),
    ...(measure === 'net' && s.margin != null ? [{ label: tr('Gross margin'), value: pct(s.margin) }] : []),
    ...(s.prev != null ? [{ label: tr('Previous period'), value: `${money(s.prev)} (${(change(s.value, s.prev) ?? 0) > 0 ? '+' : ''}${pct(change(s.value, s.prev), 0)})`, tone: C.prior }] : s.key !== '__others' ? [{ label: tr('Previous period'), value: tr('none') }] : []),
    ...(s.others ? [{ label: tr('Groups inside'), value: String(s.others) }] : []),
  ]} hint={s.key === '__others' ? tr('Smaller groups together; see the table for each one') : tr('Click to filter the other widgets')} />
  const tip = ({ active, payload }: TipProps) => { const s = active ? payload?.[0]?.payload as Slice | undefined : undefined; return s ? tipFor(s) : null }
  return (
    <Frame cfg={p.cfg} title={title} meta={meta} basis="period" applied={r.applied} sel={p.sel} edit={p.edit} testid={testid} few={!table && (single || (!donut && fewBars(r.rows.length)))}
      tools={<><ViewToggle table={table} set={setTable} testid={testid} /><OpenLink label={`Open ${b.title}`} go={go} testid={testid} /></>}
      foot={measure === 'gp' && costRestricted(p.scope.idx.data) ? <span className="muted" data-testid={`${testid}-restricted`}>{tr('Gross profit is restricted for your role.')}</span> : r.uncostedNet && measure === 'gp' ? <span className="muted">{money(r.uncostedNet)} {tr('of sales is not costed yet and is left out of gross profit.')}</span> : r.more && !donut ? <span className="muted">{tr('Top')} {r.rows.length} {tr('of')} {r.rows.length + r.more}. {tr('The report lists all.')}</span> : undefined}>
      {!r.rows.length ? <Empty>{tr(measure === 'gp' && costRestricted(p.scope.idx.data) ? 'Gross profit is restricted for your role.' : measure === 'gp' && r.uncostedNet ? 'Gross profit is not available: the sales in this period have no posted cost yet.' : p.sel ? 'No sales match the selection in this period.' : 'No sales in this period for this scope.')}</Empty>
        : single ? <div className="hw-single"><b>{r.rows[0].name}</b><span className="hw-big num">{money(r.rows[0].value)}</span><span className="muted">{tr('One branch is in scope. Choose All branches in the top bar to compare branches.')}</span></div>
        : table ? <DataTable testid={`${testid}-tbl`} caption={title} cols={[tr(SEL_LABEL[b.dim]), mLabel, tr('Share'), tr('Previous period'), ...(measure === 'net' ? [tr('Margin')] : [])]}
          rows={r.rows.map(s => ({ key: s.key, cells: [s.name, money(s.value), pct(s.share), s.prev != null ? money(s.prev) : '–', ...(measure === 'net' ? [pct(s.margin)] : [])], on: s.key === '__others' ? undefined : () => pick(s), sel: isSel(p, b.dim, s.key), open: source && s.key !== '__others' ? () => source(s) : undefined }))} />
        : donut && r.rows.every(s => s.value >= 0) ? <Donut rows={r.rows} total={r.total} label={mLabel} tip={tip} pick={pick} isSel={s => isSel(p, b.dim, s.key)} anySel={p.sel?.dim === b.dim} testid={testid} />
        : <RankBars rows={r.rows} color={color} tip={tip} pick={pick} isSel={s => isSel(p, b.dim, s.key)} dim={s => dimmed(p, b.dim, s.key)} open={source} testid={testid} small={p.cfg.size === 's'} />}
    </Frame>
  )
}

/** Horizontal bars, largest first, with the value written at the end of each bar. */
export function RankBars({ rows, color, tip, pick, isSel, dim, open, testid, small }: { rows: Slice[]; color: string; tip: (x: TipProps) => ReactNode; pick: (s: Slice) => void; isSel: (s: Slice) => boolean; dim: (s: Slice) => boolean; open?: (s: Slice) => void; testid: string; small?: boolean }) {
  // 20 Dec: each name in full, on as many lines as it needs; the chart grows so the lines never overlap
  const axisW = small ? 96 : 150
  const lines = mostLines(rows.map(s => s.name), axisW - 6)
  const h = Math.max(rankBarsHeight(rows.length), rows.length * (lines * LINE_H + 12) + 16)
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart(rows).anim
  return (
    <div className="hw-rank">
      <div className="hw-chart" style={{ height: h }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: isRtl() ? 4 : 52, bottom: 4, left: isRtl() ? 52 : 4 }} accessibilityLayer>
            <CartesianGrid horizontal={false} stroke={C.grid} />
            <XAxis reversed={isRtl()} type="number" hide domain={[0, 'dataMax']} />
            <YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" tick={t => <WrapTick {...t} axis="y" px={axisW} {...axisTick} />} width={axisW} interval={0} axisLine={false} tickLine={false} />
            <Tooltip content={tip} cursor={{ fill: 'rgba(112,81,217,.07)' }} />
            <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={22} cursor="pointer" onClick={(d: { payload?: Slice }) => d.payload && pick(d.payload)} {...anim}>
              {rows.map(s => <Cell key={s.key} fill={color} fillOpacity={dim(s) ? 0.3 : 1} stroke={isSel(s) ? 'var(--hd-sel)' : undefined} strokeWidth={isSel(s) ? 2 : 0} />)}
              <LabelList dataKey="value" position="right" formatter={(v: unknown) => compact(Number(v))} className="hw-barlabel" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* the same bars as buttons: keyboard and screen-reader users select from here */}
      <ul className="hw-srlist" aria-label={tr('Select a bar')}>
        {rows.map(s => <li key={s.key}><button type="button" aria-pressed={isSel(s)} onClick={() => pick(s)} data-testid={`${testid}-pick-${s.key}`}>{s.name}: {money(s.value)}{s.share != null ? `, ${pct(s.share)}` : ''}</button>
          {open && <button type="button" onClick={() => open(s)}>{tr('Open')} {s.name}</button>}</li>)}
      </ul>
    </div>
  )
}

/** A donut with the total in the middle and a legend of buttons with each slice's value and share. */
function Donut({ rows, total, label, tip, pick, isSel, anySel, testid, colors = SLICES }: { rows: Slice[]; total: number; label: string; tip: (x: TipProps) => ReactNode; pick: (s: Slice) => void; isSel: (s: Slice) => boolean; anySel: boolean; testid: string; colors?: readonly string[] }) {
  const [hover, setHover] = useState<Slice | null>(null)
  const [others, setOthers] = useState(false)
  const shown = hover ?? rows.find(isSel) ?? null
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart(rows).anim
  return (
    <div className="hw-donut">
      <div className="hw-donut-chart" data-testid={`${testid}-donut`}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer>
            <Tooltip content={tip} />
            <Pie data={rows} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="92%" paddingAngle={1.5} stroke="var(--hd-card)" strokeWidth={2} {...anim}
              onMouseEnter={(d: { payload?: Slice }) => setHover(d.payload ?? null)} onMouseLeave={() => setHover(null)} onClick={(d: { payload?: Slice }) => d.payload && (d.payload.key === '__others' ? setOthers(o => !o) : pick(d.payload))} cursor="pointer">
              {rows.map((s, i) => <Cell key={s.key} fill={s.key === '__others' ? '#9AA8BC' : colors[i % colors.length]} fillOpacity={anySel && !isSel(s) ? 0.35 : 1} />)}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="hw-donut-center" aria-live="polite">
          <span>{shown ? clip(shown.name, 16) : tr('Total')}</span>
          <b className="num">{short(shown ? shown.value : total)}</b>
          <span>{shown ? pct(shown.share) : label}</span>
        </div>
      </div>
      <ul className="hw-legend-list" aria-label={`${label}: ${tr('legend')}`}>
        {rows.map((s, i) => <li key={s.key}>
          <button type="button" className={cx('hw-leg', isSel(s) && 'on', anySel && !isSel(s) && 'off')} aria-pressed={s.key === '__others' ? others : isSel(s)} onClick={() => s.key === '__others' ? setOthers(o => !o) : pick(s)}
            onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(s)} onBlur={() => setHover(null)} data-testid={`${testid}-leg-${s.key}`}>
            <i style={{ background: s.key === '__others' ? '#9AA8BC' : colors[i % colors.length] }} aria-hidden /><span className="hw-leg-name">{s.name}</span>
            <span className="hw-leg-val num">{short(s.value)}</span><span className="hw-leg-pct num">{pct(s.share, 0)}</span>
            {s.key === '__others' && (others ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />)}
          </button>
        </li>)}
      </ul>
      {others && <p className="hw-others muted" data-testid={`${testid}-others`}>{tr('Others are the smaller groups. Switch to Table, or open the report, to see each one.')}</p>}
    </div>
  )
}

/** The day limits of an ageing widget, the same choice as on the ageing reports. */
const AgePick = ({ ages, testid }: { ages: ReturnType<typeof useAgeBounds>; testid: string }) => <div className="age-pick"><AgeBucketPicker key={ages.key} value={ages.key} onChange={ages.set} testid={testid} /></div>

/* Receivables by days past due: ordered bars, or a donut of how the money owed splits by age. */
function AgeW(p: WP) {
  const ages = useAgeBounds('ar')
  const goReport = useGoReport()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const r = useMemo(() => receivablesAgeing(p.scope, p.sel, ages.bounds), [p.scope, p.sel, ages.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const bucketIndex = (name: string) => r.rows.findIndex(d => d.name === name)
  const slices = useMemo(() => r.rows.filter(d => d.value > 0.004).map((d): Slice => ({ key: d.name, name: bandName(d.name), value: d.value, net: d.value, gp: 0, margin: null, share: d.share, prev: null, count: d.count })), [r, getLang()]) // eslint-disable-line react-hooks/exhaustive-deps
  const lateColor = (name: string) => C.late[bandTone(bucketIndex(name), r.rows.length)]
  const go = () => goReport('receivables-aging', { branch: p.scope.branch })
  // a bar or slice lists the invoices in it, beside the chart (dashboard ideas, 23 Dec); the report keeps its own button
  const [panel, show] = useList(), { openDrawer } = useApp()
  const list = (name: string) => show(invoiceList(ageingInvoices(p.scope, p.sel, bucketIndex(name), ages.bounds), `${tr('Receivables')}: ${bandName(name)}`, openDrawer))
  const tip = ({ active, payload }: TipProps) => { const d = active ? payload?.[0]?.payload as typeof r.rows[number] | undefined : undefined
    return d ? <TipBox title={bandName(d.name)} rows={[{ label: tr('Balance due'), value: money(d.value) }, { label: tr('Share of receivables'), value: pct(d.share) }, { label: tr('Invoices'), value: String(d.count) }]} hint={tr('Click to list the invoices')} /> : null }
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(r.rows)
  return (
    <Frame cfg={p.cfg} title="Receivables ageing" meta={`${tr('Unpaid invoices incl. VAT')}${listComma()}${currencyCode()} · ${money(r.total)} ${tr('open')}${listComma()}${money(r.overdue)} ${tr('overdue')}`} basis="balance" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-ar-age"
      tools={<><ViewToggle table={table} set={setTable} testid="hw-ar-age" /><OpenLink label="Open Receivables Ageing" go={go} testid="hw-ar-age" /></>}>
      {r.total > 0.004 && <AgePick ages={ages} testid="hw-ar-age-buckets" />}
      {r.total <= 0.004 ? <Empty kind="zero">{tr('Nothing is owed by customers today. Every invoice in this scope is paid.')}</Empty> : table
        ? <DataTable testid="hw-ar-age-tbl" caption={tr('Receivables ageing')} cols={[tr('Days past due'), tr('Balance'), tr('Share'), tr('Invoices')]} rows={r.rows.map(d => ({ key: d.name, cells: [bandName(d.name), money(d.value), pct(d.share), String(d.count)], on: d.count ? () => list(d.name) : undefined }))} />
        : p.cfg.viz === 'donut'
        ? <Donut rows={slices} total={r.total} label={tr('Owed')} tip={({ active, payload }: TipProps) => { const d = active ? payload?.[0]?.payload as Slice | undefined : undefined
            return d ? <TipBox title={d.name} rows={[{ label: tr('Balance due'), value: money(d.value) }, { label: tr('Share of receivables'), value: pct(d.share) }, { label: tr('Invoices'), value: String(d.count) }]} hint={tr('Click to list the invoices')} /> : null }}
            pick={s => list(s.key)} isSel={() => false} anySel={false} testid="hw-ar-age" colors={slices.map(x => lateColor(x.key))} />
        : <div className="hw-chart" style={{ height: r.rows.length > 5 ? 250 : 210 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={r.rows} margin={{ top: 22, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis reversed={isRtl()} dataKey="name" tick={{ ...axisTick, fontSize: 11 }} tickLine={false} interval={0} {...slant(r.rows.length)} tickFormatter={(v: string) => isRtl() ? bandName(v) : v.replace(' days', 'd')} />
              <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={axisNum} width={44} axisLine={false} tickLine={false} />
              <Tooltip content={tip} cursor={{ fill: 'rgba(181,118,22,.08)' }} />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={40} cursor="pointer" onClick={(d: { payload?: { name: string } }) => d.payload && list(d.payload.name)} {...anim}>
                {r.rows.map((d, i) => <Cell key={d.name} fill={C.late[bandTone(i, r.rows.length)]} />)}
                <LabelList dataKey="value" position="top" formatter={(v: unknown) => (Number(v) ? compact(Number(v)) : '')} className="hw-barlabel" />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <ul className="hw-srlist" aria-label={tr('Select a bar')}>{r.rows.filter(d => d.count).map(d => <li key={d.name}><button type="button" onClick={() => list(d.name)} data-testid={`hw-ar-age-pick-${bucketIndex(d.name)}`}>{bandName(d.name)}: {money(d.value)}</button></li>)}</ul>
        </div>}
      {panel}
    </Frame>
  )
}

/* Stock value today by warehouse or category. */
function InventoryW(p: WP) {
  const goReport = useGoReport()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const by = (p.cfg.dim === 'category' ? 'category' : 'warehouse') as 'warehouse' | 'category'
  const donut = p.cfg.viz === 'donut'
  const lang = getLang() // round 8: "Not set" and "Others" in the reader's language
  const r = useMemo(() => inventoryBy(p.scope, by, p.sel, p.cfg.top ?? (donut ? 6 : 8)), [p.scope, by, p.sel, p.cfg.top, donut, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const color = p.cfg.theme !== 'auto' ? widgetTheme(p.cfg.theme, 'violet').chart : C.cost
  const testid = `hw-${p.cfg.id}`
  const title = by === 'category' ? 'Inventory value by category' : 'Inventory value by warehouse'
  const go = () => goReport('stock-valuation', { branch: p.scope.branch, warehouse: p.scope.warehouse, ...(p.sel?.dim === 'category' ? { category: p.sel.value } : {}) })
  const pick = (s: Slice) => { if (by === 'category') toggleSel(p, 'category', s.key, s.name) }
  const tip = ({ active, payload }: TipProps) => { const s = active ? payload?.[0]?.payload as Slice | undefined : undefined
    return s ? <TipBox title={s.name} rows={[{ label: tr('Value at average cost'), value: money(s.value), tone: color }, { label: tr('Share of stock value'), value: pct(s.share) }]} hint={by === 'category' ? tr('Click to filter the other widgets') : undefined} /> : null }
  return (
    <Frame cfg={p.cfg} title={title} meta={`${tr('Quantity on hand × average cost')}${listComma()}${currencyCode()} · ${money(r.total)}`} basis="balance" applied={r.applied} sel={p.sel} edit={p.edit} testid={testid} few={!table && !donut && fewBars(r.rows.length)}
      tools={<><ViewToggle table={table} set={setTable} testid={testid} /><OpenLink label="Open Stock on Hand & Valuation" go={go} testid={testid} /></>}>
      {!r.whs ? <Empty>{tr('No warehouse in this scope.')}</Empty> : !r.rows.length ? <Empty kind="zero">{tr('No stock on hand in this scope today.')}</Empty> : table
        ? <DataTable testid={`${testid}-tbl`} caption={tr(title)} cols={[tr(by === 'category' ? 'Category' : 'Warehouse'), tr('Value'), tr('Share')]} rows={r.rows.map(s => ({ key: s.key, cells: [s.name, money(s.value), pct(s.share)], on: by === 'category' ? () => pick(s) : undefined, sel: isSel(p, 'category', s.key) }))} />
        : donut ? <Donut rows={r.rows} total={r.total} label={tr('Stock value')} tip={tip} pick={pick} isSel={s => by === 'category' && isSel(p, 'category', s.key)} anySel={by === 'category' && p.sel?.dim === 'category'} testid={testid} />
        : <RankBars rows={r.rows} color={color} tip={tip} pick={pick} isSel={s => by === 'category' && isSel(p, 'category', s.key)} dim={s => by === 'category' && dimmed(p, 'category', s.key)} testid={testid} small={p.cfg.size === 's'} />}
    </Frame>
  )
}

/* Value received and issued each month, with transfers, at cost. */
function FlowW(p: WP) {
  const goReport = useGoReport()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const lang = getLang() // month names in the reader's language
  const r = useMemo(() => stockFlow(p.scope, 6, p.sel), [p.scope, p.sel, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const hidden = costRestricted(p.scope.idx.data)
  const any = !hidden && r.data.some(d => d.received || d.issued || d.transfersIn || d.transfersOut)
  const selMonth = p.sel?.dim === 'month' ? p.sel.value : null
  const go = () => goReport('ledger', { branch: p.scope.branch, warehouse: p.scope.warehouse, from: `${r.data[0]?.month ?? p.scope.today.slice(0, 7)}-01`, to: p.scope.today })
  const series = [{ k: 'received', label: 'Received', c: C.gp }, { k: 'issued', label: 'Issued (net of returns)', c: C.cost }, { k: 'transfersIn', label: 'Transfers in', c: '#7FC4C0' }, { k: 'transfersOut', label: 'Transfers out', c: '#B7A8F0' }] as const
  const tip = ({ active, payload }: TipProps) => { const d = active ? payload?.[0]?.payload as typeof r.data[number] | undefined : undefined
    return d ? <TipBox title={d.name} rows={series.map(s => ({ label: tr(s.label), value: money(d[s.k]), tone: s.c }))} /> : null }
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(r.data)
  return (
    <Frame cfg={p.cfg} title="Stock received and issued" meta={`${tr('Value at cost by month')}${listComma()}${currencyCode()} · ${tr('last 6 months')}`} basis="period" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-stock-flow"
      tools={<><ViewToggle table={table} set={setTable} testid="hw-stock-flow" /><OpenLink label="Open the Stock Movement Ledger" go={go} testid="hw-stock-flow" /></>}
      foot={<span className="hw-legend">{series.map(s => <span key={s.k}><i style={{ background: s.c }} aria-hidden />{tr(s.label)}</span>)}</span>}>
      {hidden ? <Empty><span data-testid="hw-stock-flow-restricted">{tr('Restricted')}: {tr('Stock values at cost are not shown for your role.')}</span></Empty> : !any ? <Empty>{tr('No stock received or issued in the last six months for this scope.')}</Empty> : table
        ? <DataTable testid="hw-stock-flow-tbl" caption={tr('Stock received and issued')} cols={[tr('Month'), ...series.map(s => tr(s.label))]} rows={r.data.map(d => ({ key: d.month, cells: [d.name, ...series.map(s => money(d[s.k]))], sel: selMonth === d.month }))} />
        : <div className="hw-chart" style={{ height: 230 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={r.data} margin={{ top: 20, right: 8, bottom: 0, left: 0 }} accessibilityLayer barGap={2}>
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis reversed={isRtl()} dataKey="name" tick={axisTick} tickLine={false} />
              <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={axisNum} width={44} axisLine={false} tickLine={false} label={{ value: currencyCode(), position: 'top', offset: 8, fontSize: 11, fill: 'var(--hd-axis)' }} />
              <Tooltip content={tip} cursor={{ fill: 'rgba(8,127,131,.07)' }} />
              {series.map(s => <Bar key={s.k} dataKey={s.k} name={tr(s.label)} fill={s.c} radius={[4, 4, 0, 0]} maxBarSize={16} {...anim}>
                {r.data.map(d => <Cell key={d.month} fillOpacity={selMonth && selMonth !== d.month ? 0.3 : 1} />)}
              </Bar>)}
            </BarChart>
          </ResponsiveContainer>
        </div>}
    </Frame>
  )
}

/* What needs attention, each line with its next step. Only what the role may open. */
interface Att { id: string; tone: 'red' | 'amber' | 'blue' | 'teal'; icon: ReactNode; title: string; detail: string; count: number; act?: { label: string; run: () => void }; open?: { label: string; run: () => void; /** names a customer or supplier: shown in full, on more lines if needed (20 Dec) */ full?: boolean }[] }
function AttentionW(p: WP) {
  const app = useApp()
  const { idx, data, can, shown, pagesOf, navigate, openDrawer, user } = app
  const goReport = useGoReport()
  const opens = (m: Parameters<typeof shown>[0], pg: string) => (m === 'reports' || shown(m)) && pagesOf(m).some(x => x.id === pg)
  const seeFin = shown('finance'), seeInv = shown('inventory'), seePO = shown('procurement'), seeSales = shown('sales')
  const lang = getLang() // round 9: the lines follow the reader's language
  const items = useMemo(() => {
    const out: Att[] = []
    const s = p.scope
    if (seeFin) {
      const late = openInvoices(s).filter(i => i.late > 0).sort((a, b) => b.balance * b.late - a.balance * a.late)
      if (late.length) out.push({ id: 'overdue', tone: late.some(i => i.late > 60) ? 'red' : 'amber', icon: <Wallet size={17} />, title: attTitle(late.length, 'overdue invoice', 'overdue invoices'),
        detail: overdueDetail(money(late.reduce((a, i) => a + i.balance, 0)), late.slice().sort((a, b) => b.late - a.late)[0].no, late.slice().sort((a, b) => b.late - a.late)[0].late), count: late.length,
        act: { label: 'Receivables', run: () => goReport('receivables-aging', { branch: s.branch }) },
        open: late.slice(0, 3).map(i => ({ label: `${i.no} · ${i.customer} · ${short(i.balance)}`, full: true, run: () => openDrawer({ kind: 'invoice', id: i.id }) })) })
      // a bank or cash account below zero, named with its balance (UAT 11 Dec: 1110 at minus 336.03 with no warning)
      const bal = balances(idx, journalFor(idx), null, s.today)
      const od = overdrawnAccounts(idx.data.accounts, c => bal.get(c)?.net ?? 0)
      if (od.length) out.push({ id: 'overdrawn', tone: 'red', icon: <AlertTriangle size={17} />, title: attTitle(od.length, 'bank or cash account below zero', 'bank and cash accounts below zero'),
        detail: overdrawnDetail(od.map(a => `${a.code} ${a.name} ${money(a.balance)}`)), count: od.length,
        act: opens('finance', 'bank') ? { label: 'Bank & Cash', run: () => navigate({ module: 'finance', page: 'bank' } as Route) } : undefined })
      let due = 0, n = 0
      for (const bl of data.bills) { if (bl.date > s.today || (s.branch !== 'all' && bl.branchId !== s.branch)) continue; const bal = billBalance(bl); if (bal <= 0) continue; const d = daysBetween(s.today, bl.dueDate); if (d >= 0 && d <= 14) { due += bal; n++ } }
      if (n) out.push({ id: 'ap-due', tone: 'blue', icon: <ReceiptText size={17} />, title: apDueTitle(n), detail: apDueDetail(money(due)), count: n,
        act: opens('finance', 'bills') ? { label: 'Bills', run: () => navigate({ module: 'finance', page: 'bills' }) } : undefined })
    }
    if (seeInv) {
      const low = lowStockRows(s)
      if (low.length) out.push({ id: 'low', tone: 'red', icon: <PackageSearch size={17} />, title: attTitle(low.length, 'location below reorder level', 'locations below reorder level'),
        detail: lowDetail(new Set(low.map(r => r.sku)).size, low.slice().sort((a, b) => b.shortfall - a.shortfall)[0].sku), count: low.length,
        act: { label: 'Low Stock', run: () => goReport('low-stock', { branch: s.branch, warehouse: s.warehouse }) },
        open: low.slice().sort((a, b) => b.shortfall - a.shortfall).slice(0, 3).map(r => ({ label: `${r.sku} · ${idx.whs.get(r.wh)?.name ?? r.wh} · ${fmtQty(r.available)}/${fmtQty(r.reorder)}`, run: () => openDrawer({ kind: 'item', sku: r.sku }) })) })
      // transfers not yet received in full: the one item the Overview list had that this list lacked, so Home keeps a single
      // Needs attention list with every kind of item (review 11 Dec, batch 6). Round 9 (UAT retest): every transfer with
      // quantity still on the way, a partly received one and one dispatched today too, as the Stock in transit tile counts them
      const tr0 = reportById('in-transit')?.build({ idx, f: { ...defaultFilters(), branch: s.branch, warehouse: s.warehouse, asOf: s.today }, open: openDrawer }).rows ?? []
      const docs = transitAttention(tr0.map(r => ({ ...r, _tid: r._tid as string, transfer: String(r.transfer), from: String(r.from ?? ''), to: String(r.to ?? ''), days: Number(r.days), received: Number(r.received), outstanding: Number(r.outstanding) })))
      if (docs.length) out.push({ id: 'transit', tone: 'blue', icon: <Truck size={17} />, title: attTitle(docs.length, 'transfer still in transit', 'transfers still in transit'),
        detail: transitDetail(docs[0].row.transfer, docs[0].row.days), count: docs.length,
        act: { label: 'Stock in Transit', run: () => goReport('in-transit', { branch: s.branch, warehouse: s.warehouse }) },
        open: docs.slice(0, 3).map(({ row: r, partly }) => ({ label: `${r.transfer} · ${r.from} → ${r.to}${partly ? ` · ${tr('partly received')}` : ''}`, run: () => openDrawer({ kind: 'transfer', id: r._tid }) })) })
    }
    if (seePO) {
      const rows = (reportById('procurement-status')?.build({ idx, f: { ...defaultFilters(), branch: s.branch, warehouse: s.warehouse, asOf: s.today }, open: openDrawer }).rows ?? []).filter(r => r.outstanding > 0)
      const pos = new Set(rows.map(r => r.po)), late = new Set(rows.filter(r => r.overdue > 0).map(r => r.po))
      if (pos.size) out.push({ id: 'po', tone: late.size ? 'amber' : 'teal', icon: <Truck size={17} />, title: attTitle(pos.size, 'purchase order to receive', 'purchase orders to receive'),
        detail: poDetail(late.size), count: pos.size,
        act: { label: 'Purchase', run: () => goReport('procurement-status', { branch: s.branch }) } })
    }
    if (seeSales) {
      const whs = new Set(idx.data.warehouses.filter(w => (s.branch === 'all' || w.branchId === s.branch) && (s.warehouse === 'all' || w.id === s.warehouse)).map(w => w.id))
      const so = idx.data.salesOrders.filter(o => (o.status === 'Confirmed' || o.status === 'Partly delivered') && whs.has(o.wh))
      if (so.length) out.push({ id: 'so', tone: 'teal', icon: <CalendarClock size={17} />, title: attTitle(so.length, 'sales order to deliver', 'sales orders to deliver'), detail: tr('Confirmed and not yet delivered in full.'), count: so.length,
        act: opens('sales', 'orders') ? { label: 'Orders', run: () => navigate({ module: 'sales', page: 'orders' } as Route) } : undefined })
      const hold = idx.data.salesOrders.filter(o => o.status === 'On credit hold' && whs.has(o.wh))
      if (hold.length) out.push({ id: 'hold', tone: 'amber', icon: <AlertTriangle size={17} />, title: attTitle(hold.length, 'order on credit hold', 'orders on credit hold'), detail: tr('Waiting for a credit decision.'), count: hold.length,
        act: opens('sales', 'orders') ? { label: 'Orders', run: () => navigate({ module: 'sales', page: 'orders' } as Route) } : undefined })
    }
    const pend = pendingFor(data, user).length
    if (pend && opens('reports', 'approvals')) out.push({ id: 'approvals', tone: 'blue', icon: <CheckSquare size={17} />, title: attTitle(pend, 'approval waiting for you', 'approvals waiting for you'), detail: tr('Documents waiting for your decision.'), count: pend,
      act: { label: 'My Tasks', run: () => navigate({ module: 'reports', page: 'approvals' } as Route) } })
    if (p.people.seeHr) {
      const soon = p.people.docs.filter(d => d.days < 60)
      if (soon.length) out.push({ id: 'docs', tone: soon.some(d => d.days < 15) ? 'red' : 'amber', icon: <IdCard size={17} />, title: attTitle(soon.length, 'document expiring', 'documents expiring'), detail: tr('Visas, IDs and permits within 60 days.'), count: soon.length,
        act: opens('hr', 'documents') ? { label: 'Documents', run: () => navigate({ module: 'hr', page: 'documents' } as Route) } : undefined })
      if (p.people.leaveReq) out.push({ id: 'leave', tone: 'blue', icon: <ClipboardList size={17} />, title: attTitle(p.people.leaveReq, 'leave request to review', 'leave requests to review'), detail: tr('Waiting for a decision.'), count: p.people.leaveReq,
        act: opens('hr', 'leave') ? { label: 'Leave', run: () => navigate({ module: 'hr', page: 'leave' } as Route) } : undefined })
    }
    return out
    // round 9: the lines are worked out again when the language changes (they stayed English after switching to Arabic)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.scope, data, user, p.people, seeFin, seeInv, seePO, seeSales, can, lang])
  return (
    <Frame cfg={p.cfg} title="Needs attention" meta={tr('What the team can act on now')} basis="list" sel={null} edit={p.edit} testid="hw-attention">
      {!items.length ? <Empty kind="zero">{tr('Nothing needs attention right now.')}</Empty> : <ul className="att-list">
        {items.map(a => <li key={a.id} className={`att att-${a.tone}`} data-testid={`hw-att-${a.id}`}>
          <span className="att-icon" aria-hidden>{a.icon}</span>
          <div className="att-text"><b>{a.title}</b><span>{a.detail}</span>
            {a.open?.length ? <span className="att-links">{a.open.map(o => <button key={o.label} type="button" className={cx('att-link', o.full && 'att-link-full')} title={o.label} onClick={o.run}>{o.label}</button>)}</span> : null}</div>
          {a.act && <button type="button" className="att-act" onClick={a.act.run}>{tr(a.act.label)} <ExternalLink size={13} aria-hidden /></button>}
        </li>)}
      </ul>}
    </Frame>
  )
}

/** The readable table behind a chart. A row's first cell selects it, like clicking its bar. */
export function DataTable({ caption, cols, rows, testid }: { caption: string; cols: string[]; rows: { key: string; cells: string[]; on?: () => void; sel?: boolean; open?: () => void }[]; testid: string }) {
  return (
    <div className="hw-table-wrap"><table className="hw-table" data-testid={testid}>
      <caption className="sr-only">{caption}</caption>
      <thead><tr>{cols.map((c, i) => <th key={c} scope="col" className={i ? 'num' : undefined}>{c}</th>)}{rows.some(r => r.open) && <th><span className="sr-only">{tr('Open')}</span></th>}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.key} className={r.sel ? 'sel' : undefined}>
        {r.cells.map((c, i) => i === 0 ? <th key={i} scope="row">{r.on ? <button type="button" className="hw-rowpick" aria-pressed={!!r.sel} onClick={r.on}>{c}</button> : c}</th> : <td key={i} className="num">{c}</td>)}
        {rows.some(x => x.open) && <td>{r.open && <button type="button" className="hw-rowopen" onClick={r.open} aria-label={`${tr('Open')} ${r.cells[0]}`}><ExternalLink size={14} /></button>}</td>}
      </tr>)}</tbody>
    </table></div>
  )
}

/* Net sales and gross margin, the last six months (four charts, 12 Dec). Two panels on one month axis: the columns are net
 * sales in money, the line under them the gross margin in per cent, so each measure keeps its own scale and no chart has two
 * value axes. The months are the same profit facts as Profitability: invoice lines net of VAT, with their posted cost. */
/** Round 8: room on both sides of the margin panels for a dot at full size (activeDot r 6, plus its edge), so the first and
 *  last month's dot is never cut by the panel's edge; the bars use the same, so the two panels still line up. */
const M6_SIDE = 12
function MarginW(p: WP) {
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const only = useMemo(() => (p.sel && p.sel.dim !== 'month' ? (ls: Parameters<typeof select>[0]) => select(ls, p.sel, 'month') : undefined), [p.sel])
  const lang = getLang() // round 8: month names follow the reader's language (they stayed English after switching to Arabic)
  const data = useMemo(() => salesMarginMonths(p.scope, 6, only), [p.scope, only, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const tot = useMemo(() => salesMarginTotal(data), [data])
  const applied: Applied = p.sel ? (p.sel.dim === 'month' ? { applied: false, reason: 'The selected month is highlighted.' } : { applied: true }) : { applied: false }
  const any = data.some(d => Math.abs(d.net) > 0.004)
  const anyMargin = data.some(d => d.margin != null)
  const cc = currencyCode()
  const selMonth = p.sel?.dim === 'month' ? p.sel.value : null
  const pick = (i: unknown) => { const d = data[Number(i)]; if (d) toggleSel(p, 'month', d.month, d.name) }
  const span = data.length ? `${data[0].name} – ${data[data.length - 1].name}` : ''
  const tip = ({ active, payload }: TipProps) => {
    const d = active ? (payload?.[0]?.payload as typeof data[number] | undefined) : undefined
    if (!d) return null
    return <TipBox title={d.name} rows={[
      { label: tr('Net sales'), value: money(d.net), tone: C.net },
      { label: tr('Gross profit'), value: d.gp == null ? noGp(p.scope) : money(d.gp) },
      { label: tr('Gross margin'), value: d.margin == null ? (costRestricted(p.scope.idx.data) ? tr('Restricted') : '–') : pct(d.margin), tone: C.gp },
      ...(d.uncostedNet && !costRestricted(p.scope.idx.data) ? [{ label: tr('Not costed yet'), value: money(d.uncostedNet) }] : []),
      { label: tr('Invoices'), value: String(d.invoices) },
    ]} hint={d.month === p.scope.today.slice(0, 7) ? tr('This month so far') : tr('Click to filter the other widgets to this month')} />
  }
  const go = () => openMisView('trend', { p: { from: `${data[0]?.month}-01`, to: p.scope.today, preset: 'custom', compare: 'previous' }, where: misWhere(p.sel) })
  // both panels on the same band scale (UX review 11 Dec): each month's margin point sits under its column, the months line
  // up with the columns above, and the first and last month labels and margin dots stay inside the panel in either direction
  const xAxis = <XAxis reversed={isRtl()} dataKey="name" tick={axisTick} tickLine={false} interval={0} minTickGap={2} scale="band" />
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(data)
  return (
    <Frame cfg={p.cfg} title="Sales and gross margin, last 6 months" basis="period" applied={applied} sel={p.sel} edit={p.edit} testid="hw-margin6"
      meta={`${span} · ${tr('Net sales')}${listComma()}${cc} ${tr('excl. VAT')} · ${tr('this month so far')}`}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-margin6" /><OpenLink label="Open Profitability by period" go={go} testid="hw-margin6" /></>}
      foot={costRestricted(p.scope.idx.data) ? <span className="hw-legend" data-testid="hw-margin6-restricted"><i style={{ background: C.net }} aria-hidden />{tr('Net sales')} <span className="muted">{tr('Gross margin is restricted for your role.')}</span></span>
        : <span className="hw-legend"><i style={{ background: C.net }} aria-hidden />{tr('Net sales')} <i className="ln" style={{ background: C.gp }} aria-hidden />{tr('Gross margin %')} <span className="muted">{tr('Margin counts only lines with a posted cost.')}</span></span>}>
      {!any ? <Empty>{tr('No sales in the last six months for this scope.')}</Empty> : table
        ? <DataTable testid="hw-margin6-tbl" caption={tr('Net sales and gross margin by month, last six months')} cols={[tr('Month'), tr('Net sales'), tr('Gross profit'), tr('Gross margin'), tr('Not costed')]}
          rows={data.map(d => ({ key: d.month, cells: [d.name, money(d.net), d.gp == null ? (costRestricted(p.scope.idx.data) ? tr('Restricted') : '–') : money(d.gp), d.margin == null ? (costRestricted(p.scope.idx.data) ? tr('Restricted') : '–') : pct(d.margin), d.uncostedNet && !costRestricted(p.scope.idx.data) ? money(d.uncostedNet) : '–'], on: () => toggleSel(p, 'month', d.month, d.name), sel: selMonth === d.month }))} />
        : <>
          <p className="hw-m6-sum" data-testid="hw-margin6-sum"><b className="num">{short(tot.net)}</b> {tr('net sales in six months')}{tot.margin != null && <> · <b className="num">{pct(tot.margin)}</b> {tr('gross margin')}</>}</p>
          <div className="hw-chart" style={{ height: 190 }} data-testid="hw-margin6-bars">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} syncId={`m6-${p.cfg.id}`} margin={{ top: 18, right: M6_SIDE, bottom: 0, left: M6_SIDE }} onClick={(e: { activeTooltipIndex?: number | string | null }) => pick(e?.activeTooltipIndex)} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={C.grid} />
                {xAxis}
                <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={axisNum} width={46} axisLine={false} tickLine={false} label={{ value: cc, position: 'top', offset: 8, fontSize: 11, fill: 'var(--hd-axis)' }} />
                <Tooltip content={tip} cursor={{ fill: 'rgba(50,117,204,.08)' }} />
                <ReferenceLine y={0} stroke="var(--hd-axis)" />
                <Bar dataKey="net" name={tr('Net sales')} radius={[4, 4, 0, 0]} maxBarSize={34} cursor="pointer" {...anim}>
                  {data.map(d => <Cell key={d.month} fill={C.net} fillOpacity={selMonth ? (selMonth === d.month ? 1 : 0.3) : 1} stroke={selMonth === d.month ? 'var(--hd-sel)' : undefined} strokeWidth={selMonth === d.month ? 2 : 0} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="hw-chart" style={{ height: 112 }} data-testid="hw-margin6-line" role="group" aria-label={tr('Gross margin % by month')}>
            {anyMargin ? <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} syncId={`m6-${p.cfg.id}`} margin={{ top: 14, right: M6_SIDE, bottom: 6, left: M6_SIDE }} onClick={(e: { activeTooltipIndex?: number | string | null }) => pick(e?.activeTooltipIndex)} accessibilityLayer>
                <CartesianGrid vertical={false} stroke={C.grid} />
                {xAxis}
                <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} width={46} axisLine={false} tickLine={false} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} tickCount={3} />
                <Tooltip content={tip} />
                <ReferenceLine y={0} stroke="var(--hd-axis)" />
                <Line dataKey="margin" name={tr('Gross margin %')} stroke={C.gp} strokeWidth={2} dot={{ r: 4, fill: C.gp, strokeWidth: 0 }} activeDot={{ r: 6 }} connectNulls={false} {...anim} />
              </LineChart>
            </ResponsiveContainer> : <p className="muted hw-m6-nomargin">{tr(costRestricted(p.scope.idx.data) ? 'Restricted: gross margin is not shown for your role.' : 'No gross margin yet: none of these sales has a posted cost.')}</p>}
          </div>
        </>}
    </Frame>
  )
}

/* Receivables and payables side by side in the same bands of days past due (four charts, 12 Dec). Balances today, with
 * VAT, for the branches in scope; a branch selected on another widget narrows it, other selections do not apply. */
function AgeBothW(p: WP) {
  const ages = useAgeBounds('ar')
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const byBranch = p.sel?.dim === 'branch' ? p.sel.value : null
  const a = useMemo(() => ageingBoth(p.scope.idx, p.scope.today, { branch: byBranch ?? p.scope.branch, branches: p.scope.branches }, ages.bounds), [p.scope, byBranch, ages.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const applied: Applied = !p.sel ? { applied: false } : byBranch ? { applied: true } : { applied: false, reason: `Receivables and payables are balances today; they are not split by ${SEL_LABEL[p.sel.dim].toLowerCase()}.` }
  const empty = a.receivable < 0.005 && a.payable < 0.005
  const goReport = useGoReport()
  const go = () => goReport('receivables-aging', { branch: p.scope.branch })
  const [panel, show] = useList(), { openDrawer } = useApp()
  const pick = (band: number, side: 'receivable' | 'payable') => show(side === 'receivable'
    ? invoiceList(ageingInvoices(p.scope, byBranch ? p.sel : null, band, ages.bounds), `${tr('Customers owe us')}: ${bandName(a.rows[band].band)}`, openDrawer)
    : billList(ageingBills(p.scope, byBranch, band, ages.bounds), `${tr('We owe suppliers')}: ${bandName(a.rows[band].band)}`, openDrawer))
  return (
    <Frame cfg={p.cfg} title="Receivables and payables by age" basis="balance" applied={applied} sel={p.sel} edit={p.edit} testid="hw-ageing-both"
      meta={`${tr('days past the due date')}${listComma()}${currencyCode()} ${tr('incl. VAT')}`}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-ageing-both" /><OpenLink label="Open Receivables Ageing" go={go} testid="hw-ageing-both" /></>}
      foot={!empty && <span className="hw-legend fc-vars fc-legend"><AgeingLegend /></span>}>
      {empty ? <Empty>{tr('Nothing is owed either way: every invoice and bill is settled.')}</Empty> : <>
        <AgeingStats a={a} />
        <AgePick ages={ages} testid="hw-ageing-both-buckets" />
        {table ? <AgeingTable a={a} testid="hw-ageing-both-tbl" onPick={pick} /> : <AgeingBars a={a} height={p.cfg.size === 's' ? 210 : 240} showSmall onPick={pick} />}
      </>}
      {panel}
    </Frame>
  )
}
