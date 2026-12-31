import { PrintBrand } from '../components/PrintBrand'
import { costRestricted, RESTRICTED_NOTE } from '../lib/costAccess'
import { DateSlicer } from '../components/DateSlicer'
import { AgeBucketPicker } from '../components/AgeBucketPicker'
import { STD_BOUNDS, boundsKey, isStd, keepBounds, lastBounds, presetLabel } from '../lib/ageBuckets'
import { DensityToggle } from '../components/TableBits'
import { FieldLabel } from '../components/FieldHelp'
import { useGoReport } from './dashBits'
import { ss } from '../lib/tenants'
import { CAMPAIGN_KEY } from '../lib/crm'
import { crmCities, crmPeople, NOBODY } from '../lib/crmReports'
import { ItemOptions } from '../components/LazyOptions'
import { useOnReportBar } from '../lib/exportActions'
import { usePageExport } from '../lib/exportActions'
import { useSteadyChart } from '../lib/chartData'
import { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Columns3, Printer, Save, X, Info, Layers, SlidersHorizontal, BarChart3, ChevronLeft, ChevronRight } from 'lucide-react'
import { reducedMotion } from '../lib/motion'
import { useMedia } from '../Shell'
import { useApp, defaultFilters, type ReportState } from '../lib/store'
import type { Filters, SavedView } from '../lib/types'
import { reportById, rangePresets, brandOf, NO_BRAND, rw, type ReportDef } from './defs'
import { DataTable, sortRows, toCsv, type Col, type Row } from '../components/DataTable'
import { toShareTable } from '../components/shareTable'
import { fileStem, readReport, reportHtml, reportXlsx, type ShareReport } from '../lib/share'
import { downloadBytes } from '../lib/xlsx'
import { usePicturesShown, withPictureCol } from '../components/ItemPicture'
import { Btn, Modal, PageHeader, ScopeBadge } from '../components/ui'
import { FullViewButton } from '../components/FullView'
import { downloadText, fmtAED, fmtAEDShort, fmtDate, fmtRange, fmtQty, today, uid, cx, addDays } from '../lib/util'
import { productWording } from '../lib/server'
import { useLinkedRfqs, useRfqOk } from '../lib/rfqAsk'
import { useStockStatusData } from '../components/StockStatusData'
import { RxKpiCard, type RxKpi } from './rx/ReportViz'
import { oneHeadline } from '../lib/headline'
import { TONE_COLOR, toneOf } from './rx/palette'
import { RxPie } from './rx/RxPie'
import { FirstHint } from '../components/FirstHint'
import { splitOutlier } from './outlier'
import { pieSlices } from './rx/pieSlices'
import { cellValue } from '../components/DataTable'
import { t as tr, tf, isRtl, t as tAria, tCount, tAttr } from '../lib/i18n'
import { categoryOptions, stockGroupOptions } from '../lib/itemChecks'
import { chartZoom, lineH, mostLines, WrapTick } from './charts/WrapTick'
import { AGE_BAR, AgeBarLabel } from './charts/AgeBar'
import { WrapSelect } from '../components/MasterSelect'

const NO_BARS: { name: string; value: number }[] = []

/** The filters a report opens with: the last 30 days, or the longer time it asks for. */
const startOf = (id: string) => { const d = defaultFilters(), n = reportById(id)?.defaultDays; return n ? { ...d, from: addDays(d.to, 1 - n) } : d }

export function useReportFilters(id: string): [Filters, ReportState] {
  const { reportState, prefs } = useApp()
  const saved = reportState[id]
  const rs = useMemo<ReportState>(() => saved ?? { filters: startOf(id), columns: null, sort: null, groupBy: reportById(id)?.defaultGroupBy ?? '', viewId: null }, [saved, id])
  // round 6: the same filters stay the same object between renders, so the report (and its chart) is built again only when
  // a filter changes; a new object on every render rebuilt the chart data each time and started its bars over (UAT 14 Dec)
  const f = useMemo(() => ({ ...rs.filters, branch: prefs.branch, warehouse: prefs.warehouse }), [rs.filters, prefs.branch, prefs.warehouse])
  return [f, rs]
}

export function filterChips(def: ReportDef, f: Filters, names: { branch: string; warehouse: string; sku: string; customer: string }) {
  const chips: { k: string; label: string }[] = []
  const d = startOf(def.id)
  if (def.filters.includes('asOf')) chips.push({ k: 'asOf', label: `${tr('As of')} ${fmtDate(f.asOf)}` })
  if (def.filters.includes('range')) chips.push({ k: 'range', label: `${fmtRange(f.from, f.to)}` })
  if (f.branch !== 'all') chips.push({ k: 'branch', label: `${tr('Branch')}: ${names.branch}` })
  if (f.warehouse !== 'all' && !def.noWarehouse) chips.push({ k: 'warehouse', label: `${tr('Warehouse')}: ${names.warehouse}` })
  if (f.category !== 'all' && def.filters.includes('category')) chips.push({ k: 'category', label: `${tr('Category')}: ${f.category}` })
  if (f.brand && f.brand !== 'all' && def.filters.includes('brand')) chips.push({ k: 'brand', label: `${tr('Brand')}: ${f.brand}` })
  if (f.group !== 'all' && def.filters.includes('group')) chips.push({ k: 'group', label: `${tr('Stock group')}: ${f.group}` })
  if (f.sku !== 'all' && def.filters.includes('sku')) chips.push({ k: 'sku', label: `${tr('SKU')}: ${names.sku}` })
  if (f.customer !== 'all' && def.filters.includes('customer')) chips.push({ k: 'customer', label: `${tr('Customer')}: ${names.customer}` })
  if (f.person && f.person !== 'all' && def.filters.includes('person')) chips.push({ k: 'person', label: `${tr('Salesperson')}: ${tr(f.person)}` })
  if (f.city && f.city !== 'all' && def.filters.includes('city')) chips.push({ k: 'city', label: `${tr('Territory')}: ${tr(f.city)}` })
  if (def.filters.includes('buckets') && !isStd(f.ageing ?? lastBounds('ar'))) chips.push({ k: 'ageing', label: `${tr('Age buckets')}: ${presetLabel(f.ageing ?? lastBounds('ar'))}` })
  if (f.segment) chips.push({ k: 'segment', label: f.segment.label })
  return chips.map(c => ({ ...c, removable: !((c.k === 'asOf' && f.asOf === d.asOf) || (c.k === 'range' && f.from === d.from && f.to === d.to)) }))
}

export function ReportView({ id }: { id: string }) {
  const onBar = useOnReportBar()
  const def = reportById(id)!
  const app = useApp()
  const { idx, prefs, setPrefs, setReportState, openDrawer, views, setViews, toast, markDemo } = app
  const [f, rs] = useReportFilters(id)
  // Low Stock: "Get quotes" shows only where this user and company can ask suppliers for quotes (10 Dec)
  const rfqOk = useRfqOk()
  const rfqs = useLinkedRfqs(undefined, id === 'low-stock' && rfqOk)
  // BR-89: Item Stock Status reads the server's figures (the demo works them out in the browser)
  const goReport = useGoReport()
  // kept in a ref so the report is not built again on every render only because these are new functions
  const links = useRef({ go: goReport, openCampaign: (_: string) => {} })
  links.current = { go: (page, patch) => { setReportState(page, s => ({ ...s, groupBy: '' })); goReport(page, patch) }, openCampaign: cid => { ss.set(CAMPAIGN_KEY, cid); app.navigate({ module: 'crm', page: 'campaigns' }) } }
  const stockData = useStockStatusData(id === 'stock-status')
  const stock = id === 'stock-status' && app.server ? stockData ?? null : undefined
  const out0 = useMemo(() => def.build({ idx, f, open: openDrawer, can: app.can, scoped: app.branchesAllowed !== 'all', rfq: id === 'low-stock' && rfqOk && rfqs ? { open: rfqs.filter(r => r.status === 'Open' || r.status === 'Draft') } : undefined, stock, go: (page, patch) => links.current.go(page, patch), openCampaign: cid => links.current.openCampaign(cid) }), [def, idx, f, openDrawer, app.can, app.branchesAllowed, id, rfqOk, rfqs, stock])
  // BR-60, BR-61: item pictures, after the SKU, on reports whose rows are single items, when the administrator has
  // switched them on for the company (off: no column and no picture is fetched). Totals, filters and grouping are unchanged.
  const picsShown = usePicturesShown()
  const out1 = useMemo(() => { const cols = withPictureCol(out0.cols, out0.rows, picsShown); return cols === out0.cols ? out0 : { ...out0, cols: cols.map(c => c.key === '_pic' ? { ...c, locked: true } : c) } }, [out0, picsShown])
  // SME review P1: a role the server withholds stock cost from gets no cost columns, cost chart or value check, so the
  // screen, its totals, the CSV export and print never show a withheld cost as 0. Quantities and sales stay.
  const hideCost = costRestricted(idx.data) && !!out1.costCols?.length
  const out = useMemo(() => !hideCost ? out1 : { ...out1, cols: out1.cols.filter(c => !out1.costCols!.includes(c.key)), chart: out1.costChart ? undefined : out1.chart, extra: out1.costExtra ? undefined : out1.extra }, [out1, hideCost])
  const rows = useMemo(() => f.segment ? out.rows.filter(r => String(r[f.segment!.key]) === f.segment!.value) : out.rows, [out.rows, f.segment])
  const visibleKeys = rs.columns ?? out.cols.filter(c => !c.defaultHidden).map(c => c.key)
  const cols = out.cols.filter(c => c.locked || visibleKeys.includes(c.key))
  const [saving, setSaving] = useState(false)
  const [colsOpen, setColsOpen] = useState(false)
  const phone = useMedia('(max-width: 760px)')
  const [filtersOpen, setFiltersOpen] = useState(false)
  // 20 Dec: on a wider screen the filters fold away too, so the table gets the room (the chips above still name them)
  const [filtersHidden, setFiltersHidden] = useState(false)
  // 20 Dec (the ServiceDesk side arrow): the arrow at the end of the filter bar slides it away to the side, and the
  // small tab left in its place slides it back. It is the same switch as Hide filters, so the two always agree.
  const [sliding, setSliding] = useState<'in' | 'out' | null>(null)
  const slideTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(slideTimer.current), [])
  const slideFilters = (hide: boolean) => {
    window.clearTimeout(slideTimer.current)
    if (reducedMotion()) { setSliding(null); setFiltersHidden(hide); return }
    if (hide) { setSliding('out'); slideTimer.current = window.setTimeout(() => { setFiltersHidden(true); setSliding(null) }, 200) }
    else { setFiltersHidden(false); setSliding('in'); slideTimer.current = window.setTimeout(() => setSliding(null), 240) }
  }
  // SME review P2: on a phone the charts wait behind one button, so the key figures and the records come first
  const [ownRange, setOwnRange] = useState(false)
  const [chartsOpen, setChartsOpen] = useState(false)
  // SME review P3: what the table's own search matches (null: nothing narrows it); totals, print and export say which they cover
  const [match, setMatch] = useState<{ rows: Row[]; q: string } | null>(null)
  const onMatch = useCallback((m: { rows: Row[]; q: string } | null) => setMatch(m), [])
  // the first change starts from what the report opened with (its own dates and grouping), not from the general defaults
  const set = (fn: (s: ReportState) => ReportState) => setReportState(id, s => fn(app.reportState[id] ? s : rs))
  const setF = (patch: Partial<Filters>) => set(s => ({ ...s, filters: { ...s.filters, ...patch }, viewId: s.viewId }))
  const view = views.find(v => v.id === rs.viewId)

  useEffect(() => { if (id === 'low-stock' && prefs.branch === 'BR-SHJ') markDemo('lowstock') }, [id, prefs.branch, markDemo])

  const names = {
    branch: idx.branches.get(f.branch)?.name ?? 'All', warehouse: idx.whs.get(f.warehouse)?.name ?? 'All',
    sku: f.sku === 'all' ? 'All' : `${f.sku} ${idx.items.get(f.sku)?.name ?? ''}`, customer: idx.customers.get(f.customer)?.name ?? 'All',
  }
  const chips = filterChips(def, f, names)
  const removeChip = (k: string) => {
    const d = startOf(id)
    if (k === 'branch') setPrefs(p => ({ ...p, branch: 'all', warehouse: 'all' }))
    else if (k === 'warehouse') setPrefs(p => ({ ...p, warehouse: 'all' }))
    else if (k === 'asOf') setF({ asOf: d.asOf })
    else if (k === 'range') setF({ from: d.from, to: d.to })
    else if (k === 'ageing') { keepBounds('ar', boundsKey(STD_BOUNDS)); setF({ ageing: boundsKey(STD_BOUNDS) }) }
    else setF({ [k]: k === 'segment' ? null : 'all' } as Partial<Filters>)
  }
  // round 12: an empty report says what to try next, with the step as a button (UAT 15 Dec)
  const canClear = chips.some(c => c.removable)
  // 31 Dec: the Period list says which quick range is on, and Custom dates for any other From and To
  const at = ownRange ? -1 : rangePresets(today()).findIndex(p => p.from === f.from && p.to === f.to), quick = at < 0 ? 'custom' : String(at)
  const wider = def.filters.includes('range') ? rangePresets(today()).find(p => p.label === 'Last 90 days') : undefined
  const widen = wider && (f.from > wider.from || f.to < wider.to) ? wider : undefined
  const emptyNode = out.empty && (canClear || widen) ? <div className="rv-empty" data-testid="rv-empty">
    <p>{tr(out.empty)}</p>
    <p className="muted small">{tr(canClear && widen ? 'Try a wider date range, or clear the filters.' : canClear ? 'Try clearing the filters.' : 'Try a wider date range.')}</p>
    <div className="rv-empty-acts">
      {widen && <button type="button" className="btn btn-sm" onClick={() => setF({ from: widen.from, to: widen.to })} data-testid="rv-empty-widen">{tr('Show the last 90 days')}</button>}
      {canClear && <button type="button" className="btn btn-sm" onClick={() => { setPrefs(p => ({ ...p, branch: 'all', warehouse: 'all' })); set(s => ({ ...s, filters: def.filters.includes('buckets') ? (keepBounds('ar', boundsKey(STD_BOUNDS)), { ...defaultFilters(), ageing: boundsKey(STD_BOUNDS) }) : startOf(id) })) }} data-testid="rv-empty-clear">{tr('Clear all filters')}</button>}
    </div></div> : out.empty
  const fileName = (ext: string) => `${fileStem(view?.name ?? def.title, today())}${match ? '-search' : ''}.${ext}`
  const exportCsv = () => {
    // the table's search narrows the export too, every matching row on every page, so the file holds what the table shows
    const use = match ? match.rows : sortRows(rows, cols, rs.sort)
    const csv = toCsv(cols, use)
    downloadText(fileName('csv'), csv)
    toast('ok', match ? `Exported the ${use.length} ${use.length === 1 ? 'row' : 'rows'} matching the table search and ${cols.filter(c => !c.noCsv).length} columns to CSV.` : `Exported ${rows.length} rows and ${cols.filter(c => !c.noCsv).length} columns to CSV.`)
  }
  // Excel and HTML take the same rows as CSV (all matching rows, every page), not the page the table shows
  const shareOf = (): ShareReport => {
    const use = match ? match.rows : sortRows(rows, cols, rs.sort)
    const title = view ? `${view.name} — ${def.title}` : def.title
    const scope = match ? `${use.length} of ${rows.length} rows, table search "${match.q || 'date range'}"` : `${rows.length} rows`
    // the check table under the charts (extra) goes in as before, read off the screen
    const extra = document.querySelector('.page-anim .extra-card')
    const more = extra ? readReport(extra, title, '', '').tables : []
    return { title, subtitle: [chips.map(c => c.label).join(' · '), scope, `printed ${fmtDate(today())}`].filter(Boolean).join(' · '), company: idx.data.company.legalName, tables: [toShareTable(title, cols, use), ...more] }
  }
  const exportXlsx = () => { const n = fileName('xlsx'); downloadBytes(n, reportXlsx(shareOf())); toast('ok', `Exported ${n}${match ? ', the rows matching the table search' : ''}.`) }
  const exportHtml = () => { const n = fileName('html'); downloadText(n, reportHtml({ ...shareOf(), logo: idx.data.company.logo }), 'text/html;charset=utf-8'); toast('ok', `Exported ${n}${match ? ', the rows matching the table search' : ''}.`) }
  const exportBtn = usePageExport({ own: rows.length ? { csv: exportCsv, excel: exportXlsx, html: exportHtml } : {}, allow: app.can('reports', 'export'), onBar, testid: 'rv-export', ...(rows.length ? { read: shareOf } : {}) })
  const saveView = (name: string) => {
    const existing = views.find(v => v.report === id && v.name.toLowerCase() === name.toLowerCase())
    const v: SavedView = { id: existing?.id ?? uid('view'), name, report: id, filters: f, columns: visibleKeys, sort: rs.sort, groupBy: rs.groupBy, createdAt: new Date().toISOString() }
    setViews(all => [...all.filter(x => x.id !== v.id), v])
    set(s => ({ ...s, viewId: v.id }))
    toast('ok', existing ? `Updated saved view “${name}”.` : `Saved view “${name}”. Find it under Reports › Saved views.`)
    setSaving(false)
  }
  const cats = categoryOptions(idx.data.items)
  // Brands for the stock reports' Brand filter; items with none show as "No brand" (12 Dec)
  const brands = [...new Set(idx.data.items.map(i => brandOf(i)))].sort((a, b) => a === NO_BRAND ? 1 : b === NO_BRAND ? -1 : a.localeCompare(b))
  // round 6: each stock group once, without a blank choice for items that have no group
  const groups = stockGroupOptions(idx.data.items, f.category)
  const whOptions = idx.data.warehouses.filter(w => prefs.branch === 'all' || w.branchId === prefs.branch)
  const chart = out.chart
  const ageing = chart?.segmentKey === 'bucket' || chart?.segmentKey === 'band' // receivables by age, stock value by age
  const fmtV = (v: number) => chart?.valueType === 'aed' ? fmtAEDShort(v) : fmtQty(v)
  // round 6: the bars keep their data until a figure changes and always end drawn (useSteadyChart)
  // round 12: a group that dwarfs the rest (opening stock on the stock ledger) can be left out of the bars, so the other
  // movements stay readable; it is left out by default only when it is over five times the next largest bar (15 Dec)
  const [showOut, setShowOut] = useState<boolean | null>(null)
  const { item: outItem, nextMax, shown: outShown, bars } = useMemo(() => splitOutlier(chart?.data ?? NO_BARS, chart?.outlier, showOut), [chart, showOut])
  const { data: plot, anim } = useSteadyChart(bars)

  // KPI widgets from the table's own totals (only columns that add up), the record count, and the chart in the metric colour
  const barColor = TONE_COLOR[toneOf(chart?.title ?? '')]
  // the share pie: every group of the chart, when at least two are positive parts of the whole
  const pieData = chart && chart.data.length && pieSlices(chart.whole ?? chart.data).slices.length >= 2 ? chart.whole ?? chart.data : null
  const kpis: RxKpi[] = (() => {
    if (!rows.length) return []
    const money = out.cols.filter(c => c.type === 'aed' && c.total).slice(0, 3)
    const list: RxKpi[] = money.map(c => { const v = c.totalFn ? c.totalFn(rows) : rows.reduce((a, r) => a + (Number(cellValue(c, r)) || 0), 0)
      return { id: c.key, label: c.label, value: fmtAEDShort(v), exact: fmtAED(v), tone: toneOf(c.key + ' ' + c.label), rich: false } })
    const q = out.cols.find(c => c.type === 'qty' && c.total)
    list.push({ id: 'count', label: 'Rows', value: rows.length.toLocaleString('en-GB'), tone: 'navy', rich: false, note: q ? `${fmtQty(q.totalFn ? q.totalFn(rows) : rows.reduce((a, r) => a + (Number(cellValue(q, r)) || 0), 0))} ${tr(q.label).toLowerCase()}` : undefined })
    // round 8: one filled headline tile, the report's main figure (its first money total, e.g. revenue); the rest are quiet
    const facts = (out.facts?.(rows) ?? []).map(x => ({ ...x, tone: 'navy' as const, rich: false }))
    return oneHeadline([...facts, ...list])
  })()

  // SME review P2: on a phone the figure people check first leads, exact to the fils: the balance where the report has one,
  // then what is overdue (a report whose rows carry days overdue), then the other totals, two to a row
  const phoneKpis: RxKpi[] = (() => {
    if (!phone || !kpis.length) return kpis
    const lead = kpis.find(k => k.id === 'balance') ?? kpis[0]
    const out: RxKpi[] = [{ ...lead, value: lead.exact ?? lead.value, rich: true }]
    const balCol = out[0].id === 'balance' ? out[0] : null
    if (balCol && rows.some(r => typeof r.late === 'number')) {
      const late = rows.filter(r => r.late > 0)
      const v = late.reduce((a, r) => a + (Number(r.balance) || 0), 0)
      out.push({ id: 'overdue', label: 'Overdue', value: fmtAED(v), exact: fmtAED(v), tone: v > 0 ? 'amber' : 'navy', rich: false, note: tCount(late.length, 'invoice', 'invoices') })
    }
    // the row count is already beside the filter chips, so its tile goes unless it carries a quantity total
    return [...out, ...kpis.filter(k => k.id !== lead.id && !(k.id === 'count' && !k.note)).map(k => ({ ...k, rich: false }))]
  })()
  // the matched rows' own totals, for the money columns the table shows (the balance, not hidden ones)
  const matchMoney = match ? cols.filter(c => c.type === 'aed' && c.total).slice(0, 2).map(c => ({ label: c.label, v: c.totalFn ? c.totalFn(match.rows) : match.rows.reduce((a, r) => a + (Number(cellValue(c, r)) || 0), 0) })) : []
  const kpiBlock = kpis.length > 1 ? <section className="rv-kpi-wrap" aria-label={tr(match ? 'Report totals, before table search' : 'Key figures')}>
    {match && <p className="rv-scope" data-testid="rv-scope"><b>{tr('Report totals, before table search')}</b><span>{tr('Table search')}: {tCount(match.rows.length, 'matching row', 'matching rows')}{matchMoney.map(m => ` · ${tr(m.label)} ${fmtAED(m.v)}`).join('')}</span></p>}
    <div className={cx('rx-kpis rv-kpis', phone && 'rv-kpis-compact')} role="list" aria-label={tr('Key figures')} data-testid="rv-kpis">{(phone ? phoneKpis : kpis).map(k => <div role="listitem" key={k.id}><RxKpiCard k={k} testid={`rv-kpi-${k.id}`} /></div>)}</div></section> : null
  // on a phone only the charts wait behind Show charts; the check table under them (extra) stays in view
  const hasChart = !!(chart && chart.data.length > 0)
  const hasCharts = hasChart || !!out.extra
  return (
    <div className="report">
      <PageHeader title={view ? view.name : def.title}
        crumbs={<><button className="link" onClick={() => app.navigate({ module: 'reports', page: 'overview' })}>Reports</button> <span aria-hidden>›</span> {view ? <>{def.title} <span aria-hidden>›</span> saved view</> : def.title}</>}
        subtitle={<>{view && <span className="muted" data-testid="saved-view-of">Saved view of {def.title} · </span>}{!def.noWarehouse && <ScopeBadge pick={!def.filters.includes('warehouse')} branch={false} />} <span className="muted">{tr(def.description)}</span></>}
        actions={<>
          <Btn icon={<Save size={16} />} onClick={() => setSaving(true)}>Save view</Btn>
          {exportBtn}
          <Btn perm={['reports', 'export']} icon={<Printer size={16} />} onClick={() => window.print()}>Print</Btn>
          <FullViewButton testid="report-full-view" />
        </>} />

      <div className="print-header">
        <PrintBrand>{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfix</PrintBrand>
        <h1>{view ? `${view.name} — ${def.title}` : def.title}</h1>
        <div>Filters: {chips.map(c => c.label).join(' · ') || 'None'}</div>
        <div>Printed {new Date().toLocaleString('en-GB')} · {match ? `${match.rows.length} of ${rows.length} rows, table search "${match.q || 'date range'}"` : `${rows.length} rows`} · Values in AED</div>
      </div>

      {!phone && <FirstHint key={id} screen={`reports:${id}`} what="report" />}
      {phone && kpiBlock}
      {phone && <button type="button" className="btn btn-default filters-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(o => !o)} data-testid="report-filters-toggle"><SlidersHorizontal size={16} /> {tr(filtersOpen ? 'Hide filters' : 'Filters')}{chips.length ? ` (${chips.length})` : ''}</button>}
      {phone && hasChart && <button type="button" className="btn btn-default charts-toggle" aria-expanded={chartsOpen} aria-controls={`rv-charts-${id}`} onClick={() => setChartsOpen(o => !o)} data-testid="report-charts-toggle"><BarChart3 size={16} aria-hidden /> {tr(chartsOpen ? 'Hide charts' : 'Show charts')}</button>}
      {!phone && <button type="button" className="btn btn-ghost btn-sm rv-filters-hide" aria-expanded={!filtersHidden} onClick={() => setFiltersHidden(h => !h)} data-testid="report-filters-hide"><SlidersHorizontal size={15} aria-hidden /> {tr(filtersHidden ? 'Show filters' : 'Hide filters')}{filtersHidden && chips.length ? ` (${chips.length})` : ''}</button>}
      {!phone && filtersHidden && <button type="button" className="rv-slide-tab" aria-expanded={false} aria-label={tAria('Slide the filters back')} title={tr('Slide the filters back')} onClick={() => slideFilters(false)} data-testid="report-filters-slide-open">
        <ChevronRight size={15} aria-hidden className="rv-slide-ic" /><SlidersHorizontal size={14} aria-hidden />{chips.length > 0 && <span className="rv-slide-n">{chips.length}</span>}</button>}
      <div className={cx('toolbar', phone && !filtersOpen && 'filters-closed', !phone && filtersHidden && 'rv-filters-off', sliding === 'out' && 'rv-slide-out', sliding === 'in' && 'rv-slide-in')} role="search" aria-label={tAria('Report filters')}>
        {def.filters.includes('asOf') && <><label className="tf"><span>{tr('As of')}</span><input type="date" value={f.asOf} max={today()} onChange={e => e.target.value && setF({ asOf: e.target.value })} /></label>
          <DateSlicer from={f.asOf} onChange={v => setF({ asOf: v })} testid="rv-slicer" /></>}
        {def.filters.includes('range') && <>
          <label className="tf"><span>{tr('From')}</span><input type="date" data-testid="rv-from" value={f.from} max={f.to} onChange={e => e.target.value && setF({ from: e.target.value })} /></label>
          <label className="tf"><span>{tr('To')}</span><input type="date" data-testid="rv-to" value={f.to} min={f.from} onChange={e => e.target.value && setF({ to: e.target.value })} /></label>
          <DateSlicer from={f.from} to={f.to} onChange={(a, b) => setF({ from: a, to: b })} testid="rv-slicer" />
          <label className="tf"><span>{tr('Period')}</span><select value={quick} data-testid="rv-period" onChange={e => { const p = e.target.value === 'custom' ? undefined : rangePresets(today())[Number(e.target.value)]; setOwnRange(!p); if (p) setF({ from: p.from, to: p.to }); else (e.target.closest('.toolbar')?.querySelector('[data-testid="rv-from"]') as HTMLElement | null)?.focus() }}>
            {rangePresets(today()).map((p, i) => <option key={p.label} value={i}>{tr(p.label)}</option>)}<option value="custom">{tr('Custom dates')}</option></select></label>
        </>}
        {/* Branch: set once, in the Branch picker at the top of the page (UX review 11 Dec, problem 9); the filter chips name it */}
        {def.filters.includes('warehouse') && <label className="tf"><span>{tr('Warehouse')}</span><select value={prefs.warehouse} onChange={e => setPrefs(p => ({ ...p, warehouse: e.target.value }))}>
          <option value="all">{tr('All warehouses')}</option>{whOptions.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
        {def.filters.includes('category') && <label className="tf"><span>{tr('Category')}</span><select value={f.category} onChange={e => setF({ category: e.target.value, group: 'all' })}>
          <option value="all">{tr('All categories')}</option>{cats.map(c => <option key={c}>{c}</option>)}</select></label>}
        {def.filters.includes('brand') && <label className="tf"><span>{tr('Brand')}</span><select value={f.brand ?? 'all'} onChange={e => setF({ brand: e.target.value })} data-testid="rf-brand">
          <option value="all">{tr('All brands')}</option>{brands.map(b => <option key={b} value={b}>{b}</option>)}</select></label>}
        {def.filters.includes('group') && <label className="tf"><span>{tr('Stock group')}</span><select value={f.group} onChange={e => setF({ group: e.target.value })}>
          <option value="all">{tr('All groups')}</option>{groups.map(c => <option key={c}>{c}</option>)}</select></label>}
        {def.filters.includes('sku') && <label className="tf"><span>{tr('SKU')}</span><WrapSelect value={f.sku} onChange={e => setF({ sku: e.target.value })} data-rec-kind="item">
          <option value="all">{tr('All SKUs')}</option><ItemOptions items={idx.data.items} value={f.sku} /></WrapSelect></label>}
        {def.filters.includes('customer') && <label className="tf"><span>{tr('Customer')}</span><WrapSelect value={f.customer} onChange={e => setF({ customer: e.target.value })}>
          <option value="all">{tr('All customers')}</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</WrapSelect></label>}
        {def.filters.includes('person') && <label className="tf"><span>{tr('Salesperson')}</span><select value={f.person ?? 'all'} onChange={e => setF({ person: e.target.value })} data-testid="rf-person">
          <option value="all">{tr('All salespeople')}</option>{crmPeople(idx.data).map(n => <option key={n} value={n}>{n}</option>)}<option value={NOBODY}>{tr(NOBODY)}</option></select></label>}
        {def.filters.includes('city') && <label className="tf"><span>{tr('Territory')}</span><select value={f.city ?? 'all'} onChange={e => setF({ city: e.target.value })} data-testid="rf-city">
          <option value="all">{tr('All territories')}</option>{crmCities(idx.data).map(c => <option key={c} value={c}>{tr(c)}</option>)}</select></label>}
        {def.filters.includes('buckets') && <AgeBucketPicker key={f.ageing ?? lastBounds('ar') ?? ''} value={f.ageing ?? lastBounds('ar')} onChange={k => { keepBounds('ar', k); setF({ ageing: k }) }} />}
        <div className="toolbar-spacer" />
        <label className="tf"><span><Layers size={12} /> {tr('Group by')}</span><select value={rs.groupBy} onChange={e => set(s => ({ ...s, groupBy: e.target.value }))}>
          <option value="">{tr('No grouping')}</option>{out.groupable.map(g => <option key={g} value={g}>{tr(out.cols.find(c => c.key === g)?.label ?? g)}</option>)}</select></label>
        <div className="popover-anchor">
          <Btn icon={<Columns3 size={16} />} onClick={() => setColsOpen(o => !o)} aria-expanded={colsOpen}>{tr('Columns')}</Btn>
          {colsOpen && <ColumnPicker cols={out.cols} visible={visibleKeys} onChange={v => set(s => ({ ...s, columns: v }))} onClose={() => setColsOpen(false)} onReset={() => set(s => ({ ...s, columns: null }))} />}
        </div>
        <DensityToggle />
        {!phone && <button type="button" className="rv-slide-handle" aria-expanded={!filtersHidden} aria-label={tAria('Slide the filters away')} title={tr('Slide the filters away')} onClick={() => slideFilters(true)} data-testid="report-filters-slide"><ChevronLeft size={16} aria-hidden className="rv-slide-ic" /></button>}
      </div>

      <div className="chips" role="group" aria-label={tAria('Applied filters')}>
        {chips.map(c => (
          <span key={c.k} className={cx('chip', c.k === 'segment' && 'chip-teal')}>
            {c.label}{c.removable && <button aria-label={`${tAria('Remove filter')} ${c.label}`} onClick={() => removeChip(c.k)}><X size={13} /></button>}
          </span>
        ))}
        {chips.some(c => c.removable) && <button className="link small" onClick={() => { setPrefs(p => ({ ...p, branch: 'all', warehouse: 'all' })); set(s => ({ ...s, filters: def.filters.includes('buckets') ? (keepBounds('ar', boundsKey(STD_BOUNDS)), { ...defaultFilters(), ageing: boundsKey(STD_BOUNDS) }) : startOf(id) })) }}>{tr('Clear all')}</button>}
        <span className="chips-count">{tCount(rows.length, 'row', 'rows')}</span>
      </div>

      {!phone && kpiBlock}
      {hideCost && <p className="rv-restricted muted" role="note" data-testid="rv-cost-restricted">{tr('Restricted')}: {tr(RESTRICTED_NOTE)}</p>}
      {(phone ? (hasChart && chartsOpen) || !!out.extra : hasCharts) ? (
        <div id={`rv-charts-${id}`} className={cx('report-top', !(chart && chart.data.length) && 'single', pieData && 'with-pie')}>
          {chart && chart.data.length > 0 && (!phone || chartsOpen) && (
            <div className="card chart-card">
              <div className="card-head"><h3>{tr(chart.title)}</h3><span className="muted small">{tr('Click a bar to filter the table')}</span></div>
              {outItem && nextMax > 0 && <p className="rv-outlier muted small" data-testid="rv-outlier">
                {outShown ? <>{rw(outItem.name)}: {fmtV(outItem.value)}. </> : <>{tf('{name} ({value}) is left out of the bars so the other movements can be read.', { name: rw(outItem.name), value: fmtV(outItem.value) })} </>}
                <button className="link small" data-testid="rv-outlier-toggle" aria-pressed={outShown} onClick={() => setShowOut(!outShown)}>{tr(outShown ? 'Hide it from the bars' : 'Show it')}</button></p>}
              <ResponsiveContainer width="100%" height={Math.round(150 * Math.max(1, chartZoom() * chartZoom()))}>
                <BarChart data={plot} margin={{ top: ageing ? 20 : 4, right: 12, bottom: 6, left: 4 }}>
                  <defs><linearGradient id={`rvg-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={barColor} stopOpacity={1} /><stop offset="1" stopColor={barColor} stopOpacity={0.6} /></linearGradient></defs>
                  <CartesianGrid vertical={false} stroke="#e6eaf0" />
                  <XAxis reversed={isRtl()} dataKey="name" tick={tk => <WrapTick {...tk} axis="x" fontSize={12} fill="#4a5568" format={rw} />} interval={0} height={8 + lineH() * mostLines(plot.map(x => rw(String(x.name))), chartZoom() > 1 ? Math.max(44, 430 / Math.max(1, plot.length)) : Math.max(56, 760 / Math.max(1, plot.length)))} />
                  <YAxis orientation={isRtl() ? 'right' : 'left'} tick={{ fontSize: 12, fill: '#4a5568' }} tickFormatter={fmtV} allowDecimals={chart.valueType !== 'count'} width={86} />
                  <Tooltip formatter={(v) => [chart.valueType === 'aed' ? fmtAED(Number(v)) : fmtQty(Number(v)), tr(chart.valueType === 'count' ? 'Count' : chart.valueType === 'aed' ? 'Value' : 'Quantity')]} cursor={{ fill: '#f0f4f8' }} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]} cursor="pointer" maxBarSize={56} {...anim} {...(ageing ? AGE_BAR : {})}
                    onClick={(d: { name?: string }) => { const name = String(d.name); setF({ segment: f.segment?.value === name ? null : { key: chart.segmentKey, value: name, label: `${tr(out.cols.find(c => c.key === chart.segmentKey)?.label ?? chart.segmentKey)}: ${rw(name)}` } }) }}>
                    {plot.map(d => <Cell key={d.name} fill={!f.segment || f.segment.value === d.name ? `url(#rvg-${id})` : `${barColor}55`} />)}
                    {ageing && <LabelList dataKey="value" content={<AgeBarLabel short={phone && plot.length > 2} />} />}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          {chart && pieData && (!phone || chartsOpen) && (
            <div className="card chart-card pie-card" data-testid="rv-pie">
              <div className="card-head"><h3>{tr('Share of total')}</h3><span className="muted small">{tr(chart.title)} · {tr('click a slice to filter the table')}</span></div>
              <RxPie data={pieData} fmt={fmtV} fmtFull={v => chart.valueType === 'aed' ? fmtAED(v) : fmtQty(v)} label={`${tr(chart.title)}: ${tr('share of total')}`} first={barColor} size={156} testid="rv-pie"
                centre={chart.valueType === 'aed' ? 'Total' : chart.valueType === 'count' ? 'Count' : 'Quantity'}
                picked={f.segment?.key === chart.segmentKey ? f.segment.value : null}
                onPick={name => setF({ segment: f.segment?.value === name ? null : { key: chart.segmentKey, value: name, label: `${tr(out.cols.find(c => c.key === chart.segmentKey)?.label ?? chart.segmentKey)}: ${rw(name)}` } })} labelOf={rw} />
            </div>
          )}
          {out.extra && <div className="card extra-card"><div className="card-head"><h3>{tr(out.extraTitle ?? 'Opening and closing quantity')}</h3></div>{out.extra}</div>}
        </div>
      ) : null}

      <div className="card table-card" data-report={id}>
        <DataTable tools searchScope onMatch={onMatch} cols={cols} rows={rows} sort={rs.sort} onSort={s => set(st => ({ ...st, sort: s }))} groupBy={rs.groupBy || undefined} phoneStack={def.phoneStack}
          onRowClick={def.rowOpen ? r => { const d = def.rowOpen!(r); if (d) openDrawer(d) } : undefined} empty={emptyNode} caption={def.title} />
      </div>
      {def.method && <p className="method"><Info size={14} aria-hidden /> <span><b>{tr('Method.')}</b> {tr(productWording(def.method))}{productWording(' Accounting entries and VAT are illustrative demo scope.') && ` ${tr('Accounting entries and VAT are illustrative demo scope.')}`}</span></p>}

      {saving && <SaveViewModal initial={view?.name ?? ''} onClose={() => setSaving(false)} onSave={saveView} existing={views.filter(v => v.report === id).map(v => v.name)} />}
    </div>
  )
}

function ColumnPicker({ cols, visible, onChange, onClose, onReset }: { cols: Col[]; visible: string[]; onChange: (v: string[]) => void; onClose: () => void; onReset: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    setTimeout(() => document.addEventListener('mousedown', h)); return () => document.removeEventListener('mousedown', h)
  }, [onClose])
  // 20 Dec: when the filter bar wraps and Columns starts a line, the list would open past the screen edge; line it up the other way then
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return
    const r = el.getBoundingClientRect(), rtl = getComputedStyle(el).direction === 'rtl'
    if (rtl ? r.right > window.innerWidth - 4 : r.left < 4) { el.style.insetInlineEnd = 'auto'; el.style.insetInlineStart = '0' }
  }, [])
  return (
    <div className="popover" ref={ref} role="dialog" aria-label={tAria('Choose columns')}>
      <div className="popover-title">Columns</div>
      {cols.map(c => (
        <label key={c.key} className="check">
          <input type="checkbox" disabled={c.locked} checked={c.locked || visible.includes(c.key)} onChange={e => onChange(e.target.checked ? cols.filter(x => x.key === c.key || visible.includes(x.key)).map(x => x.key) : visible.filter(k => k !== c.key))} />
          {c.label}{c.noCsv && <span className="muted small"> (not exported)</span>}
        </label>
      ))}
      <div className="popover-foot"><button className="link small" onClick={onReset}>Reset columns</button><Btn size="sm" onClick={onClose}>Done</Btn></div>
    </div>
  )
}

function SaveViewModal({ initial, onClose, onSave, existing }: { initial: string; onClose: () => void; onSave: (n: string) => void; existing: string[] }) {
  const [name, setName] = useState(initial)
  const clash = existing.some(e => e.toLowerCase() === name.trim().toLowerCase())
  return (
    <Modal title="Save this view" onClose={onClose} actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>{clash ? 'Update view' : 'Save view'}</Btn></>}>
      <p className="muted">Saves the current filters, branch, warehouse, columns, sorting and grouping.</p>
      <label className="field"><FieldLabel text="View name" />
        <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={tAttr('e.g. Sharjah Operations')} onKeyDown={e => { if (e.key === 'Enter' && name.trim()) onSave(name.trim()) }} /></label>
      {clash && <p className="field-hint">A view with this name exists and will be updated.</p>}
    </Modal>
  )
}
