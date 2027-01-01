import { NO } from '../../lib/noName'
import { WrapSelect } from '../../components/MasterSelect'
import { PrintBrand } from '../../components/PrintBrand'
import { SlideSide } from '../../components/Slide'
import { BranchFilter, useReportList } from '../../components/ReportFilters'
import { tGoods } from '../../lib/goodsWords'
/* Profitability & Margins: one workspace for every profitability report (families A to I).
   Each view follows the same order: what it is, period and filters, summary figures, chart, observations, detail table
   with totals and drill-down, then definitions. Figures come from posted invoices, credit notes, stock issues and the
   general ledger; nothing is estimated unless the view says so, and nothing is written back. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react'
import { useApp } from '../../lib/store'
import { ss } from '../../lib/tenants'
import { isRtl, t, tf } from '../../lib/i18n'
import { DataTable, type Col, type Row } from '../../components/DataTable'
import { useListColumns } from '../../components/ColumnChooser'
import { EmptyState, ScopeBadge } from '../../components/ui'
import { useOnReportBar } from '../../lib/exportActions'
import { useMisExport } from './exportMis'
import type { ShareReport } from '../../lib/share'
import { avgCostAsOf, billsOrder, deliveriesOf, invoiceLines, key, stockAsOf } from '../../lib/engine'
import { entriesForBranch, journalFor, profitAndLoss } from '../../lib/accounting'
import { projectSummary } from '../../lib/projects'
import { SERVER } from '../../lib/server'
import { costRestricted } from '../../lib/costAccess'
import { currencyCode, cx, fmtDate, fmtNum, fmtRange, monthYear, round2, today } from '../../lib/util'
import { MIS_NAV, MIS_VIEWS, FAMILIES, misView, noteRecent, type MisView } from './catalog'
import {
  changeOf, comparePeriod, concentration, filterLines, firstPurchase, groupBy, marginOf, markupOf, monthsBetween, monthsWithRecords, pointsChange, presets, profitBridge, profitLines, shareOf, total, whatIf,
  STATUS_LABEL, sysLabel, NO_KEY, type Agg, type ProfitLine, type Scenario,
} from './profit'
import { GP_LABEL } from '../../lib/moneyfigures'
import { ActiveFilters, ChartPanel, DataNeeded, Definitions, GpWhyDiffer, Metric, MisPage, Notice, Observations, PeriodBar, ReportHead, Select, type Obs, type PeriodState } from './ui'
import { MEASURE, money, moneyShort, pct, pp } from './fmt'
import { RxPie } from '../rx/RxPie'
import { pieSlices } from '../rx/pieSlices'
import { GroupedBars, MarginScatter, SortedBars, TrendChart, Waterfall } from './charts'
import { contributeQuestion } from './question'

/* ---------- state kept for the session, so leaving and coming back keeps the context ---------- */
type Field = 'customerId' | 'salesmanId' | 'category' | 'brand' | 'sku' | 'channel' | 'customerType' | 'businessType' | 'region' | 'area' | 'group' | 'division' | 'department' | 'warehouse' | 'month' | 'template' | 'invoiceId' | 'slab'
interface Drill { field: Field; value: string; label: string }
interface State { view: string; p: PeriodState; where: Drill[]; trail: { view: string; label: string }[]; threshold: number; measure: 'gp' | 'net' | 'margin'; grain: 'month' | 'quarter' | 'year'; heatBy: 'branch' | 'category'; scenario: Scenario; /** opened with its second field already split out (Region and area), as the Report Explorer does */ split?: boolean }
const KEY = 'qanat.misState'
const FIELD_LABEL: Record<Field, string> = { customerId: 'Customer', salesmanId: 'Salesperson', category: 'Category', brand: 'Brand', sku: 'Item', channel: 'Channel', customerType: 'Customer type', businessType: 'Business type', region: 'Region', area: 'Area', group: 'Stock group', division: 'Division', department: 'Department', warehouse: 'Warehouse', month: 'Month', template: 'Variant template', invoiceId: 'Invoice', slab: 'Customer slab' }
function initial(): State {
  const ytd = presets(today()).find(p => p.id === 'ytd')!
  const base: State = { view: 'item', p: { from: ytd.from, to: ytd.to, preset: 'ytd', compare: 'previous' }, where: [], trail: [], threshold: 10, measure: 'gp', grain: 'month', heatBy: 'branch', scenario: { pricePct: 0, costPct: 0, discountPct: 0, volumePct: 0 } }
  try { const s = JSON.parse(ss.get(KEY) ?? 'null'); if (s && typeof s === 'object') Object.assign(base, s) } catch { /* ignore */ }
  try { const n = JSON.parse(ss.get(MIS_NAV) ?? 'null'); base.split = !!n?.split; if (n?.view) { base.view = n.view; if (Array.isArray(n.where)) base.where = n.where; if (n.p) base.p = { ...base.p, ...n.p } } ss.remove(MIS_NAV) } catch { /* ignore */ }
  if (!misView(base.view)) base.view = 'item'
  return base
}

const DEFS: [string, string][] = [
  ['Net sales', 'Invoiced line amounts after line discounts, less returns on credit notes, excluding VAT, in the company base currency. Opening-balance invoices brought in from the old books are left out.'],
  ['Cost of goods sold (COGS)', 'The cost the stock issue posted for the goods on each invoice (delivery note or invoice), at the moving average or FIFO cost used at that moment. Returns use the cost the credit note put back. Never the current purchase price.'],
  ['Gross profit', 'Net sales less recognised cost of goods sold. It is not net profit: expenses are not deducted.'],
  ['Gross margin %', 'Gross profit ÷ net sales × 100, on costed lines. Totals are weighted (total gross profit ÷ total net sales), never an average of row percentages. Changes are in percentage points (pp).'],
  ['Markup %', 'Gross profit ÷ cost × 100. Not the same as margin: 25% markup is a 20% margin.'],
  ['Not costed yet', 'A stock line whose goods have not been issued (invoice raised before delivery) has no recognised cost. Its sales are counted, but it is kept out of gross profit and margin and listed as an exception.'],
  ['Service and non-stock lines', 'Services, labour and non-stock items carry no stock cost here; their costs are booked as expenses in the ledger, so they show 100% gross margin on this basis.'],
  ['Booked, provisional and estimated', 'Booked: posted invoices, credit notes and stock issues. Provisional: lines not costed yet. Estimated: quotation and unbilled order margins, which use the moving average cost on the document date and are labelled so.'],
  ['Paid or not', 'Profitability is recognised when the invoice is posted, whether it has been paid or not. Collection is shown on the receivables reports.'],
]

export function ProfitabilityPage() {
  const views = useReportList()
  const app = useApp()
  const { idx, prefs, setPrefs, can, openDrawer, navigate, user, toast, branchesAllowed } = app
  // a user limited to some branches never sees or chooses the others
  const allBranch = branchesAllowed === 'all' ? 'all' : branchesAllowed[0] ?? 'all'
  const onBar = useOnReportBar()
  const [s, setS] = useState<State>(initial)
  useEffect(() => { ss.set(KEY, JSON.stringify(s)) }, [s])
  // another screen opened a view with its context (library, Executive MIS)
  useEffect(() => {
    const h = () => { try { const n = JSON.parse(ss.get(MIS_NAV) ?? 'null'); if (n?.view && misView(n.view)) setS(x => ({ ...x, view: n.view, where: Array.isArray(n.where) ? n.where : [], trail: [], split: !!n.split, ...(n.p ? { p: { ...x.p, ...n.p } } : {}) })); ss.remove(MIS_NAV) } catch { /* ignore */ } }
    window.addEventListener('qanat-mis-nav', h); return () => window.removeEventListener('qanat-mis-nav', h)
  }, [])
  useEffect(() => { noteRecent(user.id, `mis-${s.view}`) }, [s.view, user.id])
  const set = useCallback((patch: Partial<State>) => setS(x => ({ ...x, ...patch })), [])
  const view = misView(s.view)!
  const canSales = can('sales', 'view'), canFin = can('finance', 'view')
  const all = useMemo(() => profitLines(idx), [idx])
  const branch = prefs.branch
  const base = useMemo(() => filterLines(all, { from: s.p.from, to: s.p.to, branch }), [all, s.p.from, s.p.to, branch])
  const apply = useCallback((ls: ProfitLine[]) => ls.filter(l => s.where.every(w => String(l[w.field]) === w.value)), [s.where])
  const lines = useMemo(() => apply(base), [apply, base])
  const cmp = comparePeriod(s.p, s.p.compare)
  const prevLines = useMemo(() => (cmp ? apply(filterLines(all, { from: cmp.from, to: cmp.to, branch })) : []), [all, cmp?.from, cmp?.to, branch, apply]) // eslint-disable-line react-hooks/exhaustive-deps
  const [exportRead, setExportRead] = useState<(() => ShareReport) | null>(null)
  const exportBtn = useMisExport({ read: exportRead, allow: can('reports', 'export'), onBar, testid: 'mis-export' })

  if (!canSales && !canFin) return <EmptyState art="lock" title="No access">{t('Profitability shows cost and margin, so it needs view access to Sales or Finance. Ask an Owner to change your role in Settings › Users & Roles.')}</EmptyState>

  const go = (v: string, where?: Drill[]) => set({ view: v, where: where ?? s.where, trail: [...s.trail, { view: s.view, label: misView(s.view)!.name }].slice(-6) })
  const back = () => { const last = s.trail.at(-1); if (last) set({ view: last.view, trail: s.trail.slice(0, -1), where: s.where.slice(0, -1) }) }
  const drill = (field: Field, value: string, label: string, next = 'line') => set({ where: [...s.where.filter(w => w.field !== field), { field, value, label }], view: next, trail: [...s.trail, { view: s.view, label: view.name }].slice(-6) })
  const branchName = branch === 'all' ? t('All branches') : idx.branches.get(branch)?.name ?? branch
  const chips = [
    { k: 'period', label: `${fmtRange(s.p.from, s.p.to)}`, fixed: true },
    { k: 'branch', label: `${t('Branch')}: ${branchName}`, fixed: branch === allBranch },
    ...(cmp ? [{ k: 'cmp', label: `${t('Compared with')} ${fmtRange(cmp.from, cmp.to)}`, fixed: true }] : []),
    ...s.where.map((w, i) => ({ k: `w${i}`, label: `${t(FIELD_LABEL[w.field])}: ${w.label}` })),
  ]
  const removeChip = (k: string) => { if (k === 'branch') setPrefs(p => ({ ...p, branch: allBranch, warehouse: 'all' })); else if (k.startsWith('w')) set({ where: s.where.filter((_, i) => `w${i}` !== k) }) }
  const reset = () => { setPrefs(p => ({ ...p, branch: allBranch, warehouse: 'all' })); set({ where: [], trail: [] }) }
  const whereVal = (f: Field) => s.where.find(w => w.field === f)?.value ?? ''
  const setWhere = (f: Field, value: string, label: string) => set({ where: value ? [...s.where.filter(w => w.field !== f), { field: f, value, label }] : s.where.filter(w => w.field !== f) })
  const uniq = (k: keyof ProfitLine, name?: keyof ProfitLine) => { const m = new Map<string, string>(); for (const l of base) { const v = String(l[k] ?? ''); if (v) m.set(v, String(l[name ?? k] ?? v)) } return [...m].map(([id, n]) => ({ id, name: n })).sort((a, b) => a.name.localeCompare(b.name)) }
  const more = (
    <>
      <Select label="Customer" value={whereVal('customerId')} onChange={v => setWhere('customerId', v, idx.customers.get(v)?.name ?? v)} options={uniq('customerId', 'customer')} testid="mis-f-customer" />
      <Select label="Salesperson" value={whereVal('salesmanId')} onChange={v => setWhere('salesmanId', v, uniq('salesmanId', 'salesman').find(o => o.id === v)?.name ?? v)} options={uniq('salesmanId', 'salesman')} testid="mis-f-salesman" />
      <Select label="Category" value={whereVal('category')} onChange={v => setWhere('category', v, v)} options={uniq('category')} testid="mis-f-category" />
      <Select label="Brand" value={whereVal('brand')} onChange={v => setWhere('brand', v, v)} options={uniq('brand')} />
      <Select label="Item" value={whereVal('sku')} onChange={v => setWhere('sku', v, `${v} ${idx.items.get(v)?.name ?? ''}`)} options={uniq('sku', 'item').filter(o => o.id)} />
      <Select label="Channel" value={whereVal('channel')} onChange={v => setWhere('channel', v, v)} options={uniq('channel')} />
      <Select label="Customer type" value={whereVal('customerType')} onChange={v => setWhere('customerType', v, v)} options={uniq('customerType')} />
    </>
  )
  const needsFin = view.finance && !canFin
  const ctx: Ctx = { s, set, lines, prevLines, base, all, cmp, idx, branch, drill, go, openDrawer, navigate, setExportRead, toast, canFin, view }
  const body = view.readiness === 'needs-data' ? <DataNeeded title={view.name} needs={view.needs ?? ''}>{view.id === 'customer-net' && <button className="mis-btn" onClick={() => go('customer')}>{t('Open customer gross profit')} <ArrowRight size={14} /></button>}{view.id === 'ebitda' && <button className="mis-btn" onClick={() => go('pnl')}>{t('Open profit and loss')} <ArrowRight size={14} /></button>}</DataNeeded>
    : !view.finance && costRestricted(idx.data) ? <section className="mis-panel" data-testid="mis-cost-restricted"><h2><Lock size={16} aria-hidden /> {t('Restricted')}</h2><p className="mis-question mis-say">{t('Cost, gross profit and margin are not shown for your role. Net sales stay available in the sales reports.')}</p></section>
    : needsFin ? <section className="mis-panel" data-testid="mis-finance-only"><h2><Lock size={16} aria-hidden /> {t('Finance access needed')}</h2><p className="mis-question mis-say">{t('This view reads the general ledger, which your role cannot see. The gross-profit views on the left are open to you.')}</p></section>
    : <ViewBody ctx={ctx} />

  return (
    <MisPage className="mis-profit" testid="mis-profitability">
      <ReportHead eyebrow="Profitability & Margins" title={view.name} tone="teal"
        crumbs={<><button onClick={() => navigate({ module: 'reports', page: 'report-hub' })}>{t('Reports')}</button><span aria-hidden>›</span><span>{t('Profitability & Margins')}</span><span aria-hidden>›</span><span>{t(view.family)}</span></>}
        what={view.what} scope={<ScopeBadge />}
        actions={<>{s.trail.length > 0 && <button className="mis-btn" onClick={back} data-testid="mis-back"><ArrowLeft size={15} aria-hidden /> {t('Back to')} {t(s.trail.at(-1)!.label)}</button>}
          {exportBtn}</>} />
      <PrintBrand className="mis-print-brand">{idx.data.company.legalName} · TRN {idx.data.company.trn}<br />{t('Printed')} {fmtDate(today())} · {t('Values in')} {currencyCode()}, {t('excluding VAT')}</PrintBrand>
      <PeriodBar onClear={reset} narrowed={chips.some(c => !('fixed' in c && c.fixed))} side={views} p={s.p} set={p => set({ p: { ...s.p, ...p } })} today={today()} more={more} moreCount={s.where.filter(w => ['customerId', 'salesmanId', 'category', 'brand', 'sku', 'channel', 'customerType'].includes(w.field)).length}>
        {/* Branch: set once, in the Branch picker at the top of the page (UX review 11 Dec, problem 9); the chip below names it. In full screen that picker is folded away, so it is here */}
        <BranchFilter />
      </PeriodBar>
      <ActiveFilters chips={chips} onRemove={removeChip} count={<>{lines.length.toLocaleString('en-GB')} {t('lines')}</>} />
      <div className="mis-view-pick mis-filters"><label className="mis-f" style={{ flex: 1 }}><span>{t('Report')}</span>
        <WrapSelect value={s.view} onChange={e => go(e.target.value)} data-testid="mis-view-select">{FAMILIES.map(f => <optgroup key={f} label={t(f)}>{MIS_VIEWS.filter(v => v.family === f).map(v => <option key={v.id} value={v.id}>{t(v.name)}{v.readiness === 'needs-data' ? ` (${t('needs data')})` : ''}</option>)}</optgroup>)}</WrapSelect></label></div>
      <div className={cx('mis-work', views.off && 'list-away')}>
        <SlideSide s={views} label="Reports" away="Slide the report list away" back="Slide the report list back" testid="mis-views" bare><nav className="mis-views" aria-label={t('Profitability reports')}>
          {FAMILIES.map(f => (
            <div key={f}><h3>{t(f)}</h3><ul>{MIS_VIEWS.filter(v => v.family === f).map(v => (
              <li key={v.id}><button aria-current={v.id === s.view ? 'page' : undefined} onClick={() => { set({ view: v.id, trail: [] }); views.picked() }} data-testid={`mis-view-${v.id}`}>
                <span>{t(v.name)}</span>{v.readiness === 'needs-data' ? <span className="tag-need">{t('needs data')}</span> : v.readiness === 'limited' ? <span className="tag-need">{t('limited')}</span> : null}</button></li>))}</ul></div>))}
        </nav></SlideSide>
        <div className="mis-main" data-testid={`mis-body-${view.id}`}>
          {view.readiness === 'limited' && view.needs && <Notice testid="mis-limited">{t(view.needs)}</Notice>}
          {cmp && !prevLines.length && lines.length > 0 && <Notice testid="mis-no-compare">{t('The comparison period has no sales in these books, so no comparison is shown.')}</Notice>}
          {body}
          <Definitions items={DEFS} />
        </div>
      </div>
    </MisPage>
  )
}

interface Ctx {
  s: State; set: (p: Partial<State>) => void; lines: ProfitLine[]; prevLines: ProfitLine[]; base: ProfitLine[]; all: ProfitLine[]; cmp: { from: string; to: string; label: string } | null
  idx: ReturnType<typeof useApp>['idx']; branch: string; drill: (f: Field, v: string, label: string, next?: string) => void; go: (v: string, where?: Drill[]) => void
  openDrawer: ReturnType<typeof useApp>['openDrawer']; navigate: ReturnType<typeof useApp>['navigate']; setExportRead: React.Dispatch<React.SetStateAction<(() => ShareReport) | null>>; toast: ReturnType<typeof useApp>['toast']; canFin: boolean; view: MisView
}

/* ---------- dimension reports: one engine, many views ---------- */
interface DimSpec { field: Field; label: string; key: (l: ProfitLine) => string; name: (l: ProfitLine) => string; second?: { field: Field; label: string; key: (l: ProfitLine) => string; name: (l: ProfitLine) => string }; scatter?: boolean; next?: string }
const D = (field: Field, label: string, k: keyof ProfitLine, n: keyof ProfitLine = k): Omit<DimSpec, 'second'> => ({ field, label, key: l => String(l[k] ?? ''), name: l => String(l[n] ?? '') })
const DIMS: Record<string, DimSpec> = {
  item: { ...D('sku', 'Item', 'sku', 'item'), scatter: true }, category: D('category', 'Category', 'category'), group: D('group', 'Stock group', 'group'), brand: D('brand', 'Brand', 'brand'),
  variant: { ...D('template', 'Variant template', 'template'), key: l => l.template || 'Not a variant', name: l => l.template || 'Not a variant' },
  division: { ...D('division', 'Division', 'division'), second: D('department', 'Department', 'department') },
  region: { ...D('region', 'Region', 'region'), second: D('area', 'Area', 'area') }, warehouse: D('warehouse', 'Warehouse', 'warehouse'),
  customer: { ...D('customerId', 'Customer', 'customerId', 'customer'), scatter: true }, 'customer-type': { ...D('customerType', 'Customer type', 'customerType'), second: D('businessType', 'Business type', 'businessType') },
  'customer-item': { ...D('customerId', 'Customer', 'customerId', 'customer'), second: D('sku', 'Item', 'sku', 'item') },
  salesman: D('salesmanId', 'Salesperson', 'salesmanId', 'salesman'), 'salesman-customer': { ...D('salesmanId', 'Salesperson', 'salesmanId', 'salesman'), second: D('customerId', 'Customer', 'customerId', 'customer') },
  'salesman-item': { ...D('salesmanId', 'Salesperson', 'salesmanId', 'salesman'), second: D('sku', 'Item', 'sku', 'item') }, channel: D('channel', 'Channel', 'channel'),
  invoice: { ...D('invoiceId', 'Invoice', 'invoiceId', 'invoice'), key: l => (l.kind === 'sale' ? l.invoiceId : `cn:${l.doc}`), name: l => (l.kind === 'sale' ? l.invoice : `${l.doc} (${t('credit note')})`) },
}
const branchDim: DimSpec = { field: 'month', label: 'Branch', key: l => l.branchId, name: l => l.branch }

function aggCols(dimLabel: string, totalNet: number, totalGp: number, prev?: Map<string, Agg>, extra: Col[] = []): Col[] {
  const m = (r: Row) => marginOf(r as unknown as Agg)
  return [
    { key: 'label', label: dimLabel, locked: true, noProfile: true },
    ...extra,
    { key: 'qty', label: 'Qty', type: 'qty', total: true, defaultHidden: true },
    { key: 'net', label: 'Net sales', type: 'aed', total: true, render: r => <span className={cx(r.net < 0 && 'neg-val')}>{money(r.net)}</span> },
    { key: 'cost', label: 'COGS', type: 'aed', total: true },
    { key: 'gp', label: 'Gross profit', type: 'aed', total: true, render: r => <span className={cx(r.gp < 0 && 'neg-val')}>{money(r.gp)}</span> },
    { key: 'margin', label: 'Gross margin %', type: 'pct', value: r => m(r) ?? -999, render: r => pct(m(r)), totalFn: rows => { const a = rows.reduce((x, r) => ({ gp: x.gp + r.gp, costedNet: x.costedNet + r.costedNet }), { gp: 0, costedNet: 0 }); return marginOf(a) ?? 0 } },
    { key: 'markup', label: 'Markup %', type: 'pct', defaultHidden: true, value: r => markupOf(r as unknown as Agg) ?? -999, render: r => pct(markupOf(r as unknown as Agg)) },
    { key: 'shareNet', label: 'Share of net sales', type: 'pct', value: r => shareOf(r.net, totalNet) ?? 0, render: r => pct(shareOf(r.net, totalNet)) },
    { key: 'shareGp', label: 'Share of gross profit', type: 'pct', value: r => shareOf(r.gp, totalGp) ?? 0, render: r => pct(shareOf(r.gp, totalGp)) },
    ...(prev ? [{ key: 'prevMargin', label: 'Margin, comparison', type: 'pct' as const, defaultHidden: true, value: (r: Row) => { const p = prev.get(r.key); return p ? marginOf(p) ?? -999 : -999 }, render: (r: Row) => { const p = prev.get(r.key); return p ? pct(marginOf(p)) : t('n/a') } },
      { key: 'chg', label: 'Margin change', type: 'num' as const, value: (r: Row) => { const p = prev.get(r.key); return pointsChange(m(r), p ? marginOf(p) : null) ?? -999 }, render: (r: Row) => { const p = prev.get(r.key); return pp(pointsChange(m(r), p ? marginOf(p) : null)) } }] : []),
    { key: 'returnsNet', label: 'Returns', type: 'aed', total: true, defaultHidden: true },
    { key: 'discount', label: 'Discount given', type: 'aed', total: true, defaultHidden: true },
    { key: 'uncostedNet', label: 'Not costed yet', type: 'aed', total: true, defaultHidden: true },
    { key: 'docs', label: 'Documents', type: 'num', defaultHidden: true },
    { key: 'flags', label: 'Exceptions', noSort: true, noCsv: true, render: r => <>{r.gp < -0.005 && <span className="flag bad">{t('Loss')}</span>} {r.belowCost > 0 && <span className="flag warn">{r.belowCost} {t('below cost')}</span>} {r.uncostedLines > 0 && <span className="flag est">{r.uncostedLines} {t('not costed')}</span>}</> },
  ]
}
const toRow = (a: Agg): Row => ({ ...a, _id: a.key })

/** Summary figures shared by the gross-profit views. Round 8: gross profit is the one filled headline tile; net sales and
 *  cost of goods sold are the quiet outlined tiles (design review: one headline per report). */
function GpMetrics({ cur, prev: p0, cmp: c0, extra }: { cur: Agg; prev: Agg | null; cmp: boolean; extra?: ReactNode }) {
  // a comparison period with no sales is missing data, not a zero: no arrows are drawn against it
  const cmp = c0 && !!p0 && p0.lines > 0, prev = cmp ? p0 : null
  return (
    <div className="mis-metrics" data-testid="mis-metrics">
      <Metric label="Net sales, before VAT" value={cur.net} prev={cmp ? prev?.net ?? 0 : undefined} tone="blue" tip="Invoiced line amounts after discounts, less returns, excluding VAT." testid="m-net" />
      <Metric label="Cost of goods sold" value={cur.cost} prev={cmp ? prev?.cost ?? 0 : undefined} fav="none" tone="violet" tip="Cost posted by the stock issues for the costed lines." testid="m-cogs" />
      <Metric label={GP_LABEL} value={cur.gp} prev={cmp ? prev?.gp ?? 0 : undefined} tone="teal" tip="Net sales of costed lines less their cost of goods sold. Not net profit." testid="m-gp" rich />
      <Metric label="Gross margin" kind="pct" value={marginOf(cur)} prev={cmp && prev ? marginOf(prev) : undefined} tone="teal" tip="Gross profit ÷ net sales of costed lines. Change in percentage points." missing="No costed sales in this selection." testid="m-margin" />
      <Metric label="Markup" kind="pct" value={markupOf(cur)} prev={cmp && prev ? markupOf(prev) : undefined} tone="navy" tip="Gross profit ÷ cost. Not the same as margin." missing="No cost in this selection." testid="m-markup" />
      <Metric label="Not costed yet" value={cur.uncostedNet} fav="none" tone="amber" note={cur.uncostedLines ? `${cur.uncostedLines} ${t('lines kept out of the margin')}` : t('Every line has a recognised cost')} testid="m-uncosted" />
      {extra}
    </div>
  )
}

function gpObservations(rows: Agg[], cur: Agg, prev: Agg | null, dim: string, ctx: Ctx): Obs[] {
  const out: Obs[] = []
  const top = rows[0]
  if (top && cur.net > 0) out.push({ id: 'top', tone: 'info', text: <><b>{top.label}</b> {t('contributes')} {pct(shareOf(top.net, cur.net))} {t('of filtered net sales')} ({money(top.net)}).</> })
  const bestGp = [...rows].sort((a, b) => b.gp - a.gp)[0]
  if (bestGp && cur.gp > 0 && bestGp.key !== top?.key) out.push({ id: 'gp', tone: 'info', text: <><b>{bestGp.label}</b> {t('earns the most gross profit')}: {money(bestGp.gp)}, {pct(shareOf(bestGp.gp, cur.gp))} {t('of the total')}.</> })
  const d = pointsChange(marginOf(cur), prev ? marginOf(prev) : null)
  if (d != null && Math.abs(d) >= 0.05) out.push({ id: 'chg', tone: d < 0 ? 'warn' : 'good', text: <>{t('Gross margin')} {d < 0 ? t('decreased') : t('increased')} {t('by')} <b>{Math.abs(d).toFixed(1)} {t('percentage points')}</b> {t('against the comparison period')} ({pct(prev ? marginOf(prev) : null)} → {pct(marginOf(cur))}).</> })
  const losers = rows.filter(r => r.gp < -0.005)
  if (losers.length) out.push({ id: 'loss', tone: 'warn', text: <>{losers.length} {isRtl() ? t(dim.toLowerCase()) : `${dim.toLowerCase()}${losers.length === 1 ? '' : 's'}`} {t('made a gross loss')}, {money(losers.reduce((s, r) => s + r.gp, 0))} {t('in total')}.</>, go: () => ctx.go('below-cost'), goLabel: 'Show below-cost lines' })
  if (cur.belowCost) out.push({ id: 'below', tone: 'warn', text: <>{cur.belowCost} {t('sold lines are below cost.')}</>, go: () => ctx.go('below-cost'), goLabel: 'Show them' })
  if (cur.uncostedLines) out.push({ id: 'unc', tone: 'warn', text: <>{money(cur.uncostedNet)} {t('of net sales on')} {cur.uncostedLines} {t('lines has no recognised cost yet (goods not issued). It is kept out of the margin.')}</>, go: () => ctx.go('line', [...ctx.s.where]), goLabel: 'Show lines' })
  const c = concentration(rows.map(r => ({ value: r.net })))
  if (c.count >= 8 && c.top5Share != null) out.push({ id: 'conc', tone: 'info', text: <>{t('The top 5 of')} {c.count} {t('hold')} {pct(c.top5Share)} {t('of net sales')}; {c.toCut} {t('make up 80%.')}</> })
  return out
}

/** Builds an export of the whole filtered result with period, filters, units and definitions. */
function useExport(ctx: Ctx, title: string, cols: Col[], rows: Row[], extraHead: string[] = []) {
  // the latest figures, read only when the user exports, so exporting never re-renders the report
  const latest = useRef({ ctx, title, cols, rows, extraHead })
  useLayoutEffect(() => { latest.current = { ctx, title, cols, rows, extraHead } })
  const { setExportRead } = ctx
  useEffect(() => {
    const read = (): ShareReport => {
      const { ctx: c0, title: ti, cols: co, rows: ro, extraHead: eh } = latest.current
      const { idx, s, cmp } = c0
      const c = co.filter(x => !x.noCsv)
      return {
        title: ti, company: idx.data.company.legalName,
        subtitle: [`${fmtRange(s.p.from, s.p.to)}`, c0.branch === 'all' ? 'All branches' : idx.branches.get(c0.branch)?.name ?? '', ...s.where.map(w => `${FIELD_LABEL[w.field]}: ${w.label}`), cmp ? `Compared with ${fmtRange(cmp.from, cmp.to)}` : '', `Values in ${currencyCode()} excluding VAT`, ...eh].filter(Boolean).join(' · '),
        tables: [
          { caption: ti, header: c.map(x => x.label), rows: ro.map(r => ({ cells: c.map(x => { const v = x.value ? x.value(r) : r[x.key]; return x.type === 'pct' ? (typeof v === 'number' && v > -999 ? `${(v * 100).toFixed(1)}%` : 'n/a') : v == null ? '' : String(v) }) })) },
          { caption: 'Definitions', header: ['Term', 'Meaning'], rows: DEFS.map(([k, v]) => ({ cells: [k, v] })) },
        ],
      }
    }
    setExportRead(() => read)
    return () => setExportRead(null)
  }, [setExportRead])
}

function DimensionView({ ctx, spec }: { ctx: Ctx; spec: DimSpec }) {
  const { lines, prevLines, cmp, s, set, drill } = ctx
  const [pair, setPair] = useState(!!s.split)
  const two = pair && spec.second
  const keyFn = two ? (l: ProfitLine) => `${spec.key(l)}|${spec.second!.key(l)}` : spec.key
  const nameFn = two ? (l: ProfitLine) => `${spec.name(l)} › ${spec.second!.name(l)}` : spec.name
  const rows = useMemo(() => groupBy(lines, keyFn, nameFn).map(a => ({ ...a, label: sysLabel(a.label) })), [lines, pair]) // eslint-disable-line react-hooks/exhaustive-deps
  const prevRows = useMemo(() => new Map(groupBy(prevLines, keyFn, nameFn).map(a => [a.key, a])), [prevLines, pair]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = useMemo(() => total(lines), [lines]), prev = useMemo(() => (cmp ? total(prevLines) : null), [prevLines, cmp])
  const label = two ? `${spec.label} › ${spec.second!.label}` : spec.label
  const lowerLabel = label.toLowerCase().split(' › ').map(x => t(x)).join(' › ')
  const cols = useMemo(() => aggCols(label.split(' › ').map(x => t(x)).join(' › '), cur.net, cur.gp, cmp ? prevRows : undefined), [label, cur.net, cur.gp, cmp, prevRows])
  const tableRows = useMemo(() => rows.map(toRow), [rows])
  useExport(ctx, `${ctx.view.name} — ${label}`, cols, tableRows)
  // the detail table opens on its key columns; the rest are under Columns, and the export keeps every column (UX review 11 Dec, problem 13)
  const lc = useListColumns(`mis-${ctx.view.id}`, cols, tableRows)
  const val = (a: Agg) => s.measure === 'gp' ? a.gp : s.measure === 'net' ? a.net : marginOf(a) ?? 0
  const sorted = [...rows].filter(a => s.measure !== 'margin' || marginOf(a) != null).sort((a, b) => val(b) - val(a))
  const shown = sorted.slice(0, 12)
  const rest = sorted.length - shown.length
  const open = (r: Row) => {
    // only a split table has two names in one key; one name may hold a | of its own
    const [k1, k2] = two ? String(r.key).split('|') : [String(r.key)]
    if (spec.field === 'invoiceId') { if (!k1.startsWith('cn:')) ctx.openDrawer({ kind: 'invoice', id: k1 }); return }
    if (two && k2 !== undefined) { const nm = String(r.label).split(' › '); ctx.set({ where: [...s.where.filter(w => w.field !== spec.field && w.field !== spec.second!.field), { field: spec.field, value: k1, label: nm[0] }, { field: spec.second!.field, value: k2, label: nm[1] ?? k2 }], view: 'line', trail: [...s.trail, { view: s.view, label: ctx.view.name }] }); return }
    drill(spec.field, k1, String(r.label), spec.next ?? 'line')
  }
  return (
    <>
      <GpMetrics cur={cur} prev={prev} cmp={!!cmp} />
      {!lines.length ? <Notice stay>{t('No sales in this period and selection. Widen the dates, choose another branch or clear a filter.')}</Notice> : <>
        <div className="mis-grid">
          <ChartPanel title={`${t(s.measure === 'gp' ? 'Gross profit' : s.measure === 'net' ? 'Net sales' : 'Gross margin %')} ${t('by')} ${lowerLabel}`} question={contributeQuestion(label)} testid="mis-chart-dim"
            table={{ head: [label, 'Net sales', 'Gross profit', 'Gross margin %'], rows: shown.map(a => [a.label, money(a.net), money(a.gp), pct(marginOf(a))]), numeric: [false, true, true, true] }}>
            <div className="mis-chart-tools"><div className="mis-seg" role="group" aria-label={t('Measure')}>{(['gp', 'net', 'margin'] as const).map(m => <button key={m} type="button" aria-pressed={s.measure === m} onClick={() => set({ measure: m })}>{t(m === 'gp' ? 'Gross profit' : m === 'net' ? 'Net sales' : 'Margin %')}</button>)}</div>
              {spec.second && <label className="mis-inline"><input type="checkbox" checked={pair} onChange={e => setPair(e.target.checked)} data-testid="mis-pair" /> {t('Split by')} {t(spec.second.label.toLowerCase())}</label>}</div>
            <SortedBars data={shown.map(a => ({ name: a.label, id: a.key, value: val(a) }))} measure={s.measure === 'margin' ? 'pct' : 'aed'} color={s.measure === 'net' ? MEASURE.net : MEASURE.gp} label={s.measure === 'gp' ? 'Gross profit' : s.measure === 'net' ? 'Net sales' : 'Gross margin'}
              onPick={d => open({ _id: d.id ?? d.name, key: d.id ?? d.name, label: d.name })} height={Math.max(200, 30 * shown.length + 40)} />
            {rest > 0 && <p className="mis-question">{t('Showing the top 12 of')} {sorted.length}. {t('The table has every row; totals always include all of them.')}</p>}
          </ChartPanel>
          {s.measure !== 'margin' && !two && spec.field !== 'invoiceId' && pieSlices(rows.map(a => ({ name: a.label, value: val(a) }))).slices.length >= 2 && <ChartPanel title={`${t('Share of')} ${t(s.measure === 'gp' ? 'gross profit' : 'net sales')} ${t('by')} ${lowerLabel}`} question="How the total splits; small shares are grouped as Others. Click a slice to see its transactions." testid="mis-chart-share"
            table={{ head: [label, s.measure === 'gp' ? 'Gross profit' : 'Net sales', 'Share'], rows: sorted.map(a => [a.label, money(val(a)), pct(shareOf(val(a), s.measure === 'gp' ? cur.gp : cur.net))]), numeric: [false, true, true] }}>
            <RxPie data={rows.map(a => ({ name: a.label, value: round2(val(a)) }))} fmt={moneyShort} fmtFull={money} label={`${t('Share of')} ${t(s.measure === 'gp' ? 'gross profit' : 'net sales')}`} centre={s.measure === 'gp' ? 'Gross profit' : 'Net sales'}
              first={s.measure === 'net' ? MEASURE.net : MEASURE.gp} size={176} testid="mis-share-pie"
              onPick={name => { const a = rows.find(x => x.label === name); if (a) open({ _id: a.key, key: a.key, label: a.label }) }} />
          </ChartPanel>}
          {spec.scatter && !two && <ChartPanel title="Sales against margin" question="Large sales at a thin margin sit bottom right; small, rich lines top left." testid="mis-chart-scatter"
            table={{ head: [label, 'Net sales', 'Gross margin %', 'Gross profit'], rows: rows.slice(0, 40).map(a => [a.label, money(a.net), pct(marginOf(a)), money(a.gp)]), numeric: [false, true, true, true] }}>
            <MarginScatter data={rows.filter(a => marginOf(a) != null && a.net > 0).slice(0, 120).map(a => ({ name: a.label, id: a.key, net: a.net, margin: marginOf(a)!, gp: Math.max(0, a.gp) }))} onPick={(id, name) => open({ _id: id, key: id, label: name })} />
          </ChartPanel>}
        </div>
        <Observations items={gpObservations(rows, cur, prev, spec.label, ctx)} />
      </>}
      <section className="mis-table" data-testid="mis-table">
        <div className="mis-table-head"><h2>{t('Detail')}: {lowerLabel}</h2><p className="mis-question">{t('Click a row to see its invoice lines. Totals cover every row, not just this page.')}</p>{lc.chooser}</div>
        <DataTable tools cols={lc.visibleCols} rows={tableRows} onRowClick={open} caption={`${t(ctx.view.name)} — ${label.split(' › ').map(x => t(x)).join(' › ')}`} empty={t('No sales match these filters.')} />
      </section>
    </>
  )
}

/* ---------- line view: transactions behind every summary ---------- */
function lineCols(ctx: Ctx): Col[] {
  return [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'doc', label: 'Document', render: r => <button className="mis-link" onClick={e => { e.stopPropagation(); if (r.invoiceId) ctx.openDrawer({ kind: 'invoice', id: r.invoiceId }) }}>{r.doc}</button> },
    { key: 'kind', label: 'Type', render: r => r.kind === 'return' ? <span className="flag warn">{t('Return')}</span> : t('Sale') },
    { key: 'customer', label: 'Customer', noProfile: true, render: r => sysLabel(String(r.customer)) }, { key: 'salesman', label: 'Salesperson', defaultHidden: true, render: r => sysLabel(String(r.salesman)) }, { key: 'branch', label: 'Branch', defaultHidden: true, render: r => sysLabel(String(r.branch)) }, { key: 'channel', label: 'Channel', defaultHidden: true, render: r => sysLabel(String(r.channel)) },
    { key: 'sku', label: 'SKU', noProfile: true }, { key: 'item', label: 'Item' }, { key: 'category', label: 'Category', defaultHidden: true, render: r => sysLabel(String(r.category)) },
    { key: 'qty', label: 'Qty', type: 'qty', total: true }, { key: 'list', label: 'List value', type: 'aed', total: true, defaultHidden: true }, { key: 'discount', label: 'Discount', type: 'aed', total: true, defaultHidden: true },
    { key: 'net', label: 'Net sales', type: 'aed', total: true, render: r => <span className={cx(r.net < 0 && 'neg-val')}>{money(r.net)}</span> },
    { key: 'cost', label: 'COGS', type: 'aed', total: true, value: r => r.cost ?? 0, render: r => r.cost == null ? <span className="flag est">{t('not costed')}</span> : money(r.cost) },
    { key: 'gp', label: 'Gross profit', type: 'aed', total: true, value: r => r.gp ?? 0, render: r => r.gp == null ? t('n/a') : <span className={cx(r.gp < 0 && 'neg-val')}>{money(r.gp)}{r.gp < -0.005 && r.kind === 'sale' ? ` (${t('loss')})` : ''}</span> },
    { key: 'margin', label: 'Gross margin %', type: 'pct', value: r => (r.gp == null || r.net <= 0 ? -999 : r.gp / r.net), render: r => r.gp == null || r.net <= 0 ? t('n/a') : pct(r.gp / r.net),
      totalFn: rows => { const a = rows.reduce((x, r) => r.cost == null ? x : ({ gp: x.gp + r.gp, costedNet: x.costedNet + r.net }), { gp: 0, costedNet: 0 }); return marginOf(a) ?? 0 } },
    { key: 'status', label: 'Cost basis', render: r => t(STATUS_LABEL[r.status as keyof typeof STATUS_LABEL]), defaultHidden: false },
  ]
}
const lineRow = (l: ProfitLine): Row => ({ ...l, _id: l.id })
function LineView({ ctx, rows: given, title }: { ctx: Ctx; rows?: ProfitLine[]; title?: string }) {
  const ls = given ?? ctx.lines
  const cur = useMemo(() => total(ls), [ls]), prev = useMemo(() => (ctx.cmp && !given ? total(ctx.prevLines) : null), [ctx.prevLines, ctx.cmp, given])
  const cols = useMemo(() => lineCols(ctx), []) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => ls.map(lineRow), [ls])
  useExport(ctx, title ?? ctx.view.name, cols, rows)
  const lc = useListColumns('mis-lines', cols, rows)
  return (
    <>
      <GpMetrics cur={cur} prev={prev} cmp={!!prev} />
      <section className="mis-table" data-testid="mis-table">
        <div className="mis-table-head"><h2>{t(title ?? 'Invoice lines')}</h2><p className="mis-question">{t('Click a document number to open the invoice. Returns show as negative lines under their credit note.')}</p>{lc.chooser}</div>
        <DataTable tools cols={lc.visibleCols} rows={rows} onRowClick={r => r.invoiceId && ctx.openDrawer({ kind: 'invoice', id: r.invoiceId })} caption={title ?? 'Invoice lines'} empty={t('No invoice lines match these filters.')} />
      </section>
    </>
  )
}

/* ---------- the view switch ---------- */
function ViewBody({ ctx }: { ctx: Ctx }) {
  const v = ctx.view.id
  if (DIMS[v]) return <DimensionView key={v} ctx={ctx} spec={DIMS[v]} />
  switch (v) {
    case 'branch': return <DimensionView key={v} ctx={ctx} spec={branchDim} />
    case 'line': return <LineView ctx={ctx} />
    case 'pnl': return <PnlView ctx={ctx} />
    case 'expenses': return <PnlView ctx={ctx} expenses />
    case 'trend': return <TrendView ctx={ctx} />
    case 'item-trend': return <ItemTrendView ctx={ctx} />
    case 'budget': return <BudgetView ctx={ctx} />
    case 'cost-centre': return <Jump ctx={ctx} label="Open Profit & Loss by Cost Centre" to={['finance', 'cost-centres']} text="Profit by cost centre is built from cost-centre tags on ledger postings and already has its own Finance screen. It opens there with the same branch." />
    case 'extremes': return <ExtremesView ctx={ctx} />
    case 'mix': return <DimensionView key={v} ctx={ctx} spec={DIMS.item} />
    case 'new-returning': return <NewReturningView ctx={ctx} />
    case 'ranking': case 'concentration': return <ConcentrationView ctx={ctx} />
    case 'targets': return <TargetsView ctx={ctx} />
    case 'order': return <OrderView ctx={ctx} />
    case 'discount': return <DiscountView ctx={ctx} />
    case 'returns': return <ReturnsView ctx={ctx} />
    case 'below-cost': return <BelowCostView ctx={ctx} />
    case 'quote': return <QuoteView ctx={ctx} />
    case 'projects': return <ProjectsView ctx={ctx} />
    case 'service': return <ServiceView ctx={ctx} />
    case 'gmroi': return <GmroiView ctx={ctx} />
    case 'write-offs': return <WriteOffView ctx={ctx} />
    case 'ppv': return <PpvView ctx={ctx} />
    case 'landed': return <LandedView ctx={ctx} />
    case 'erosion': return <ErosionView ctx={ctx} />
    case 'bridge': return <BridgeView ctx={ctx} />
    case 'heatmap': return <HeatmapView ctx={ctx} />
    case 'whatif': return <WhatIfView ctx={ctx} />
    default: return <LineView ctx={ctx} />
  }
}
function Jump({ ctx, label, to, text }: { ctx: Ctx; label: string; to: [string, string]; text: string }) {
  return <section className="mis-panel"><p>{t(text)}</p><button className="mis-btn primary" onClick={() => ctx.navigate({ module: to[0] as never, page: to[1] })}>{t(label)} <ArrowRight size={15} aria-hidden /></button></section>
}

/* ---------- A: P&L from the ledger ---------- */
function PnlView({ ctx, expenses }: { ctx: Ctx; expenses?: boolean }) {
  const { idx, s, cmp, branch, lines } = ctx
  const je = useMemo(() => { const all = journalFor(idx); return branch === 'all' ? all : entriesForBranch(all, branch) }, [idx, branch])
  const cur = useMemo(() => profitAndLoss(idx, je, s.p.from, s.p.to, { otherIncome: SERVER }), [idx, je, s.p.from, s.p.to])
  const prev = useMemo(() => (cmp ? profitAndLoss(idx, je, cmp.from, cmp.to, { otherIncome: SERVER }) : null), [idx, je, cmp?.from, cmp?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const sum = <T extends { amount: number }>(a: T[]) => round2(a.reduce((x, r) => x + r.amount, 0))
  const facts = useMemo(() => total(lines), [lines])
  const prevMap = new Map([...(prev?.income ?? []), ...(prev?.cogs ?? []), ...(prev?.opex ?? []), ...(prev?.other ?? [])].map(r => [r.code, r.amount]))
  const rows: Row[] = [
    ...cur.income.map(r => ({ _id: r.code, section: 'Revenue', code: r.code, name: r.name, amount: r.amount, prev: prevMap.get(r.code) ?? 0, pctSales: shareOf(r.amount, cur.revenue) })),
    ...cur.cogs.map(r => ({ _id: r.code, section: 'Cost of sales', code: r.code, name: r.name, amount: r.amount, prev: prevMap.get(r.code) ?? 0, pctSales: shareOf(r.amount, cur.revenue) })),
    ...cur.other.map(r => ({ _id: r.code, section: 'Other income', code: r.code, name: r.name, amount: r.amount, prev: prevMap.get(r.code) ?? 0, pctSales: shareOf(r.amount, cur.revenue) })),
    ...cur.opex.map(r => ({ _id: r.code, section: 'Operating expenses', code: r.code, name: r.name, amount: r.amount, prev: prevMap.get(r.code) ?? 0, pctSales: shareOf(r.amount, cur.revenue) })),
  ].filter(r => !expenses || r.section === 'Operating expenses').sort((a, b) => expenses ? b.amount - a.amount : 0)
  const cols: Col[] = [
    { key: 'section', label: 'Section' }, { key: 'code', label: 'Account' }, { key: 'name', label: 'Name' },
    { key: 'amount', label: 'This period', type: 'aed', total: true }, ...(cmp ? [{ key: 'prev', label: 'Comparison', type: 'aed' as const, total: true }, { key: 'chg', label: 'Change', type: 'aed' as const, value: (r: Row) => r.amount - r.prev, render: (r: Row) => money(r.amount - r.prev) }] : []),
    { key: 'pctSales', label: '% of revenue', type: 'pct', value: r => r.pctSales ?? -999, render: r => pct(r.pctSales) },
  ]
  useExport(ctx, expenses ? 'Expense breakdown' : 'Profit and loss', cols, rows, ['From the general ledger'])
  const opProfit = round2(cur.gross - cur.op)
  const prevOp = prev ? round2(prev.gross - prev.op) : null
  const steps = [{ name: t('Revenue'), value: cur.revenue, total: true }, { name: t('Cost of sales'), value: -cur.cost }, { name: t('Gross profit (ledger)'), value: cur.gross, total: true },
    { name: t('Operating expenses'), value: -cur.op }, { name: t('Operating profit'), value: opProfit, total: true }, { name: t('Other income'), value: cur.otherTotal }, { name: t('Net profit'), value: cur.net, total: true }]
  const obs: Obs[] = []
  if (cmp && prev) {
    const d = pointsChange(marginOf({ gp: cur.gross, costedNet: cur.revenue }), marginOf({ gp: prev.gross, costedNet: prev.revenue }))
    if (d != null) obs.push({ id: 'gm', tone: d < 0 ? 'warn' : 'good', text: <>{t('Gross margin in the ledger moved')} <b>{pp(d)}</b> {t('against the comparison period.')}</> })
    const ch = changeOf(cur.op, prev.op)
    if (ch != null && Math.abs(ch) >= 0.01) obs.push({ id: 'op', tone: ch > 0 ? 'warn' : 'good', text: <>{t('Operating expenses are')} {ch > 0 ? t('up') : t('down')} {pct(Math.abs(ch))} ({money(prev.op)} → {money(cur.op)}).</> })
  }
  const topExp = [...cur.opex].sort((a, b) => b.amount - a.amount)[0]
  if (topExp && cur.op > 0) obs.push({ id: 'te', tone: 'info', text: <><b>{topExp.name}</b> {t('is the largest expense')}: {pct(shareOf(topExp.amount, cur.op))} {t('of operating expenses.')}</> })
  const diffNet = round2(cur.revenue - facts.net)
  return (
    <>
      {/* round 8: revenue is the one filled headline tile of the profit and loss; the rest are quiet */}
      <div className="mis-metrics" data-testid="mis-metrics">
        <Metric label="Revenue" value={cur.revenue} prev={prev?.revenue} tone="blue" tip="Sales accounts in the ledger (4000 to 4099), net of returns and discounts." testid="m-rev" rich />
        <Metric label="Cost of sales" value={cur.cost} prev={prev?.cost} fav="down" tone="violet" tip="Every 5000s account: cost of goods sold, stock adjustments and price differences." />
        <Metric label="Gross profit (ledger)" value={cur.gross} prev={prev?.gross} tone="teal" tip="Revenue less cost of sales in the ledger. It counts sales with no cost posted yet in full, so it can differ from gross profit on costed sales." testid="m-gp-ledger" />
        <Metric label="Gross margin" kind="pct" value={marginOf({ gp: cur.gross, costedNet: cur.revenue })} prev={prev ? marginOf({ gp: prev.gross, costedNet: prev.revenue }) : undefined} tone="teal" missing="No revenue in the period." />
        <Metric label="Operating expenses" value={cur.op} prev={prev?.op} fav="down" tone="amber" />
        <Metric label="Operating profit" value={opProfit} prev={prevOp} tone="navy" tip="Gross profit less operating expenses, before other income." />
        <Metric label="Net profit" value={cur.net} prev={prev?.net} tone="teal" tip="Gross profit + other income − operating expenses, as the ledger's Profit and Loss reports it. Corporate tax is included only if it has been booked as an expense." testid="m-net-profit" />
      </div>
      <div className="mis-grid">
        <ChartPanel title={expenses ? 'Largest expenses' : 'From revenue to net profit'} question={expenses ? 'Where does the money go?' : 'What takes revenue down to net profit?'} testid="mis-chart-pnl"
          table={expenses ? { head: ['Account', 'Amount', '% of revenue'], rows: rows.slice(0, 12).map(r => [`${r.code} ${r.name}`, money(r.amount), pct(r.pctSales)]), numeric: [false, true, true] }
            : { head: ['Step', 'Amount'], rows: steps.map(x => [x.name, money(x.value)]), numeric: [false, true] }}
          legend={expenses ? undefined : [{ color: MEASURE.net, label: 'Totals' }, { color: MEASURE.gp, label: 'Adds' }, { color: MEASURE.cost, label: 'Takes away' }]}>
          {expenses ? <SortedBars data={rows.slice(0, 12).map(r => ({ name: String(r.name), value: r.amount }))} color={MEASURE.prior} label="Expense" /> : <Waterfall steps={steps} />}
        </ChartPanel>
      </div>
      <Observations items={obs} />
      {facts.lines > 0 && <GpWhyDiffer ledger={cur} costed={facts} testid="mis-gp-why" />}
      <Notice testid="mis-reconcile" stay={Math.abs(diffNet) >= 0.01}>{t('Reconciliation')}: {t('ledger revenue')} {money(cur.revenue)} {t('against invoice-line net sales')} {money(facts.net)}{Math.abs(diffNet) < 0.01 ? ` — ${t('they agree.')}` : ` — ${t('difference')} ${money(diffNet)}. ${t('Differences come from postings that are not invoice lines (manual journals to sales accounts, early-payment discounts, opening invoices, credit notes without returned goods) and from ledger postings in other periods.')}`}</Notice>
      <section className="mis-table" data-testid="mis-table">
        <div className="mis-table-head"><h2>{t(expenses ? 'Expenses by account' : 'Profit and loss by account')}</h2><p className="mis-question">{t('From the general ledger for the period. Open General Ledger in Finance for the postings behind an account.')}</p></div>
        <DataTable tools cols={cols} rows={rows} groupBy={expenses ? undefined : 'section'} caption="Profit and loss" onRowClick={() => ctx.navigate({ module: 'finance', page: 'ledger' })} />
      </section>
      <p className="mis-question">{t('Totals')}: {t('revenue')} {money(sum(cur.income))}, {t('cost of sales')} {money(sum(cur.cogs))}, {t('other income')} {money(cur.otherTotal)}, {t('operating expenses')} {money(cur.op)}.</p>
    </>
  )
}

/* ---------- A: by period ---------- */
const bucketOf = (d: string, g: State['grain']) => g === 'year' ? d.slice(0, 4) : g === 'quarter' ? `${d.slice(0, 4)} Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}` : d.slice(0, 7)
function TrendView({ ctx }: { ctx: Ctx }) {
  const { lines, s, set, cmp, prevLines } = ctx
  const buckets = useMemo(() => {
    const months = monthsWithRecords(lines.map(l => l.month), s.p.from, s.p.to)
    const keys = s.grain === 'month' ? months : [...new Set(months.map(m => bucketOf(m + '-01', s.grain)))]
    const g = new Map(groupBy(lines, l => bucketOf(l.date, s.grain)).map(a => [a.key, a]))
    return keys.map(k => g.get(k) ?? { ...total([]), key: k, label: k })
  }, [lines, s.grain, s.p.from, s.p.to])
  const cur = total(lines), prev = cmp ? total(prevLines) : null
  const data = buckets.map(a => ({ name: a.key, net: a.net, gp: a.gp, margin: marginOf(a) }))
  const rows = buckets.map(a => ({ ...toRow(a), label: a.key }))
  const cols = aggCols(s.grain === 'month' ? 'Month' : s.grain === 'quarter' ? 'Quarter' : 'Year', cur.net, cur.gp)
  useExport(ctx, 'Profitability by period', cols, rows)
  const best = [...buckets].filter(b => b.net > 0).sort((a, b) => (marginOf(b) ?? 0) - (marginOf(a) ?? 0))
  const obs: Obs[] = []
  if (best.length > 1) obs.push({ id: 'b', tone: 'info', text: <>{t('Highest margin')}: <b>{best[0].key}</b> ({pct(marginOf(best[0]))}); {t('lowest')}: <b>{best.at(-1)!.key}</b> ({pct(marginOf(best.at(-1)!))}).</> })
  const empty = buckets.filter(b => !b.lines).length
  if (empty) obs.push({ id: 'e', tone: 'info', text: <>{empty} {t('of')} {buckets.length} {t('periods have no sales. They show as gaps, not zero margin.')}</> })
  return (
    <>
      <GpMetrics cur={cur} prev={prev} cmp={!!cmp} />
      <div className="mis-grid">
        <ChartPanel wide title="Net sales and gross profit over time" question="Is profit growing with sales, and is the margin holding?" testid="mis-chart-trend"
          legend={[{ color: MEASURE.net, label: 'Net sales' }, { color: MEASURE.gp, label: 'Gross profit' }, { color: MEASURE.prior, label: 'Gross margin % (right axis)', dashed: true }]}
          table={{ head: ['Period', 'Net sales', 'Gross profit', 'Gross margin %'], rows: data.map(d => [d.name, money(d.net), money(d.gp), pct(d.margin)]), numeric: [false, true, true, true] }}>
          <div className="mis-chart-tools"><div className="mis-seg" role="group" aria-label={t('Grain')}>{(['month', 'quarter', 'year'] as const).map(g => <button key={g} type="button" aria-pressed={s.grain === g} onClick={() => set({ grain: g })}>{t(g === 'month' ? 'Monthly' : g === 'quarter' ? 'Quarterly' : 'Yearly')}</button>)}</div></div>
          <TrendChart data={data.map(d => ({ ...d, net: buckets.find(b => b.key === d.name)!.lines ? d.net : null, gp: buckets.find(b => b.key === d.name)!.lines ? d.gp : null }))}
            series={[{ key: 'net', label: 'Net sales', color: MEASURE.net }, { key: 'gp', label: 'Gross profit', color: MEASURE.gp }, { key: 'margin', label: 'Gross margin %', color: MEASURE.prior, dashed: true, fmt: 'pct', right: true }]} height={280} />
        </ChartPanel>
      </div>
      <Observations items={obs} />
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('By period')}</h2></div>
        <DataTable cols={cols} rows={rows} caption="Profitability by period" onRowClick={r => s.grain === 'month' && ctx.drill('month', String(r.key), String(r.key))} /></section>
    </>
  )
}
function ItemTrendView({ ctx }: { ctx: Ctx }) {
  const { lines, s } = ctx
  const months = monthsWithRecords(lines.map(l => l.month), s.p.from, s.p.to)
  const top = groupBy(lines, l => l.sku, l => l.item).filter(a => a.key && a.key !== NO_KEY).sort((a, b) => b.gp - a.gp).slice(0, 4)
  const data = months.map(m => { const row: Record<string, string | number | null> = { name: m }; for (const a of top) { const ls = lines.filter(l => l.sku === a.key && l.month === m); row[a.key] = ls.length ? total(ls).gp : null } return row })
  const cols: Col[] = [{ key: 'name', label: 'Month' }, ...top.map(a => ({ key: a.key, label: a.label, type: 'aed' as const, total: true }))]
  const rows = data.map(d => ({ _id: String(d.name), ...d }))
  useExport(ctx, 'Product profitability trend', cols, rows)
  const colors = ['#087F83', '#7054D6', '#3275CC', '#B57616']
  return (
    <>
      <div className="mis-grid"><ChartPanel wide title="Gross profit of the top four items, by month" question="Are the items that earn the most holding up?" testid="mis-chart-item-trend"
        legend={top.map((a, i) => ({ color: colors[i], label: a.label }))} table={{ head: ['Month', ...top.map(a => a.label)], rows: data.map(d => [String(d.name), ...top.map(a => d[a.key] == null ? t('no sales') : money(Number(d[a.key])))]), numeric: [false, ...top.map(() => true)] }}>
        <TrendChart data={data} series={top.map((a, i) => ({ key: a.key, label: a.label, color: colors[i] }))} />
      </ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Gross profit by month')}</h2><p className="mis-question">{t('Empty cells are months with no sales of the item, not zero profit.')}</p></div><DataTable cols={cols} rows={rows} caption="Product profitability trend" /></section>
    </>
  )
}

/* ---------- A: actual against budget ---------- */
function BudgetView({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const year = s.p.to.slice(0, 4)
  const budgets = (idx.data.budgets ?? []).filter(b => b.year === year && (branch === 'all' || b.cc === branch || b.cc === 'all' || !b.cc))
  if (!budgets.length) return <DataNeeded title="Actual against budget" needs={tf(branch === 'all' ? 'No budget is set for {year}. Enter budgets per account in Finance › Budget vs Actual, then this view compares them with the ledger.' : 'No budget is set for {year} for this branch. Enter budgets per account in Finance › Budget vs Actual, then this view compares them with the ledger.', { year })}><button className="mis-btn" onClick={() => ctx.navigate({ module: 'finance', page: 'budgets' })}>{t('Open Budget vs Actual')} <ArrowRight size={14} /></button></DataNeeded>
  return <BudgetViewBody ctx={ctx} />
}
function BudgetViewBody({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const year = s.p.to.slice(0, 4)
  const budgets = (idx.data.budgets ?? []).filter(b => b.year === year && (branch === 'all' || b.cc === branch || b.cc === 'all' || !b.cc))
  const je = useMemo(() => { const all = journalFor(idx); return branch === 'all' ? all : entriesForBranch(all, branch) }, [idx, branch])
  const pl = useMemo(() => profitAndLoss(idx, je, `${year}-01-01`, s.p.to, { otherIncome: SERVER }), [idx, je, year, s.p.to])
  const actual = new Map([...pl.income, ...pl.cogs, ...pl.opex, ...pl.other].map(r => [r.code, r]))
  const elapsed = Math.min(1, (Number(s.p.to.slice(5, 7)) - 1 + Number(s.p.to.slice(8, 10)) / 31) / 12)
  const byAcc = new Map<string, number>(); for (const b of budgets) byAcc.set(b.account, (byAcc.get(b.account) ?? 0) + b.amount)
  const rows: Row[] = [...byAcc].map(([code, amount]) => {
    const a = actual.get(code); const acc = idx.data.accounts.find(x => x.code === code)
    const income = acc?.type === 'Income'; const act = a?.amount ?? 0; const toDate = round2(amount * elapsed)
    const variance = round2(act - toDate)
    return { _id: code, code, name: acc?.name ?? code, type: income ? 'Income' : 'Expense', budget: amount, toDate, actual: act, variance, fav: income ? variance >= 0 : variance <= 0 }
  })
  const cols: Col[] = [{ key: 'code', label: 'Account' }, { key: 'name', label: 'Name' }, { key: 'type', label: 'Type' }, { key: 'budget', label: 'Budget for the year', type: 'aed', total: true },
    { key: 'toDate', label: 'Budget to date (time-based)', type: 'aed', total: true }, { key: 'actual', label: 'Actual to date', type: 'aed', total: true },
    { key: 'variance', label: 'Variance', type: 'aed', render: r => <>{money(r.variance)} <span className={cx('flag', r.fav ? '' : 'bad')}>{t(r.fav ? 'favourable' : 'unfavourable')}</span></> }]
  useExport(ctx, 'Actual against budget', cols, rows, [`Budget year ${year}, to ${fmtDate(s.p.to)}`])
  return (
    <>
      <Notice>{t('Budgets are annual per account. "Budget to date" spreads the year evenly by days elapsed to')} {fmtDate(s.p.to)}. {t('Higher income is favourable; higher expense is unfavourable.')}</Notice>
      <div className="mis-grid"><ChartPanel wide title="Actual against budget to date" question="Which accounts are ahead of or behind budget?" testid="mis-chart-budget"
        legend={[{ color: MEASURE.net, label: 'Actual to date' }, { color: MEASURE.prior, label: 'Budget to date' }]}
        table={{ head: ['Account', 'Budget to date', 'Actual', 'Variance'], rows: rows.map(r => [`${r.code} ${r.name}`, money(r.toDate), money(r.actual), money(r.variance)]), numeric: [false, true, true, true] }}>
        <GroupedBars data={rows.slice(0, 10).map(r => ({ name: String(r.name), actual: r.actual, budget: r.toDate }))} series={[{ key: 'actual', label: 'Actual to date', color: MEASURE.net }, { key: 'budget', label: 'Budget to date', color: MEASURE.prior }]} />
      </ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Accounts with a budget')}</h2></div><DataTable cols={cols} rows={rows} caption="Actual against budget" /></section>
    </>
  )
}

/* ---------- C: highest and lowest margin ---------- */
function ExtremesView({ ctx }: { ctx: Ctx }) {
  const { lines } = ctx
  const cur = total(lines)
  const minShare = 0.005
  const items = groupBy(lines.filter(l => l.sku), l => l.sku, l => l.item).filter(a => marginOf(a) != null && (shareOf(a.net, cur.net) ?? 0) >= minShare)
  const hi = [...items].sort((a, b) => marginOf(b)! - marginOf(a)!).slice(0, 10), lo = [...items].sort((a, b) => marginOf(a)! - marginOf(b)!).slice(0, 10)
  const cols = aggCols('Item', cur.net, cur.gp)
  const rows = [...hi.map(a => ({ ...toRow(a), _id: 'h' + a.key, rank: 'Highest' })), ...lo.map(a => ({ ...toRow(a), _id: 'l' + a.key, rank: 'Lowest' }))]
  useExport(ctx, 'Highest and lowest margin items', [{ key: 'rank', label: 'List' }, ...cols], rows)
  return (
    <>
      <Notice>{t('Items with less than 0.5% of net sales are left out, so a single small sale cannot top the list.')}</Notice>
      <div className="mis-grid">
        <ChartPanel title="Highest gross margin" testid="mis-chart-hi" table={{ head: ['Item', 'Gross margin %', 'Net sales'], rows: hi.map(a => [a.label, pct(marginOf(a)), money(a.net)]), numeric: [false, true, true] }}>
          <SortedBars data={hi.map(a => ({ name: a.label, id: a.key, value: marginOf(a)! }))} measure="pct" label="Gross margin" onPick={d => ctx.drill('sku', d.id!, d.name)} /></ChartPanel>
        <ChartPanel title="Lowest gross margin" testid="mis-chart-lo" table={{ head: ['Item', 'Gross margin %', 'Net sales'], rows: lo.map(a => [a.label, pct(marginOf(a)), money(a.net)]), numeric: [false, true, true] }}>
          <SortedBars data={lo.map(a => ({ name: a.label, id: a.key, value: marginOf(a)! }))} measure="pct" color={MEASURE.prior} label="Gross margin" onPick={d => ctx.drill('sku', d.id!, d.name)} /></ChartPanel>
      </div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Highest and lowest')}</h2></div><DataTable cols={[{ key: 'rank', label: 'List' }, ...cols]} rows={rows} groupBy="rank" caption="Highest and lowest margin items" onRowClick={r => ctx.drill('sku', String(r.key), String(r.label))} /></section>
    </>
  )
}

/* ---------- D: new and returning ---------- */
function NewReturningView({ ctx }: { ctx: Ctx }) {
  const { lines, all, s } = ctx
  const first = useMemo(() => firstPurchase(all), [all])
  const cls = (l: ProfitLine) => { const f = first.get(l.customerId); return !f ? 'Returns only' : f >= s.p.from ? 'New in this period' : 'Returning' }
  const rows = groupBy(lines, cls)
  const cur = total(lines)
  const cols = aggCols('Customers', cur.net, cur.gp, undefined, [{ key: 'customers', label: 'Customers', type: 'num' }])
  const tr: Row[] = rows.map(a => ({ ...toRow(a), customers: new Set(lines.filter(l => cls(l) === a.key).map(l => l.customerId)).size }))
  useExport(ctx, 'New and returning customers', cols, tr, [`New = first invoice on or after ${s.p.from}, looking back over every invoice in these books`])
  return (
    <>
      <Notice>{t('Classification: a customer is new when their first invoice in these books falls inside the period, and returning when they were invoiced before')} {fmtDate(s.p.from)}. {t('History before the books started (opening balances) is not counted.')}</Notice>
      <GpMetrics cur={cur} prev={null} cmp={false} />
      <div className="mis-grid"><ChartPanel title="Gross profit by customer status" testid="mis-chart-nr" table={{ head: ['Status', 'Customers', 'Net sales', 'Gross profit', 'Gross margin %'], rows: tr.map(r => [r.label, r.customers, money(r.net), money(r.gp), pct(marginOf(r as unknown as Agg))]), numeric: [false, true, true, true, true] }}>
        <GroupedBars data={tr.map(r => ({ name: String(r.label), net: r.net, gp: r.gp }))} series={[{ key: 'net', label: 'Net sales', color: MEASURE.net }, { key: 'gp', label: 'Gross profit', color: MEASURE.gp }]} /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('New and returning')}</h2></div><DataTable cols={cols} rows={tr} caption="New and returning customers" /></section>
    </>
  )
}

/* ---------- D/I: concentration ---------- */
function ConcentrationView({ ctx }: { ctx: Ctx }) {
  const { lines } = ctx
  const [by, setBy] = useState<'customer' | 'item'>('customer')
  const rows = groupBy(lines, by === 'customer' ? l => l.customerId : l => l.sku || l.item, by === 'customer' ? l => l.customer : l => l.item)
  const cur = total(lines)
  const ranked: Row[] = []
  for (let i = 0, run = 0, runGp = 0; i < rows.length; i++) { const a = rows[i]; run += a.net; runGp += a.gp; ranked.push({ ...toRow(a), rank: i + 1, cumNet: shareOf(run, cur.net), cumGp: shareOf(runGp, cur.gp) }) }
  const cNet = concentration(rows.map(a => ({ value: a.net }))), cGp = concentration(rows.map(a => ({ value: a.gp })))
  const cols = aggCols(by === 'customer' ? 'Customer' : 'Item', cur.net, cur.gp, undefined, [{ key: 'rank', label: 'Rank', type: 'num' }])
  const allCols = [...cols, { key: 'cumNet', label: 'Cumulative share of net sales', type: 'pct' as const, value: (r: Row) => r.cumNet ?? 0, render: (r: Row) => pct(r.cumNet) }, { key: 'cumGp', label: 'Cumulative share of gross profit', type: 'pct' as const, value: (r: Row) => r.cumGp ?? 0, render: (r: Row) => pct(r.cumGp) }]
  useExport(ctx, `Concentration by ${by}`, allCols, ranked)
  return (
    <>
      <div className="mis-filters"><div className="mis-seg" role="group" aria-label={t('Rank')}>{(['customer', 'item'] as const).map(b => <button key={b} type="button" aria-pressed={by === b} onClick={() => setBy(b)}>{t(b === 'customer' ? 'Customers' : 'Items')}</button>)}</div></div>
      <div className="mis-metrics">
        <Metric label="Top 5 share of net sales" kind="pct" value={cNet.top5Share} fav="none" tone="blue" missing="No positive sales." />
        <Metric label="Top 5 share of gross profit" kind="pct" value={cGp.top5Share} fav="none" tone="teal" missing="No positive gross profit." />
        <Metric label="Needed for 80% of net sales" kind="num" value={cNet.toCut} fav="none" tone="navy" note={`${t('of')} ${cNet.count}`} />
        <Metric label="Needed for 80% of gross profit" kind="num" value={cGp.toCut} fav="none" tone="navy" note={`${t('of')} ${cGp.count}`} />
      </div>
      <div className="mis-grid"><ChartPanel wide title="Cumulative share, largest first" question="How quickly do the biggest names add up?" testid="mis-chart-pareto"
        legend={[{ color: MEASURE.net, label: 'Cumulative net sales' }, { color: MEASURE.gp, label: 'Cumulative gross profit' }]}
        table={{ head: ['Rank', 'Name', 'Cumulative net sales', 'Cumulative gross profit'], rows: ranked.slice(0, 30).map(r => [r.rank, String(r.label), pct(r.cumNet), pct(r.cumGp)]), numeric: [true, false, true, true] }}>
        <TrendChart thin={false} data={ranked.slice(0, 40).map(r => ({ name: String(r.rank), net: r.cumNet, gp: r.cumGp }))} series={[{ key: 'net', label: 'Cumulative net sales', color: MEASURE.net, fmt: 'pct' }, { key: 'gp', label: 'Cumulative gross profit', color: MEASURE.gp, fmt: 'pct' }]} />
      </ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Ranking')}</h2></div><DataTable cols={allCols} rows={ranked} caption="Concentration" onRowClick={r => ctx.drill(by === 'customer' ? 'customerId' : 'sku', String(r.key), String(r.label))} /></section>
    </>
  )
}

/* ---------- E: targets ---------- */
function TargetsView({ ctx }: { ctx: Ctx }) {
  const { idx, s } = ctx
  const months = monthsBetween(s.p.from, s.p.to)
  const tg = (idx.data.salesmanTargets ?? []).filter(x => months.includes(x.month))
  if (!tg.length && !(idx.data.salesmen ?? []).some(x => x.target)) return <DataNeeded title="Targets and achievement" needs="No salesperson targets are set for these months. Set monthly targets on each salesperson (Sales › Salesmen), then this view compares them with net sales and gross profit." />
  return <TargetsViewBody ctx={ctx} />
}
function TargetsViewBody({ ctx }: { ctx: Ctx }) {
  const { idx, lines, s } = ctx
  const months = monthsBetween(s.p.from, s.p.to)
  const tg = (idx.data.salesmanTargets ?? []).filter(x => months.includes(x.month))
  const sm = idx.data.salesmen ?? []
  const rows: Row[] = sm.map(p => {
    const target = round2(months.reduce((a, m) => a + (tg.find(x => x.salesmanId === p.id && x.month === m)?.amount ?? p.target ?? 0), 0))
    const a = total(lines.filter(l => l.salesmanId === p.id))
    return { _id: p.id, name: p.name, target, net: a.net, gp: a.gp, margin: marginOf(a), ach: target > 0 ? a.net / target : null }
  }).filter(r => r.target || r.net)
  const cols: Col[] = [{ key: 'name', label: 'Salesperson', noProfile: true }, { key: 'target', label: 'Sales target', type: 'aed', total: true }, { key: 'net', label: 'Net sales', type: 'aed', total: true },
    { key: 'ach', label: 'Achievement', type: 'pct', value: r => r.ach ?? -999, render: r => r.ach == null ? t('No target') : pct(r.ach) }, { key: 'gp', label: 'Gross profit', type: 'aed', total: true }, { key: 'margin', label: 'Gross margin %', type: 'pct', value: r => r.margin ?? -999, render: r => pct(r.margin) }]
  useExport(ctx, 'Targets and achievement', cols, rows)
  return (
    <>
      <Notice>{t('Targets are sales targets. No gross-profit target exists in the masters, so gross profit is shown beside them without a target.')}</Notice>
      <div className="mis-grid"><ChartPanel wide title="Net sales against target" testid="mis-chart-targets" legend={[{ color: MEASURE.net, label: 'Net sales' }, { color: MEASURE.prior, label: 'Target' }, { color: MEASURE.gp, label: 'Gross profit' }]}
        table={{ head: ['Salesperson', 'Target', 'Net sales', 'Achievement', 'Gross profit'], rows: rows.map(r => [String(r.name), money(r.target), money(r.net), r.ach == null ? t('No target') : pct(r.ach), money(r.gp)]), numeric: [false, true, true, true, true] }}>
        <GroupedBars data={rows.map(r => ({ name: String(r.name), net: r.net, target: r.target, gp: r.gp }))} series={[{ key: 'net', label: 'Net sales', color: MEASURE.net }, { key: 'target', label: 'Target', color: MEASURE.prior }, { key: 'gp', label: 'Gross profit', color: MEASURE.gp }]} />
      </ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Salespeople')}</h2></div><DataTable cols={cols} rows={rows} caption="Targets and achievement" onRowClick={r => ctx.drill('salesmanId', r._id, String(r.name))} /></section>
    </>
  )
}

/* ---------- F: orders (billed against estimated) ---------- */
function OrderView({ ctx }: { ctx: Ctx }) {
  const { idx, lines, s, branch } = ctx
  const byInv = useMemo(() => { const m = new Map<string, Agg>(); for (const a of groupBy(ctx.all, l => l.invoiceId)) m.set(a.key, a); return m }, [ctx.all])
  // 15 Dec: an invoice over several orders counts towards each order only the lines that bill that order
  const byInvSo = useMemo(() => new Map(groupBy(ctx.all.filter(l => l.soId), l => `${l.invoiceId}|${l.soId}`).map(a => [a.key, a])), [ctx.all])
  const rows: Row[] = idx.data.salesOrders.filter(so => so.date >= s.p.from && so.date <= s.p.to && so.status !== 'Cancelled' && (branch === 'all' || idx.whs.get(so.wh)?.branchId === branch)).map(so => {
    const invs = idx.data.invoices.filter(i => billsOrder(i, so.id))
    const billed = invs.map(i => i.soIds?.length ? byInvSo.get(`${i.id}|${so.id}`) : byInv.get(i.id)).filter(Boolean) as Agg[]
    const bNet = round2(billed.reduce((a, x) => a + x.net, 0)), bGp = round2(billed.reduce((a, x) => a + x.gp, 0)), bCostedNet = billed.reduce((a, x) => a + x.costedNet, 0)
    const invoiced = new Map<string, number>(); for (const i of invs) for (const l of invoiceLines(idx.data, i)) if (!i.soIds?.length || ((l as { soId?: string }).soId || i.soId) === so.id) invoiced.set(l.sku, (invoiced.get(l.sku) ?? 0) + l.qty)
    let eNet = 0, eCost = 0
    for (const l of so.lines) { const left = Math.max(0, l.qty - (invoiced.get(l.sku) ?? 0)); if (!left) continue; eNet += left * l.price; eCost += left * avgCostAsOf(idx, l.sku, so.date) }
    return { _id: so.id, so: so.no, date: so.date, customer: idx.customers.get(so.customerId)?.name ?? '', status: so.status, billedNet: bNet, billedGp: bGp, billedMargin: bCostedNet > 0 ? bGp / bCostedNet : null, estNet: round2(eNet), estGp: round2(eNet - eCost), estMargin: eNet > 0 ? (eNet - eCost) / eNet : null }
  })
  const cols: Col[] = [{ key: 'so', label: 'Order', render: r => <button className="mis-link" onClick={e => { e.stopPropagation(); ctx.openDrawer({ kind: 'so', id: r._id }) }}>{r.so}</button> }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer', noProfile: true }, { key: 'status', label: 'Status' },
    { key: 'billedNet', label: 'Billed net sales', type: 'aed', total: true }, { key: 'billedGp', label: 'Billed gross profit', type: 'aed', total: true }, { key: 'billedMargin', label: 'Billed margin', type: 'pct', value: r => r.billedMargin ?? -999, render: r => pct(r.billedMargin) },
    { key: 'estNet', label: 'Not billed yet (estimated)', type: 'aed', total: true }, { key: 'estGp', label: 'Estimated gross profit', type: 'aed', total: true, render: r => <span className="flag est">{money(r.estGp)}</span> }, { key: 'estMargin', label: 'Estimated margin', type: 'pct', value: r => r.estMargin ?? -999, render: r => pct(r.estMargin) }]
  useExport(ctx, 'Sales order profitability', cols, rows, ['Estimated = unbilled quantity at order price less moving average cost on the order date'])
  void lines
  return (
    <>
      <Notice>{t('Billed values are booked (invoice lines and their posted cost). Values not billed yet are estimates: order price less the moving average cost on the order date. They are labelled and never added to booked profit.')}</Notice>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Orders raised in the period')}</h2></div><DataTable tools cols={cols} rows={rows} caption="Sales order profitability" onRowClick={r => ctx.openDrawer({ kind: 'so', id: r._id })} empty={t('No sales orders in this period.')} /></section>
    </>
  )
}

/* ---------- F: discount, returns, below cost, quotations ---------- */
function DiscountView({ ctx }: { ctx: Ctx }) {
  const sales = ctx.lines.filter(l => l.kind === 'sale')
  const cur = total(sales)
  const rows = groupBy(sales, l => l.customerId, l => l.customer).filter(a => a.discount > 0.005).sort((a, b) => b.discount - a.discount)
  const cols = aggCols('Customer', cur.net, cur.gp, undefined, [{ key: 'list', label: 'List value', type: 'aed', total: true }, { key: 'discount', label: 'Discount given', type: 'aed', total: true }, { key: 'discRate', label: 'Discount rate', type: 'pct', value: r => shareOf(r.discount, r.list) ?? 0, render: r => pct(shareOf(r.discount, r.list)) }])
  const tr = rows.map(toRow)
  useExport(ctx, 'Discount impact', cols, tr)
  const gpAtList = cur.gp + cur.discount
  return (
    <>
      <div className="mis-metrics">
        <Metric label="List value of sales" value={cur.list} fav="none" tone="blue" tip="Quantity × list price before line discount." />
        <Metric label="Discounts given" value={cur.discount} fav="down" tone="amber" note={`${pct(shareOf(cur.discount, cur.list))} ${t('of list value')}`} />
        <Metric label="Gross profit" value={cur.gp} tone="teal" />
        <Metric label="Gross margin before discount" kind="pct" value={marginOf({ gp: gpAtList, costedNet: cur.costedNet + cur.discount })} fav="none" tone="navy" tip="What the margin would have been at list price, on the same quantities. Illustrative." />
        <Metric label="Gross margin after discount" kind="pct" value={marginOf(cur)} fav="none" tone="teal" />
      </div>
      {cur.discount <= 0.005 && <Notice>{t('No line discounts in this selection. Invoice-level discounts, if any, are not split by line and are not included here.')}</Notice>}
      <div className="mis-grid"><ChartPanel title="Discount given by customer" testid="mis-chart-discount" table={{ head: ['Customer', 'Discount', 'Discount rate'], rows: rows.slice(0, 12).map(a => [a.label, money(a.discount), pct(shareOf(a.discount, a.list))]), numeric: [false, true, true] }}>
        <SortedBars data={rows.slice(0, 12).map(a => ({ name: a.label, id: a.key, value: a.discount }))} color={MEASURE.prior} label="Discount" onPick={d => ctx.drill('customerId', d.id!, d.name)} /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Customers who received discounts')}</h2></div><DataTable tools cols={cols} rows={tr} caption="Discount impact" onRowClick={r => ctx.drill('customerId', String(r.key), String(r.label))} /></section>
    </>
  )
}
function ReturnsView({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const rets = ctx.lines.filter(l => l.kind === 'return')
  const sales = total(ctx.lines.filter(l => l.kind === 'sale'))
  const reason = new Map((idx.data.salesReturns ?? []).map(r => [r.creditNoteNo, r.reason || 'Not given']))
  const rows = groupBy(rets, l => reason.get(l.doc) ?? 'Not given')
  const r = total(rets)
  const cols = aggCols('Reason', r.net, r.gp)
  const tr = rows.map(toRow)
  useExport(ctx, 'Returns and credit notes', cols, tr)
  const unlinked = (idx.data.invoices ?? []).filter(i => i.date >= s.p.from && i.date <= s.p.to && (branch === 'all' || i.branchId === branch) && (i.credits ?? 0) > 0).reduce((a, i) => a + (i.credits ?? 0), 0)
  return (
    <>
      <div className="mis-metrics">
        <Metric label="Sales returned (net)" value={-r.net} fav="down" tone="amber" />
        <Metric label="Cost put back into stock" value={-r.cost} fav="none" tone="violet" />
        <Metric label="Gross profit reversed" value={-r.gp} fav="down" tone="teal" />
        <Metric label="Returns as share of sales" kind="pct" value={shareOf(-r.net, sales.net + (-r.net))} fav="down" tone="navy" missing="No sales." />
      </div>
      {unlinked > 0.005 && <Notice>{t('Invoices in this period also carry')} {money(unlinked)} {t('of credit notes set off against them (VAT included). Those without returned goods are price adjustments and are not split by line here; they appear in the ledger revenue on Profit and loss.')}</Notice>}
      <div className="mis-grid"><ChartPanel title="Returns by reason" testid="mis-chart-returns" table={{ head: ['Reason', 'Net sales reversed', 'Gross profit reversed'], rows: rows.map(a => [a.label, money(-a.net), money(-a.gp)]), numeric: [false, true, true] }}>
        <SortedBars data={rows.map(a => ({ name: a.label, value: -a.net }))} color={MEASURE.prior} label="Net sales reversed" /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Returned lines')}</h2></div></section>
      <LineView ctx={ctx} rows={rets} title="Returned lines" />
    </>
  )
}
function BelowCostView({ ctx }: { ctx: Ctx }) {
  const { s, set } = ctx
  const th = s.threshold / 100
  const rows = ctx.lines.filter(l => l.kind === 'sale' && l.gp != null && l.net > 0 && l.gp / l.net < th)
  const loss = rows.filter(l => l.gp! < -0.005)
  return (
    <>
      <div className="mis-filters"><label className="mis-f"><span>{t('Margin below (%)')}</span><input type="number" min={-100} max={100} step={1} value={s.threshold} onChange={e => set({ threshold: Number(e.target.value) || 0 })} data-testid="mis-threshold" /></label>
        <p className="mis-question">{t('Lines sold below cost always show. Lines with zero or negative net sales, and lines not costed yet, are left out because a margin on them would mislead.')}</p></div>
      <div className="mis-metrics">
        <Metric label="Lines below cost" kind="num" value={loss.length} fav="down" tone="amber" />
        <Metric label="Gross loss on them" value={round2(loss.reduce((a, l) => a + l.gp!, 0))} fav="up" tone="amber" />
        <Metric label={tf('Lines below {n}% margin', { n: s.threshold })} kind="num" value={rows.length} fav="down" tone="navy" />
        <Metric label="Invoices affected" kind="num" value={new Set(rows.map(l => l.invoiceId)).size} fav="down" tone="navy" />
      </div>
      <LineView ctx={ctx} rows={rows} title={tf('Lines below {n}% gross margin', { n: s.threshold })} />
    </>
  )
}
function QuoteView({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const byInv = useMemo(() => new Map(groupBy(ctx.all, l => l.invoiceId).map(a => [a.key, a])), [ctx.all])
  const byInvSo = useMemo(() => new Map(groupBy(ctx.all.filter(l => l.soId), l => `${l.invoiceId}|${l.soId}`).map(a => [a.key, a])), [ctx.all])
  const rows: Row[] = (idx.data.quotations ?? []).filter(q => q.date >= s.p.from && q.date <= s.p.to && (branch === 'all' || idx.whs.get(q.wh)?.branchId === branch)).map(q => {
    const net = round2(q.lines.reduce((a, l) => a + l.qty * l.price, 0)), cost = round2(q.lines.reduce((a, l) => a + l.qty * avgCostAsOf(idx, l.sku, q.date), 0))
    const invs = q.soId ? idx.data.invoices.filter(i => billsOrder(i, q.soId!)) : []
    const act = invs.map(i => i.soIds?.length ? byInvSo.get(`${i.id}|${q.soId}`) : byInv.get(i.id)).filter(Boolean) as Agg[]
    const aNet = act.reduce((a, x) => a + x.costedNet, 0), aGp = act.reduce((a, x) => a + x.gp, 0)
    const estM = net > 0 ? (net - cost) / net : null, actM = aNet > 0 ? aGp / aNet : null
    return { _id: q.id, no: q.no, date: q.date, customer: idx.customers.get(q.customerId)?.name ?? '', status: q.status, net, estCost: cost, estGp: round2(net - cost), estMargin: estM, linked: invs.length ? invs.map(i => i.no).join(', ') : '', actMargin: actM, variance: pointsChange(actM, estM) }
  })
  const cols: Col[] = [{ key: 'no', label: 'Quotation', render: r => <button className="mis-link" onClick={e => { e.stopPropagation(); ctx.openDrawer({ kind: 'quote', id: r._id }) }}>{r.no}</button> }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer', noProfile: true }, { key: 'status', label: 'Status' },
    { key: 'net', label: 'Quoted net value', type: 'aed', total: true }, { key: 'estCost', label: 'Estimated cost', type: 'aed', total: true }, { key: 'estGp', label: 'Estimated gross profit', type: 'aed', total: true },
    { key: 'estMargin', label: 'Estimated margin', type: 'pct', value: r => r.estMargin ?? -999, render: r => <span className="flag est">{pct(r.estMargin)}</span> }, { key: 'linked', label: 'Invoiced as' },
    { key: 'actMargin', label: 'Actual margin', type: 'pct', value: r => r.actMargin ?? -999, render: r => r.linked ? pct(r.actMargin) : t('Not invoiced') }, { key: 'variance', label: 'Actual − estimate', type: 'num', value: r => r.variance ?? -999, render: r => pp(r.variance) }]
  useExport(ctx, 'Quotation margin (estimated)', cols, rows, ['Estimated cost = moving average cost on the quotation date'])
  return (
    <>
      <Notice>{t('Quotation margins are estimates: quoted price less the moving average cost of each item on the quotation date. Actual margin appears once the quotation became an order and was invoiced; the variance is in percentage points.')}</Notice>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Quotations in the period')}</h2></div><DataTable tools cols={cols} rows={rows} caption="Quotation margin" onRowClick={r => ctx.openDrawer({ kind: 'quote', id: r._id })} empty={t('No quotations in this period.')} /></section>
    </>
  )
}

/* ---------- G: projects and service ---------- */
function ProjectsView({ ctx }: { ctx: Ctx }) {
  const { idx, branch } = ctx
  if (!(idx.data.projects ?? []).some(p => branch === 'all' || p.branchId === branch)) return <DataNeeded title="Project profitability" needs="No projects are recorded for this selection. Projects with timesheets, material issues and project invoices are needed." />
  return <ProjectsViewBody ctx={ctx} />
}
function ProjectsViewBody({ ctx }: { ctx: Ctx }) {
  const { idx, branch } = ctx
  const list = (idx.data.projects ?? []).filter(p => branch === 'all' || p.branchId === branch)
  const rows: Row[] = list.map(p => { const x = projectSummary(idx, p.id); return { _id: p.id, no: p.no, name: p.name, customer: idx.customers.get(p.customerId)?.name ?? '', status: p.status, billed: x.billed, toBill: x.toBill, labour: x.labour, materials: x.materials, cost: x.cost, margin: x.margin, marginPct: x.marginPct, budget: p.budgetCost, used: x.budgetUsed, hours: x.hours, billable: x.billableHours } })
  const cols: Col[] = [{ key: 'no', label: 'Project' }, { key: 'name', label: 'Name' }, { key: 'customer', label: 'Customer', noProfile: true }, { key: 'status', label: 'Status' },
    { key: 'billed', label: 'Billed', type: 'aed', total: true }, { key: 'toBill', label: 'Not billed yet', type: 'aed', total: true }, { key: 'labour', label: 'Labour (estimated)', type: 'aed', total: true }, { key: 'materials', label: 'Materials', type: 'aed', total: true },
    { key: 'margin', label: 'Gross contribution', type: 'aed', total: true, render: r => <span className={cx(r.margin < 0 && 'neg-val')}>{money(r.margin)}</span> }, { key: 'marginPct', label: 'Margin', type: 'pct', value: r => r.marginPct ?? -999, render: r => pct(r.marginPct) },
    { key: 'budget', label: 'Cost budget', type: 'aed', total: true }, { key: 'used', label: 'Budget used', type: 'pct', value: r => r.used ?? -999, render: r => r.used == null ? t('No budget') : pct(r.used) },
    { key: 'hours', label: 'Hours', type: 'num', total: true }, { key: 'billable', label: 'Billable hours', type: 'num', total: true }]
  useExport(ctx, 'Project profitability', cols, rows, ['Labour estimated at monthly salary ÷ 208 hours'])
  const tb = rows.reduce((a, r) => a + r.billed, 0), tc = rows.reduce((a, r) => a + r.cost, 0), th = rows.reduce((a, r) => a + r.hours, 0), tbh = rows.reduce((a, r) => a + r.billable, 0)
  return (
    <>
      <div className="mis-metrics">
        <Metric label="Billed" value={round2(tb)} tone="blue" basis="asof" /><Metric label="Direct cost" value={round2(tc)} fav="none" tone="violet" basis="asof" />
        <Metric label="Gross contribution" value={round2(tb - tc)} tone="teal" basis="asof" /><Metric label="Billable share of hours" kind="pct" value={th ? tbh / th : null} tone="navy" basis="asof" missing="No hours logged." />
      </div>
      <div className="mis-grid"><ChartPanel wide title="Billed against direct cost by project" testid="mis-chart-projects" legend={[{ color: MEASURE.net, label: 'Billed' }, { color: MEASURE.cost, label: 'Direct cost' }, { color: MEASURE.prior, label: 'Cost budget' }]}
        table={{ head: ['Project', 'Billed', 'Direct cost', 'Cost budget'], rows: rows.map(r => [String(r.name), money(r.billed), money(r.cost), money(r.budget)]), numeric: [false, true, true, true] }}>
        <GroupedBars data={rows.map(r => ({ name: String(r.name), billed: r.billed, cost: r.cost, budget: r.budget }))} series={[{ key: 'billed', label: 'Billed', color: MEASURE.net }, { key: 'cost', label: 'Direct cost', color: MEASURE.cost }, { key: 'budget', label: 'Cost budget', color: MEASURE.prior }]} />
      </ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Projects')}</h2><p className="mis-question">{t('Project figures are to date (all time), not limited to the period.')}</p></div><DataTable cols={cols} rows={rows} caption="Project profitability" onRowClick={r => ctx.openDrawer({ kind: 'project', id: r._id })} /></section>
    </>
  )
}
function ServiceView({ ctx }: { ctx: Ctx }) {
  const ls = ctx.lines.filter(l => l.channel === 'Service call')
  return ls.length ? <LineView ctx={ctx} rows={ls} title="Service call billing" /> : <Notice stay>{t('No service-call invoices in this period.')}</Notice>
}

/* ---------- H: inventory and procurement economics ---------- */
function GmroiView({ ctx }: { ctx: Ctx }) {
  const { idx, s, lines, branch } = ctx
  const [by, setBy] = useState<'category' | 'item'>('category')
  const res = useMemo(() => {
    // average stock at cost: month-end snapshots in the period plus the opening day, valued at the cost used on that date
    const points = [s.p.from, ...monthsBetween(s.p.from, s.p.to).map(m => { const [y, mm] = m.split('-').map(Number); const e = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); return e > s.p.to ? s.p.to : e })]
    const whs = idx.data.warehouses.filter(w => branch === 'all' || w.branchId === branch)
    const sums = new Map<string, number>()
    for (const d of points) { const st = stockAsOf(idx, d); for (const it of idx.data.items) { let q = 0; for (const w of whs) q += st.get(key(it.sku, w.id)) ?? 0; if (q > 0) { const k = by === 'item' ? it.sku : it.category || NO.category; sums.set(k, (sums.get(k) ?? 0) + q * avgCostAsOf(idx, it.sku, d)) } } }
    const avg = new Map([...sums].map(([k, v]) => [k, v / points.length]))
    const gp = groupBy(lines.filter(l => l.sku), by === 'item' ? l => l.sku : l => l.category, by === 'item' ? l => l.item : l => l.category)
    const keys = new Set([...avg.keys(), ...gp.map(a => a.key)])
    const days = Math.max(1, (Date.parse(s.p.to) - Date.parse(s.p.from)) / 86400000 + 1)
    return [...keys].map(k => { const a = gp.find(x => x.key === k); const inv = round2(avg.get(k) ?? 0); return { _id: k, key: k, label: a?.label ?? (by === 'item' ? idx.items.get(k)?.name ?? k : k), gp: a?.gp ?? 0, net: a?.net ?? 0, avgInv: inv, gmroi: inv > 0.005 ? (a?.gp ?? 0) / inv : null, annual: inv > 0.005 ? ((a?.gp ?? 0) / inv) * (365 / days) : null } }).sort((x, y) => (y.gmroi ?? -1e9) - (x.gmroi ?? -1e9))
  }, [idx, s.p.from, s.p.to, lines, by, branch])
  const cols: Col[] = [{ key: 'label', label: by === 'item' ? 'Item' : 'Category' }, { key: 'net', label: 'Net sales', type: 'aed', total: true }, { key: 'gp', label: 'Gross profit', type: 'aed', total: true }, { key: 'avgInv', label: 'Average stock at cost', type: 'aed', total: true },
    { key: 'gmroi', label: 'GMROI (period)', type: 'num', value: r => r.gmroi ?? -999, render: r => r.gmroi == null ? t('n/a, no stock held') : r.gmroi.toFixed(2), totalFn: rows => { const g = rows.reduce((a, r) => a + r.gp, 0), i = rows.reduce((a, r) => a + r.avgInv, 0); return i ? g / i : 0 } },
    { key: 'annual', label: 'GMROI (annualised)', type: 'num', value: r => r.annual ?? -999, render: r => r.annual == null ? t('n/a') : r.annual.toFixed(2) }]
  useExport(ctx, 'GMROI', cols, res as unknown as Row[], ['GMROI = gross profit ÷ average stock at cost (opening day and each month end)'])
  const tg = res.reduce((a, r) => a + r.gp, 0), ti = res.reduce((a, r) => a + r.avgInv, 0)
  return (
    <>
      <Notice>{t('GMROI = gross profit ÷ average stock at cost. Average stock is the mean of the stock value on the first day and at each month end in the period, at the cost the books used on each date. Above 1 means each dirham of stock returned more than a dirham of gross profit.')}</Notice>
      <div className="mis-filters"><div className="mis-seg" role="group" aria-label={t('By')}>{(['category', 'item'] as const).map(b => <button key={b} type="button" aria-pressed={by === b} onClick={() => setBy(b)}>{t(b === 'item' ? 'Items' : 'Categories')}</button>)}</div></div>
      <div className="mis-metrics"><Metric label="Gross profit" value={round2(tg)} tone="teal" /><Metric label="Average stock at cost" value={round2(ti)} fav="none" tone="violet" /><Metric label="GMROI" kind="num" value={ti > 0.005 ? Number((tg / ti).toFixed(2)) : null} tone="navy" missing="No stock held in the period." /></div>
      <div className="mis-grid"><ChartPanel title="GMROI" testid="mis-chart-gmroi" table={{ head: ['Name', 'GMROI', 'Gross profit', 'Average stock'], rows: res.slice(0, 15).map(r => [r.label, r.gmroi == null ? t('n/a') : r.gmroi.toFixed(2), money(r.gp), money(r.avgInv)]), numeric: [false, true, true, true] }}>
        <SortedBars data={res.filter(r => r.gmroi != null).slice(0, 12).map(r => ({ name: r.label, value: Number(r.gmroi!.toFixed(2)) }))} measure="num" label="GMROI" /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('GMROI')}</h2></div><DataTable tools cols={cols} rows={res as unknown as Row[]} caption="GMROI" /></section>
    </>
  )
}
function WriteOffView({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const rows: Row[] = idx.sorted.filter(m => m.kind === 'ADJUST_OUT' && m.date >= s.p.from && m.date <= s.p.to && (branch === 'all' || idx.whs.get(m.wh)?.branchId === branch)).map(m => {
    const it = idx.items.get(m.sku); const unit = (m as { unitCost?: number }).unitCost || idx.movCost.get(m.id) || 0
    const e = (idx.data.stockEntries ?? []).find(x => x.id === m.docId)
    return { _id: m.id, date: m.date, doc: m.docNo, purpose: (e as { purpose?: string } | undefined)?.purpose ?? 'Adjustment', sku: m.sku, item: it?.name ?? m.sku, category: it?.category ?? '', warehouse: idx.whs.get(m.wh)?.name ?? '', qty: -m.qty, value: round2(-m.qty * unit) }
  })
  const cols: Col[] = [{ key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Document' }, { key: 'purpose', label: 'Reason' }, { key: 'sku', label: 'SKU', noProfile: true }, { key: 'item', label: 'Item' }, { key: 'warehouse', label: 'Warehouse' }, { key: 'qty', label: 'Qty', type: 'qty', total: true }, { key: 'value', label: 'Value at cost', type: 'aed', total: true }]
  useExport(ctx, 'Write-offs and adjustments', cols, rows)
  const by = groupBy(rows.map(r => ({ net: r.value, gp: 0, cost: 0, kind: 'sale', status: 'posted', id: r._id, doc: r.doc, invoiceId: r._id, qty: r.qty, list: 0, discount: 0 } as unknown as ProfitLine)), l => String((rows.find(r => r._id === l.id) as Row).purpose))
  const sales = total(ctx.lines)
  const tot = round2(rows.reduce((a, r) => a + r.value, 0))
  return (
    <>
      <div className="mis-metrics"><Metric label="Stock written off or issued out" value={tot} fav="down" tone="amber" /><Metric label="As share of gross profit" kind="pct" value={shareOf(tot, sales.gp)} fav="down" tone="navy" missing="No gross profit in the period." /><Metric label="Movements" kind="num" value={rows.length} fav="none" tone="navy" /></div>
      <div className="mis-grid"><ChartPanel title="By reason" testid="mis-chart-writeoff" table={{ head: ['Reason', 'Value at cost'], rows: by.map(a => [a.key, money(a.net)]), numeric: [false, true] }}>
        <SortedBars data={by.map(a => ({ name: a.key, value: a.net }))} color={MEASURE.prior} label="Value at cost" /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Stock taken out other than by sale')}</h2><p className="mis-question">{t('Includes damage, material issues (to projects or production) and count shortfalls. Issues to projects are a cost of the project, not a loss.')}</p></div><DataTable tools cols={cols} rows={rows} caption="Write-offs and adjustments" empty={t('No stock was written off or issued out in this period.')} /></section>
    </>
  )
}
function PpvView({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const pl = idx.data.pos.filter(p => !(p as { cancelled?: boolean }).cancelled && (branch === 'all' || idx.whs.get(p.wh)?.branchId === branch))
  const hist = new Map<string, { q: number; v: number }>(), cur = new Map<string, { q: number; v: number; months: Map<string, { q: number; v: number }> }>()
  for (const p of pl) for (const l of p.lines) {
    if (p.date < s.p.from) { const e = hist.get(l.sku) ?? { q: 0, v: 0 }; e.q += l.qty; e.v += l.qty * l.cost; hist.set(l.sku, e) }
    else if (p.date <= s.p.to) { const e = cur.get(l.sku) ?? { q: 0, v: 0, months: new Map() }; e.q += l.qty; e.v += l.qty * l.cost; const m = e.months.get(p.date.slice(0, 7)) ?? { q: 0, v: 0 }; m.q += l.qty; m.v += l.qty * l.cost; e.months.set(p.date.slice(0, 7), m); cur.set(l.sku, e) }
  }
  const rows: Row[] = [...cur].map(([sku, e]) => { const h = hist.get(sku); const avg = e.q ? e.v / e.q : 0, base = h && h.q ? h.v / h.q : null
    return { _id: sku, sku, item: idx.items.get(sku)?.name ?? sku, qty: e.q, spend: round2(e.v), avg: round2(avg), base: base == null ? null : round2(base), change: base ? (avg - base) / base : null, ppv: base == null ? null : round2((avg - base) * e.q) } }).sort((a, b) => Math.abs(b.ppv ?? 0) - Math.abs(a.ppv ?? 0))
  const cols: Col[] = [{ key: 'sku', label: 'SKU', noProfile: true }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty ordered', type: 'qty', total: true }, { key: 'spend', label: 'Order value', type: 'aed', total: true }, { key: 'avg', label: 'Average price now', type: 'aed' },
    { key: 'base', label: 'Average price before', type: 'aed', value: r => r.base ?? -1, render: r => r.base == null ? t('First purchase') : money(r.base) }, { key: 'change', label: 'Change', type: 'pct', value: r => r.change ?? -999, render: r => pct(r.change) },
    { key: 'ppv', label: 'Price variance', type: 'aed', total: true, value: r => r.ppv ?? 0, render: r => r.ppv == null ? t('n/a') : <>{money(r.ppv)} {Math.abs(r.ppv) > 0.005 && <span className={cx('flag', r.ppv > 0 ? 'bad' : '')}>{t(r.ppv > 0 ? 'paid more' : 'paid less')}</span>}</> }]
  useExport(ctx, 'Purchase price variance', cols, rows, ['Variance = (average PO price in the period − average PO price before it) × quantity'])
  const top = rows.filter(r => r.ppv != null).slice(0, 4)
  const months = monthsWithRecords(top.flatMap(r => [...cur.get(r.sku)!.months.keys()]), s.p.from, s.p.to)
  const data = months.map(m => { const o: Record<string, string | number | null> = { name: m }; for (const r of top) { const e = cur.get(r.sku)!.months.get(m); o[r.sku] = e && e.q ? round2(e.v / e.q) : null } return o })
  return (
    <>
      <Notice>{t('From purchase order prices, excluding VAT and landed costs. Price variance = (average price in the period − average price before it) × quantity ordered in the period; a positive variance means the company paid more, which lowers margin. This is procurement economics, not supplier profit.')}</Notice>
      {top.length > 0 && <div className="mis-grid"><ChartPanel wide title="Purchase price by month" question="Are buying prices rising on the items with the largest variance?" testid="mis-chart-ppv" legend={top.map((r, i) => ({ color: ['#087F83', '#7054D6', '#3275CC', '#B57616'][i], label: String(r.item) }))}
        table={{ head: ['Month', ...top.map(r => String(r.sku))], rows: data.map(d => [String(d.name), ...top.map(r => d[r.sku] == null ? t('no order') : money(Number(d[r.sku])))]), numeric: [false, ...top.map(() => true)] }}>
        <TrendChart data={data} series={top.map((r, i) => ({ key: r.sku, label: String(r.item), color: ['#087F83', '#7054D6', '#3275CC', '#B57616'][i] }))} /></ChartPanel></div>}
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Items ordered in the period')}</h2></div><DataTable tools cols={cols} rows={rows} caption="Purchase price variance" empty={t('No purchase orders in this period.')} /></section>
    </>
  )
}
function LandedView({ ctx }: { ctx: Ctx }) {
  if (!(ctx.idx.data.landedCosts ?? []).length) return <DataNeeded title="Landed cost impact" needs="No landed cost vouchers are recorded. Landed costs (freight, duty, clearing) added to goods receipts are needed to show their effect on unit cost and margin." />
  return <LandedViewBody ctx={ctx} />
}
function LandedViewBody({ ctx }: { ctx: Ctx }) {
  const { idx, s, branch } = ctx
  const lcs = (idx.data.landedCosts ?? []).filter(l => { const d = (l as { date?: string }).date ?? ''; return !d || (d >= s.p.from && d <= s.p.to) })
  const rows: Row[] = []
  for (const lc of lcs) for (const a of lc.alloc) {
    // on the server the voucher names the receipt and the item, not the demo's movement (26 Dec: the view was always empty there)
    const own = idx.data.movements.find(x => x.id === a.movementId), m = own ?? idx.data.movements.find(x => x.docNo === lc.receiptNo && x.sku === a.sku); if (!m || (branch !== 'all' && idx.whs.get(m.wh)?.branchId !== branch)) continue
    const unit = own ? (m as { unitCost?: number }).unitCost || idx.movCost.get(m.id) || 0 : (a.unitCost ?? 0) + a.perUnit, qty = own ? m.qty : a.qty
    rows.push({ _id: `${(lc as { id: string }).id}-${a.movementId}`, voucher: (lc as { no?: string }).no ?? '', date: (lc as { date?: string }).date ?? m.date, receipt: m.docNo, sku: m.sku, item: idx.items.get(m.sku)?.name ?? m.sku, qty, perUnit: a.perUnit, added: own || a.amount === undefined ? round2(a.perUnit * qty) : a.amount, share: unit > 0 ? a.perUnit / unit : null })
  }
  const cols: Col[] = [{ key: 'voucher', label: 'Voucher' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'receipt', label: tGoods('Receipt') }, { key: 'sku', label: 'SKU', noProfile: true }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty received', type: 'qty', total: true },
    { key: 'perUnit', label: 'Added per unit', type: 'aed' }, { key: 'added', label: 'Added in total', type: 'aed', total: true }, { key: 'share', label: 'Share of landed unit cost', type: 'pct', value: r => r.share ?? -999, render: r => pct(r.share) }]
  useExport(ctx, 'Landed cost impact', cols, rows)
  return (
    <>
      <Notice>{t('Landed costs are already inside the moving average cost the books use, so every gross profit figure here includes them. This view shows how much they added to each receipt.')}</Notice>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Landed costs by receipt line')}</h2></div><DataTable tools cols={cols} rows={rows} caption="Landed cost impact" empty={t('No landed costs in this period.')} /></section>
    </>
  )
}

/* ---------- I: management analysis ---------- */
function ErosionView({ ctx }: { ctx: Ctx }) {
  if (!ctx.cmp) return <Notice stay>{t('Choose a comparison period above to see margin erosion.')}</Notice>
  return <ErosionViewBody ctx={ctx} />
}
function ErosionViewBody({ ctx }: { ctx: Ctx }) {
  const { lines, prevLines } = ctx
  const cmp = ctx.cmp!
  const [by, setBy] = useState<'sku' | 'customerId'>('sku')
  const k = by === 'sku' ? (l: ProfitLine) => l.sku : (l: ProfitLine) => l.customerId, n = by === 'sku' ? (l: ProfitLine) => l.item : (l: ProfitLine) => l.customer
  const cur = new Map(groupBy(lines, k, n).map(a => [a.key, a])), prev = new Map(groupBy(prevLines, k, n).map(a => [a.key, a]))
  const rows: Row[] = [...cur.values()].filter(a => prev.has(a.key)).map(a => { const p = prev.get(a.key)!; const d = pointsChange(marginOf(a), marginOf(p)); return { _id: a.key, key: a.key, label: a.label, net: a.net, prevMargin: marginOf(p), margin: marginOf(a), chg: d, gpImpact: d == null ? null : round2((d / 100) * a.costedNet) } })
    .filter(r => r.chg != null && r.chg < -0.05).sort((a, b) => (a.gpImpact ?? 0) - (b.gpImpact ?? 0))
  const cols: Col[] = [{ key: 'label', label: by === 'sku' ? 'Item' : 'Customer', noProfile: true }, { key: 'net', label: 'Net sales', type: 'aed', total: true }, { key: 'prevMargin', label: 'Margin before', type: 'pct', value: r => r.prevMargin ?? -999, render: r => pct(r.prevMargin) },
    { key: 'margin', label: 'Margin now', type: 'pct', value: r => r.margin ?? -999, render: r => pct(r.margin) }, { key: 'chg', label: 'Change', type: 'num', value: r => r.chg ?? 0, render: r => pp(r.chg) }, { key: 'gpImpact', label: 'Gross profit lost at this volume', type: 'aed', total: true, value: r => r.gpImpact ?? 0, render: r => money(r.gpImpact) }]
  useExport(ctx, 'Margin erosion', cols, rows, [`Compared with ${fmtRange(cmp.from, cmp.to)}`])
  return (
    <>
      <div className="mis-filters"><div className="mis-seg" role="group" aria-label={t('By')}>{(['sku', 'customerId'] as const).map(b => <button key={b} type="button" aria-pressed={by === b} onClick={() => setBy(b)}>{t(b === 'sku' ? 'Items' : 'Customers')}</button>)}</div>
        <p className="mis-question">{t('Only names sold in both periods are compared. "Gross profit lost" = change in margin × this period\'s costed net sales.')}</p></div>
      <div className="mis-grid"><ChartPanel title="Largest margin falls" testid="mis-chart-erosion" table={{ head: ['Name', 'Change', 'Gross profit lost'], rows: rows.slice(0, 12).map(r => [String(r.label), pp(r.chg), money(r.gpImpact)]), numeric: [false, true, true] }}>
        <SortedBars data={rows.slice(0, 12).map(r => ({ name: String(r.label), id: r.key, value: r.gpImpact ?? 0 }))} label="Gross profit lost" onPick={d => ctx.drill(by, d.id!, d.name)} /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><div className="mis-table-head"><h2>{t('Margin fell by more than 0.05 pp')}</h2></div><DataTable tools cols={cols} rows={rows} caption="Margin erosion" onRowClick={r => ctx.drill(by, String(r.key), String(r.label))} empty={t('No margin fell against the comparison period.')} /></section>
    </>
  )
}
function BridgeView({ ctx }: { ctx: Ctx }) {
  if (!ctx.cmp) return <Notice stay>{t('Choose a comparison period above to build the profit bridge.')}</Notice>
  return <BridgeViewBody ctx={ctx} />
}
function BridgeViewBody({ ctx }: { ctx: Ctx }) {
  const { lines, prevLines } = ctx
  const cmp = ctx.cmp!
  const b = profitBridge(prevLines, lines)
  const steps = [{ name: t('Gross profit before'), value: b.start, total: true }, ...b.steps.filter(x => Math.abs(x.value) >= 0.01).map(x => ({ name: t(x.label), value: x.value })), { name: t('Gross profit now'), value: b.end, total: true }]
  const rows: Row[] = [{ _id: 's', step: 'Gross profit, comparison period', value: b.start, note: fmtRange(cmp.from, cmp.to) }, ...b.steps.map(x => ({ _id: x.label, step: x.label, value: x.value, note: x.note })), { _id: 'e', step: 'Gross profit, this period', value: b.end, note: '' }]
  const cols: Col[] = [{ key: 'step', label: 'Step', render: r => t(String(r.step)) }, { key: 'value', label: 'Amount', type: 'aed' }, { key: 'note', label: 'What it means', render: r => t(String(r.note)) }]
  useExport(ctx, 'Profit bridge', cols, rows, ['Method: items matched by SKU in both periods; volume at the earlier average margin per unit; mix, price and cost on matched items; unmatched items, returns and services shown separately'])
  return (
    <>
      <Notice>{t('Method: items are matched by SKU (same stock unit) in both periods.')} {b.matched} {t('items matched. Volume uses the comparison period\'s average gross profit per unit; mix is the rest of the quantity effect; price and cost are per-unit changes times this period\'s quantity. Items sold in only one period, returns and service lines are separate bars, so the bridge adds up exactly. Lines not costed yet are left out of both periods.')}</Notice>
      <div className="mis-grid"><ChartPanel wide title="Gross profit bridge" question="What moved gross profit between the two periods?" testid="mis-chart-bridge" legend={[{ color: MEASURE.net, label: 'Totals' }, { color: MEASURE.gp, label: 'Adds' }, { color: MEASURE.cost, label: 'Takes away' }]}
        table={{ head: ['Step', 'Amount'], rows: steps.map(x => [x.name, money(x.value)]), numeric: [false, true] }}><Waterfall steps={steps} height={320} /></ChartPanel></div>
      <section className="mis-table" data-testid="mis-table"><DataTable cols={cols} rows={rows} caption="Profit bridge" /></section>
    </>
  )
}
function HeatmapView({ ctx }: { ctx: Ctx }) {
  const { lines, s, set } = ctx
  const byBranch = s.heatBy === 'branch'
  const months = monthsWithRecords(lines.map(l => l.month), s.p.from, s.p.to)
  const dim = byBranch ? (l: ProfitLine) => l.branch : (l: ProfitLine) => l.category
  const names = groupBy(lines, dim).map(a => a.key).slice(0, 14)
  const cell = new Map(groupBy(lines, l => `${dim(l)}|${l.month}`).map(a => [a.key, a]))
  // sales whose goods have no cost yet have no gross profit to show: said so, not shown as zero
  const waits = (a?: Agg) => !!a && a.uncostedLines === a.lines
  const max = Math.max(1, ...[...cell.values()].map(a => Math.abs(a.gp)))
  const figure = (v: number) => `${v < -0.004 ? '−' : ''}${fmtNum(Math.abs(v))}`
  const rows: Row[] = names.map(n => ({ _id: n, name: sysLabel(n), ...Object.fromEntries(months.map(m => { const a = cell.get(`${n}|${m}`); return [m, !a || waits(a) ? null : a.gp] })) }))
  const cols: Col[] = [{ key: 'name', label: byBranch ? 'Branch' : 'Category' }, ...months.map(m => ({ key: m, label: monthYear(m), type: 'aed' as const, total: true }))]
  useExport(ctx, 'Gross profit heatmap', cols, rows)
  // every month in sight: a period of more than a year is a table for each year, the newest first; where the months do not fit
  // side by side (a phone, long amounts) each name has its months in a small grid under it (mis-heat-stack)
  const years = [...new Set(months.map(m => m.slice(0, 4)))].reverse()
  const blocks = months.length <= 12 ? [{ id: '', months }] : years.map(y => ({ id: y, months: months.filter(m => m.startsWith(y)) }))
  const sold = blocks.map(b => {
    const ls = blocks.length > 1 ? lines.filter(l => b.months.includes(l.month)) : lines
    const byName = new Map(groupBy(ls, dim).map(a => [a.key, a])), rowsOf = names.filter(n => byName.has(n))
    const byMonth = new Map(groupBy(ls, l => l.month).map(a => [a.key, a]))
    return { ...b, names: rowsOf, byName, byMonth, all: total(ls), top: Math.max(1, ...rowsOf.map(n => Math.abs(byName.get(n)!.gp))) }
  }).filter(b => b.names.length)
  const box = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    let was = 0
    const fit = () => {
      if (el.clientWidth === was) return
      was = el.clientWidth; el.classList.remove('mis-heat-stack')
      el.classList.toggle('mis-heat-stack', [...el.querySelectorAll('.mis-heat-year')].some(x => x.scrollWidth > x.clientWidth + 1))
    }
    fit()
    const size = new ResizeObserver(fit); size.observe(el)
    return () => size.disconnect()
  })
  const unset = !byBranch && names.includes(NO.category)
  // the figure, with its margin under it; the margin is left out of the files, where a cell is one number
  const says = (a: Agg | undefined, at: string) => !a ? `${at}: ${t('no sales')}` : waits(a) ? `${at}: ${t('Not costed yet')}` : `${at}: ${money(a.gp)} · ${pct(marginOf(a))}`
  const inside = (a?: Agg) => !a ? '' : waits(a) ? t('Not costed yet') : <><b><span dir="ltr">{figure(a.gp)}</span></b>{marginOf(a) != null && <small aria-hidden="true"><span dir="ltr">{pct(marginOf(a)).replace('-', '−')}</span></small>}</>
  const loss = (a?: Agg) => !!a && !waits(a) && a.gp < -0.004
  return (
    <>
      <section className="mis-panel mis-heat-panel" ref={box} data-testid="mis-heatmap">
        <div className="mis-panel-head mis-heat-head"><div><h2>{t('Gross profit by month')}</h2><p className="mis-question">{tf('Amounts in {currency}.', { currency: currencyCode() })} {t('The percentage is the gross margin. Blank = no sales.')}</p></div>
          <div className="mis-seg" role="group" aria-label={t('Rows')}>{(['branch', 'category'] as const).map(b => <button key={b} type="button" aria-pressed={s.heatBy === b} onClick={() => set({ heatBy: b })} data-testid={`mis-heat-${b}`}>{t(b === 'branch' ? 'Branches' : 'Categories')}</button>)}</div></div>
        {!names.length ? <p className="mis-question mis-say" data-testid="mis-heat-none">{t('No sales in this period.')}</p>
          : sold.map(b => <div key={b.id} className="mis-heat-year"><table className="mis-heat" data-testid="mis-heat-table">{b.id && <caption>{b.id}</caption>}
            <thead><tr><th scope="col">{t(byBranch ? 'Branch' : 'Category')}</th>{b.months.map(m => <th key={m} scope="col" className="m">{monthYear(m)}</th>)}<th scope="col">{t('Total')}</th></tr></thead>
            <tbody>{b.names.map(n => { const all = b.byName.get(n)!; return <tr key={n}><th scope="row">{sysLabel(n)}</th>
              {b.months.map(m => { const a = cell.get(`${n}|${m}`); return <td key={m} data-month={monthYear(m)} className={cx('m', a && !waits(a) && 'has', loss(a) && 'neg', a && waits(a) && 'wait')} style={a && !waits(a) && !loss(a) ? { background: `color-mix(in srgb, #087F83 ${Math.round(10 + 45 * a.gp / max)}%, var(--mis-panel))` } : undefined} title={says(a, `${sysLabel(n)}, ${monthYear(m)}`)}>{inside(a)}</td> })}
              <td data-month={t('Total')} className={cx('sum', loss(all) && 'neg', waits(all) && 'wait')} title={says(all, sysLabel(n))}>{inside(all)}<i aria-hidden="true"><i style={{ width: `${waits(all) ? 0 : Math.max(2, Math.abs(all.gp) / b.top * 100)}%` }} /></i></td></tr> })}</tbody>
            {b.names.length > 1 && <tfoot><tr><th scope="row">{t('Total')}</th>{b.months.map(m => <td key={m} data-month={monthYear(m)} className={cx('m', loss(b.byMonth.get(m)) && 'neg')}>{inside(b.byMonth.get(m))}</td>)}<td data-month={t('Total')} className={cx('sum', loss(b.all) && 'neg')}>{inside(b.all)}</td></tr></tfoot>}</table></div>)}
        {!!names.length && <div className="mis-heat-key" aria-hidden="true"><span>{t('Less')}</span><i className="scale" /><span>{t('More gross profit')}</span><i className="loss" /><span>{t('Loss')}</span></div>}
        {unset && <p className="mis-question mis-heat-note" data-testid="mis-heat-unset">{t('No category = items without a category. Give each item its category in Items to split them.')} <button type="button" className="mis-link" onClick={() => ctx.drill('category', NO.category, t(NO.category), 'item')} data-testid="mis-heat-unset-items">{t('Show these items')}</button></p>}
      </section>
    </>
  )
}
function WhatIfView({ ctx }: { ctx: Ctx }) {
  const { lines, s, set } = ctx
  const base = total(lines)
  const r = whatIf(base, s.scenario)
  const sc = s.scenario
  const field = (k: keyof Scenario, label: string) => <label className="mis-f"><span>{t(label)}</span><input type="number" step={0.5} value={sc[k]} onChange={e => set({ scenario: { ...sc, [k]: Number(e.target.value) || 0 } })} data-testid={`mis-wi-${k}`} /></label>
  return (
    <>
      <Notice tone="warn" testid="mis-whatif-note" short="Scenario only">{t('Scenario only. These figures are not booked results, are not saved anywhere and change no price, cost or document.')}</Notice>
      <section className="mis-filters"><div className="mis-filter-row">{field('pricePct', 'Selling price change %')}{field('costPct', 'Unit cost change %')}{field('discountPct', 'Extra discount %')}{field('volumePct', 'Volume change %')}
        <button className="mis-reset" onClick={() => set({ scenario: { pricePct: 0, costPct: 0, discountPct: 0, volumePct: 0 } })}>{t('Reset scenario')}</button></div>
        <p className="mis-question">{t('Applied to the costed lines of the filtered period')} ({money(base.costedNet)} {t('net sales')}). {t('Net sales × (1 + price %) × (1 − extra discount %) × (1 + volume %); cost × (1 + cost %) × (1 + volume %).')}</p></section>
      <div className="mis-metrics">
        <Metric label="Actual gross profit" value={base.gp} fav="none" tone="teal" note={t('Booked')} />
        <Metric label="Scenario gross profit" value={r.gp} prev={base.gp} tone="violet" note={t('Scenario, not booked')} testid="m-wi-gp" />
        <Metric label="Actual gross margin" kind="pct" value={marginOf(base)} fav="none" tone="teal" />
        <Metric label="Scenario gross margin" kind="pct" value={r.margin} prev={marginOf(base)} tone="violet" />
      </div>
      <div className="mis-grid"><ChartPanel title="Actual against scenario" testid="mis-chart-whatif" legend={[{ color: MEASURE.net, label: 'Actual (booked)' }, { color: MEASURE.cost, label: 'Scenario' }]}
        table={{ head: ['Measure', 'Actual', 'Scenario'], rows: [['Net sales', money(base.costedNet), money(r.net)], ['Cost', money(base.cost), money(r.cost)], ['Gross profit', money(base.gp), money(r.gp)]], numeric: [false, true, true] }}>
        <GroupedBars data={[{ name: t('Net sales'), actual: base.costedNet, scenario: r.net }, { name: t('Cost'), actual: base.cost, scenario: r.cost }, { name: t('Gross profit'), actual: base.gp, scenario: r.gp }]} series={[{ key: 'actual', label: 'Actual (booked)', color: MEASURE.net }, { key: 'scenario', label: 'Scenario', color: MEASURE.cost }]} />
      </ChartPanel></div>
    </>
  )
}

// keep these helpers referenced for tree-shaking clarity
void deliveriesOf
export default ProfitabilityPage
