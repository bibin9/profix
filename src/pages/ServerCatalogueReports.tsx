// BRD v1.2 stream H: category and brand reports (BR-30, BR-31). One screen: pick a report on the left, group it by
// category (at any level of the tree), subcategory, brand, product family, an attribute or the item, filter it, then
// click a group to see its items and an item to see the invoices, credit notes and stock behind its figures; a document
// opens in its own panel on top. Figures come from the server (posted documents and the stock ledger) for the branches
// the user works in. Each item is counted once and quantities are only added within one unit.
import { WrapSelect } from '../components/MasterSelect'
import { t as tx } from '../lib/i18n'
import { docColour } from '../lib/letterhead'
import { tAttr } from '../lib/i18n'
import { PRINT_TAGLINE } from '../lib/brand'
import { DateSlicer } from '../components/DateSlicer'
import { useEffect, useState } from 'react'
import { BarChart3, Boxes, ChevronRight, Layers, Printer, TrendingUp, Users } from 'lucide-react'
import { useApp } from '../lib/store'
import { catalogueItemOnServer, catalogueOptionsOnServer, catalogueReportOnServer, type CatDimension, type CatReportId, type SCatGroup, type SCatItem, type SCatItemDocs, type SCatOptions, type SCatReport, type SCatUnits } from '../lib/server'
import { printHtml, STYLE, header, esc, aed } from '../lib/printDoc'
import { DataTable, type Col, type Row } from '../components/DataTable'
import { stockTotal } from '../lib/engine'
import { useOnReportBar, usePageExport } from '../lib/exportActions'
import { usePicturesShown, withPictureCol } from '../components/ItemPicture'
import { Badge, Btn, EmptyState, PageHeader, Section } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { SlideBar, SlideSide, useSlide } from '../components/Slide'
import { cx, csvEscape, downloadText, fmtAEDShort, fmtDate, fmtQty, fmtRate, rateOut, today } from '../lib/util'
import { footHtml } from '../lib/richText'

const n = (s: string | number | null | undefined) => Number(s ?? 0)
const NONE = '__none'
const firstOfYear = () => today().slice(0, 4) + '-01-01'

interface ReportDef { id: CatReportId; name: string; what: string; needs: 'sales' | 'stock' | 'cost' | 'either'; dated: boolean; by: boolean }
const REPORTS: ReportDef[] = [
  { id: 'sales', name: 'Sales by category and brand', what: 'Quantity and net sales of each group, its share of the total, invoices and customers.', needs: 'sales', dated: true, by: true },
  { id: 'profit', name: 'Profitability', what: 'Net sales, cost of the goods delivered, gross profit and margin of each group.', needs: 'cost', dated: true, by: true },
  { id: 'stock', name: 'Stock availability', what: 'On hand, committed and available today, the items below their reorder level and, where your role may see it, the stock value.', needs: 'stock', dated: false, by: true },
  { id: 'valuation', name: 'Variant valuation', what: 'Stock on hand of each variant and its value at average cost, by product family.', needs: 'cost', dated: false, by: true },
  { id: 'families', name: 'Family summary', what: 'Each product family: its variants, how many are in stock, stock on hand and what sold.', needs: 'either', dated: true, by: false },
  { id: 'movers', name: 'Fast and slow moving items', what: 'Items ranked by net sales: fast movers make up most of the sales, slow movers the rest; stock that did not sell is not moving.', needs: 'either', dated: true, by: true },
  { id: 'customers', name: 'Customer purchase analysis', what: 'What each customer bought, by category, brand, family or attribute.', needs: 'sales', dated: true, by: true },
]
const BY_LABEL: Record<CatDimension, string> = { category: 'Category', subcategory: 'Subcategory (full path)', brand: 'Brand', family: 'Product family', attribute: 'Attribute', item: 'Item' }
const ALL_LABEL: Record<CatDimension, string> = { category: 'All categories', subcategory: 'All subcategories', brand: 'All brands', family: 'All families', attribute: 'All values', item: 'All items' }
const plural = (k: number, word: string) => `${k} ${word}${k === 1 ? '' : 's'}`
const MOVE: Record<string, { label: string; tone: 'green' | 'amber' | 'red' }> = { fast: { label: 'Fast', tone: 'green' }, slow: { label: 'Slow', tone: 'amber' }, not_moving: { label: 'Not moving', tone: 'red' } }

/** Quantities by unit, as one figure when there is one unit and side by side when there are several: never added across units. */
const unitsText = (u: SCatUnits[] | undefined) => (u?.length ? u.map(x => `${fmtQty(n(x.qty))} ${x.uom}`).join(' · ') : '0')
const valuesText = (v: Record<string, string>) => Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(' · ')

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; err: string; busy: boolean } {
  const [got, setGot] = useState<{ data: T | null; err: string; for: string }>({ data: null, err: '', for: '' })
  const books = deps.find(d => typeof d === 'object')
  const [seen, setSeen] = useState(books)
  const [tick, setTick] = useState(0)
  // the books changed (a document posted on another screen): read the report again
  if (seen !== books) { setSeen(books); setTick(t => t + 1) }
  const key = JSON.stringify([...deps.map(d => (typeof d === 'object' ? 0 : d)), tick])
  useEffect(() => {
    let on = true
    load().then(r => { if (on) setGot({ data: r, err: '', for: key }) }, (e: Error) => { if (on) setGot({ data: null, err: e.message || 'The report could not be read.', for: key }) })
    return () => { on = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // the last answer stays on screen while the next one is read
  return { data: got.data, err: got.err, busy: got.for !== key }
}

interface Filters { report: CatReportId; by: CatDimension; level: number; attr: string; from: string; to: string; catId: string; brand: string; family: string; attrName: string; attrValue: string; branchId: string; wh: string; fast: number }
const START: Filters = { report: 'sales', by: 'category', level: 1, attr: '', from: firstOfYear(), to: today(), catId: '', brand: '', family: '', attrName: '', attrValue: '', branchId: '', wh: '', fast: 80 }
const defaultBy = (r: CatReportId): CatDimension => (r === 'valuation' || r === 'families' ? 'family' : r === 'movers' ? 'item' : 'category')

export function ServerCatalogueReportsPage() {
  const { idx, openDrawer, can, toast } = useApp()
  const onBar = useOnReportBar()
  const [fs, setF] = useState<Filters>(START)
  const [group, setGroup] = useState<SCatGroup | null>(null)
  const side = useSlide('profix.catReports.list')
  const [sku, setSku] = useState<SCatItem | null>(null)
  const set = (p: Partial<Filters>) => { setF(x => ({ ...x, ...p })); setGroup(null); setSku(null) }
  const opts = useLoad<SCatOptions>(() => catalogueOptionsOnServer(), [idx.data])
  const may = opts.data?.may
  const allowed = REPORTS.filter(r => !may || (r.needs === 'sales' ? may.sales : r.needs === 'stock' ? may.stock : r.needs === 'cost' ? may.cost && (r.id === 'profit' ? may.sales : may.stock) : may.sales || may.stock))
  // a role that may not open the chosen report starts on the first one it may open (the warehouse sees no sales report first)
  const f: Filters = may && !allowed.some(r => r.id === fs.report) && allowed[0] ? { ...fs, report: allowed[0].id, by: defaultBy(allowed[0].id) } : fs
  const def = REPORTS.find(r => r.id === f.report)!
  const q = { report: f.report, by: def.by ? f.by : undefined, level: f.by === 'category' ? f.level : undefined, attr: f.by === 'attribute' ? f.attr : undefined, from: def.dated ? f.from : undefined, to: def.dated ? f.to : undefined,
    catId: f.catId, brand: f.brand, family: f.family, attrName: f.attrValue ? f.attrName : undefined, attrValue: f.attrName ? f.attrValue : undefined, branchId: f.branchId, wh: f.wh, fast: f.report === 'movers' ? f.fast : undefined }
  const ready = !!may && allowed.some(r => r.id === f.report) && !(f.by === 'attribute' && def.by && !f.attr)
  const rep = useLoad<SCatReport | null>(() => (ready ? catalogueReportOnServer(q) : Promise.resolve(null)), [JSON.stringify(q), ready, idx.data])
  const r = rep.data
  const docs = useLoad<SCatItemDocs | null>(() => (sku ? catalogueItemOnServer({ sku: sku.sku, from: def.dated ? f.from : undefined, to: def.dated ? f.to : undefined, branchId: f.branchId, wh: f.wh, customerId: sku.customerId }) : Promise.resolve(null)), [sku?.sku, sku?.customerId, f.from, f.to, f.branchId, f.wh, idx.data])
  const picsShown = usePicturesShown()
  const cost = !!r?.may.cost, sales = !!r?.may.sales, stock = !!r?.may.stock
  const grouping = def.by ? f.by : 'family'
  const groupName = f.report === 'customers' ? 'Customer' : BY_LABEL[grouping]

  // ---- the three levels: groups, the items of one group, the documents of one item
  const groupCols: Col[] = [
    ...(f.report === 'customers' ? [{ key: 'customer', label: 'Customer', sticky: true, noProfile: true } as Col, { key: 'label', label: BY_LABEL[grouping], wrap: true } as Col] : [{ key: 'label', label: groupName === 'Item' ? 'Item' : groupName, sticky: true, wrap: true, noProfile: true } as Col]),
    { key: 'items', label: f.report === 'families' ? 'Variants' : 'Items', type: 'num' },
    ...(sales ? [{ key: 'qtyText', label: f.report === 'movers' || f.report === 'families' ? 'Sold' : 'Quantity', title: 'Added only within one unit', noSort: true } as Col, { key: 'net', label: 'Net sales', type: 'aed', total: true } as Col] : []),
    ...(sales && f.report === 'sales' ? [{ key: 'share', label: 'Share', type: 'pct' } as Col, { key: 'invoices', label: 'Documents', type: 'num', title: 'Invoices and credit notes' } as Col, { key: 'customers', label: 'Customers', type: 'num' } as Col] : []),
    ...(sales && cost && (f.report === 'profit' || f.report === 'families') ? [{ key: 'pending', label: 'Not yet delivered', type: 'aed', total: true, defaultHidden: f.report === 'families' } as Col, { key: 'cost', label: 'Cost of goods', type: 'aed', total: true } as Col, { key: 'profit', label: 'Gross profit', type: 'aed', total: true } as Col, { key: 'marginPct', label: 'Margin', type: 'pct' } as Col] : []),
    ...(sales && f.report === 'customers' ? [{ key: 'invoices', label: 'Documents', type: 'num' } as Col, { key: 'lastDate', label: 'Last bought', type: 'date' } as Col] : []),
    ...(stock && f.report !== 'movers' ? [{ key: 'inStock', label: 'In stock', type: 'num', title: 'Items with stock on hand' } as Col, { key: 'stockText', label: 'On hand', noSort: true } as Col] : []),
    ...(stock && f.report === 'stock' ? [{ key: 'belowReorder', label: 'Below reorder', type: 'num' } as Col] : []),
    ...(stock && cost && f.report !== 'movers' ? [{ key: 'value', label: 'Stock value', type: 'aed', total: true } as Col] : []),
    ...(f.report === 'movers' ? [{ key: 'fast', label: 'Fast', type: 'num' } as Col, { key: 'slow', label: 'Slow', type: 'num' } as Col, { key: 'notMoving', label: 'Not moving', type: 'num' } as Col] : []),
  ]
  const groupRows: Row[] = (r?.groups ?? []).map(g => ({ ...g, _id: `${g.customerId ?? ''}|${g.key}`, qtyText: unitsText(g.units), stockText: unitsText(g.stockUnits), net: n(g.net), cost: n(g.cost), profit: n(g.profit), pending: n(g.pending), value: n(g.value) }))

  const itemsOf = (g: SCatGroup) => (r?.items ?? []).filter(i => i.group === g.key && (f.report !== 'customers' || i.customerId === g.customerId))
  const itemCols: Col[] = [
    { key: 'sku', label: 'SKU', sticky: true }, { key: 'name', label: 'Item', wrap: true }, { key: 'category', label: 'Category', wrap: true, defaultHidden: grouping === 'category' || grouping === 'subcategory' }, { key: 'brand', label: 'Brand', defaultHidden: grouping === 'brand' },
    { key: 'familyText', label: 'Family', defaultHidden: grouping === 'family' && f.report !== 'valuation' }, { key: 'valuesText', label: 'Attributes', wrap: true }, { key: 'uom', label: 'Unit' },
    ...(sales ? [{ key: 'qty', label: f.report === 'movers' ? 'Sold' : 'Quantity', type: 'qty', total: true } as Col, { key: 'net', label: 'Net sales', type: 'aed', total: true } as Col] : []),
    ...(sales && f.report !== 'customers' && f.report !== 'movers' ? [{ key: 'invoices', label: 'Documents', type: 'num', defaultHidden: f.report !== 'sales' } as Col] : []),
    ...(sales && cost && f.report !== 'stock' && f.report !== 'valuation' ? [{ key: 'pending', label: 'Not yet delivered', type: 'aed', total: true, defaultHidden: f.report !== 'profit' } as Col, { key: 'cost', label: 'Cost of goods', type: 'aed', total: true, defaultHidden: f.report !== 'profit' } as Col, { key: 'profit', label: 'Gross profit', type: 'aed', total: true, defaultHidden: f.report !== 'profit' && f.report !== 'families' } as Col, { key: 'marginPct', label: 'Margin', type: 'pct', defaultHidden: f.report !== 'profit' } as Col] : []),
    ...(stock ? [{ key: 'onHand', label: 'On hand', type: 'qty', total: true } as Col, { key: 'committed', label: 'Committed', type: 'qty', defaultHidden: f.report !== 'stock' } as Col, { key: 'available', label: 'Available', type: 'qty', defaultHidden: f.report !== 'stock' } as Col, { key: 'reorderLevel', label: 'Reorder level', type: 'qty', defaultHidden: f.report !== 'stock' } as Col] : []),
    ...(stock && f.report === 'stock' ? [{ key: 'below', label: 'Below reorder', render: (x: Row) => (x.belowReorder ? <Badge tone="amber">Below</Badge> : ''), value: (x: Row) => (x.belowReorder ? 'Yes' : '') } as Col] : []),
    ...(stock && cost ? [{ key: 'avgCost', label: 'Average cost', type: 'rate', defaultHidden: f.report !== 'valuation' } as Col, { key: 'value', label: 'Stock value', type: 'aed', total: true } as Col] : []),
    ...(f.report === 'movers' ? [{ key: 'perMonth', label: 'Sold a month', type: 'qty' } as Col, { key: 'coverMonths', label: 'Months of stock', type: 'num' } as Col, { key: 'lastSold', label: 'Last sold', type: 'date' } as Col,
      { key: 'movement', label: 'Movement', render: (x: Row) => (x.movement ? <Badge tone={MOVE[x.movement]!.tone}>{MOVE[x.movement]!.label}</Badge> : ''), value: (x: Row) => MOVE[x.movement]?.label ?? '' } as Col] : []),
    ...(f.report === 'customers' ? [{ key: 'lastDate', label: 'Last bought', type: 'date' } as Col] : []),
  ]
  const itemRow = (i: SCatItem): Row => ({ ...i, _id: `${i.customerId ?? ''}|${i.sku}`, _uom: i.uom, familyText: i.family ? `${i.familyName} (${i.family})` : '', valuesText: valuesText(i.values),
    qty: n(i.qty), net: n(i.net), cost: n(i.cost), profit: n(i.profit), pending: n(i.pending), onHand: n(i.onHand), committed: n(i.committed), available: n(i.available), reorderLevel: n(i.reorderLevel), avgCost: n(i.avgCost), value: n(i.value), perMonth: n(i.perMonth) })
  // grouped by item, a group is one item: its row opens the item's documents straight away
  const flat = grouping === 'item' && f.report !== 'customers'
  const itemRows: Row[] = flat ? (r?.items ?? []).map(itemRow) : group ? itemsOf(group).map(itemRow) : []
  const docRows: Row[] = (docs.data?.docs ?? []).map(d => ({ ...d, _id: d.kind + d.id, kindText: d.kind === 'invoice' ? 'Invoice' : 'Credit note', _uom: docs.data!.item.uom, qty: n(d.qty), net: n(d.net), cost: n(d.cost) }))
  const stockRows: Row[] = (docs.data?.stock ?? []).map(s => ({ ...s, _id: s.wh, _uom: docs.data!.item.uom, onHand: n(s.onHand), committed: n(s.committed), available: n(s.available), value: n(s.value) }))

  // ---- what each level prints and exports
  const level = sku ? 'item' : group || flat ? 'items' : 'groups'
  const tbl: { cols: Col[]; rows: Row[] } = level === 'items' ? { cols: itemCols, rows: itemRows } : level === 'item' ? { cols: [], rows: [] } : { cols: groupCols, rows: groupRows }
  const filterText = [def.dated ? `${fmtDate(f.from)} to ${fmtDate(f.to)}` : `Stock as at ${fmtDate(today())}`, def.by ? `by ${BY_LABEL[f.by].toLowerCase()}${f.by === 'category' ? ` (level ${f.level})` : ''}${f.by === 'attribute' ? ` ${f.attr}` : ''}` : '',
    f.catId ? `category ${f.catId === NONE ? 'none' : opts.data?.categories.find(c => c.id === f.catId)?.path ?? ''}` : '', f.brand ? `brand ${f.brand === NONE ? 'none' : f.brand}` : '', f.family ? `family ${f.family === NONE ? 'none' : f.family}` : '',
    f.attrName && f.attrValue ? `${f.attrName} ${f.attrValue === NONE ? 'not set' : f.attrValue}` : '', f.branchId ? `branch ${opts.data?.branches.find(b => b.id === f.branchId)?.name ?? ''}` : '', f.wh ? `warehouse ${opts.data?.warehouses.find(w => w.id === f.wh)?.name ?? ''}` : '',
    group ? `group ${group.customer ? group.customer + ' · ' : ''}${group.label}` : ''].filter(Boolean).join(' · ')
  const cell = (c: Col, x: Row) => { const v = c.value ? c.value(x) : x[c.key]; return v == null ? '' : c.type === 'pct' && typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : c.type === 'aed' && typeof v === 'number' ? v.toFixed(2) : c.type === 'rate' && typeof v === 'number' ? String(rateOut(v)) : String(v) }
  const shown = (cols: Col[]) => cols.filter(c => !c.noCsv && !c.defaultHidden)
  const exportCsv = () => {
    if (!tbl.rows.length) return
    const cols = shown(tbl.cols)
    downloadText(`${def.name.replace(/[^a-z0-9]+/gi, '-')}-${today()}.csv`, [cols.map(c => csvEscape(c.label + (c.type === 'aed' || c.type === 'rate' ? ' (AED)' : ''))).join(','), ...tbl.rows.map(x => cols.map(c => csvEscape(cell(c, x))).join(','))].join('\r\n') + '\r\n')
    toast('ok', `Exported ${def.name} to CSV.`)
  }
  const print = () => {
    if (!tbl.rows.length) return
    const cols = shown(tbl.cols), num = (c: Col) => c.type === 'aed' || c.type === 'rate' || c.type === 'qty' || c.type === 'num' || c.type === 'pct'
    const tot = (c: Col) => (c.total && c.type === 'aed' ? aed(tbl.rows.reduce((t, x) => t + n(x[c.key]), 0)) : '')
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(def.name)}</title><style>${STYLE(docColour(idx.data.company))} .grand td{font-weight:700;border-top:2px solid #111827}</style></head><body>
      ${header(idx.data, [def.name, 'تقارير الفئات والعلامات التجارية'])}<p class="m" style="margin:10px 0">${esc(filterText)} · amounts in base currency, net of VAT</p>
      <table><thead><tr>${cols.map(c => `<th${num(c) ? ' class="n"' : ''}>${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
      ${tbl.rows.map(x => `<tr>${cols.map(c => `<td${num(c) ? ' class="n"' : ''}>${esc(c.type === 'aed' ? aed(n(x[c.key])) : c.type === 'rate' ? fmtRate(n(x[c.key])) : c.type === 'date' ? fmtDate(String(x[c.key] ?? '')) : cell(c, x))}</td>`).join('')}</tr>`).join('')}
      <tr class="grand">${cols.map((c, i) => `<td${num(c) ? ' class="n"' : ''}>${i === 0 ? 'Total' : esc(tot(c))}</td>`).join('')}</tr></tbody></table>
      ${r ? `<p class="note">${esc(r.notes.join(' '))}</p>` : ''}<div class="foot">${footHtml(idx.data.company.docFooter)} · Prepared in PROfix · printed ${fmtDate(today())}${PRINT_TAGLINE}</div></body></html>`, 'report')
  }
  const exportOk = can('reports', 'export')
  // one Export button (9 Dec rule): the report's own CSV sits in the Export menu with Excel, PDF and HTML
  const exportBtn = usePageExport({ own: { csv: exportCsv }, allow: exportOk && tbl.rows.length > 0, onBar, testid: 'cr-export', print: tbl.rows.length ? print : undefined })

  const o = opts.data
  const whs = (o?.warehouses ?? []).filter(w => !f.branchId || w.branchId === f.branchId)
  const attrVals = o?.attributes.find(a => a.name === f.attrName)?.values ?? []
  const t = r?.totals
  return (
    <div className="report cat-reports" data-testid="cat-reports">
      <PageHeader title="Category & Brand Reports" subtitle={<span className="muted">Sales, profit and stock by category, brand, product family or attribute. Click a group to see its items, and an item to see the documents behind it.</span>}
        actions={<>
          {exportBtn}
          <Btn icon={<Printer size={16} />} onClick={print} disabled={!tbl.rows.length} data-testid="cr-print">Print or PDF</Btn>
        </>} />
      {opts.err && <EmptyState art="lock" title="Not for your role">{opts.err}</EmptyState>}
      {o && <div className={cx('rb', side.off && 'rb-side-off')}>
        <SlideSide s={side} stack={1000} label="Reports" away="Slide the report list away" back="Slide the report list back" testid="cr-list"><aside className="rb-side card" aria-label={tAttr('Reports')}>
          <div className="rb-block"><div className="rb-head"><b>Reports</b></div>
            <div role="radiogroup" aria-label={tAttr('Reports')}><ul className="sr-list">
              {allowed.map(x => <li key={x.id}><label className={cx('check', x.id === f.report && 'on')} title={x.what}>
                <input type="radio" name="cr-report" checked={x.id === f.report} onChange={() => set({ report: x.id, by: defaultBy(x.id) })} data-testid={`cr-${x.id}`} /> {x.name}</label></li>)}
            </ul></div></div>
          <p className="small muted">{def.what}</p>
        </aside></SlideSide>
        <section className="rb-main">
          <SlideBar testid="cr-filters"><div className="card sr-filters" data-testid="cr-filters">
            {def.dated && <>
              <label className="field"><span className="field-label">From</span><input type="date" value={f.from} max={f.to} onChange={e => set({ from: e.target.value || firstOfYear() })} data-testid="cr-from" /></label>
              <label className="field"><span className="field-label">To</span><input type="date" value={f.to} min={f.from} onChange={e => set({ to: e.target.value || today() })} data-testid="cr-to" /></label>
              <DateSlicer from={f.from} to={f.to} onChange={(a, b) => set({ from: a, to: b })} />
            </>}
            {def.by && <label className="field"><span className="field-label">Group by</span>
              <select value={f.by} onChange={e => set({ by: e.target.value as CatDimension, attr: e.target.value === 'attribute' ? f.attr || o.attributes[0]?.name || '' : f.attr })} data-testid="cr-by">
                {(Object.keys(BY_LABEL) as CatDimension[]).filter(k => k !== 'attribute' || o.attributes.length).map(k => <option key={k} value={k}>{BY_LABEL[k]}</option>)}</select></label>}
            {def.by && f.by === 'category' && o.maxDepth > 1 && <label className="field"><span className="field-label">Level</span>
              <select value={f.level} onChange={e => set({ level: Number(e.target.value) })} data-testid="cr-level">{Array.from({ length: o.maxDepth }, (_, i) => <option key={i} value={i + 1}>{i === 0 ? 'Top level' : `Level ${i + 1}`}</option>)}</select></label>}
            {def.by && f.by === 'attribute' && <label className="field"><span className="field-label">Attribute</span>
              <select value={f.attr} onChange={e => set({ attr: e.target.value })} data-testid="cr-attr">{o.attributes.map(a => <option key={a.name}>{a.name}</option>)}</select></label>}
            <label className="field"><span className="field-label">Category</span>
              <select value={f.catId} onChange={e => set({ catId: e.target.value })} data-testid="cr-category"><option value="">{tx('All categories')}</option>
                {o.categories.map(c => <option key={c.id} value={c.id}>{'  '.repeat(c.depth - 1)}{c.path.split(' › ').at(-1)}{c.active ? '' : ' (off)'}</option>)}<option value={NONE}>No category</option></select></label>
            <label className="field"><span className="field-label">Brand</span>
              <select value={f.brand} onChange={e => set({ brand: e.target.value })} data-testid="cr-brand"><option value="">{tx('All brands')}</option>{o.brands.map(b => <option key={b}>{b}</option>)}<option value={NONE}>No brand</option></select></label>
            <label className="field"><span className="field-label">Product family</span>
              <WrapSelect value={f.family} onChange={e => set({ family: e.target.value })} data-testid="cr-family" data-rec-kind="item"><option value="">{tx('All items')}</option>{o.families.map(x => <option key={x.sku} value={x.sku}>{x.name} ({x.sku})</option>)}<option value={NONE}>Not in a family</option></WrapSelect></label>
            {o.attributes.length > 0 && <>
              <label className="field"><span className="field-label">Attribute</span>
                <select value={f.attrName} onChange={e => set({ attrName: e.target.value, attrValue: '' })} data-testid="cr-attr-name"><option value="">{tx('Any')}</option>{o.attributes.map(a => <option key={a.name}>{a.name}</option>)}</select></label>
              {f.attrName && <label className="field"><span className="field-label">{f.attrName}</span>
                <select value={f.attrValue} onChange={e => set({ attrValue: e.target.value })} data-testid="cr-attr-value"><option value="">{tx('Any value')}</option>{attrVals.map(v => <option key={v}>{v}</option>)}<option value={NONE}>Not set</option></select></label>}
            </>}
            {o.branches.length > 1 && <label className="field"><span className="field-label">Branch</span>
              <select value={f.branchId} onChange={e => set({ branchId: e.target.value, wh: '' })} data-testid="cr-branch"><option value="">{tx('All my branches')}</option>{o.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
            <label className="field"><span className="field-label">Warehouse</span>
              <select value={f.wh} onChange={e => set({ wh: e.target.value })} data-testid="cr-wh"><option value="">{tx('All warehouses')}</option>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
            {f.report === 'movers' && <label className="field"><span className="field-label">Fast movers make up</span>
              <select value={f.fast} onChange={e => set({ fast: Number(e.target.value) })} data-testid="cr-fast">{[50, 60, 70, 80, 90].map(v => <option key={v} value={v}>{v}% of sales</option>)}</select></label>}
            {(f.catId || f.brand || f.family || f.attrName || f.branchId || f.wh) && <Btn variant="link" onClick={() => set({ catId: '', brand: '', family: '', attrName: '', attrValue: '', branchId: '', wh: '' })} data-testid="cr-clear">Clear filters</Btn>}
          </div></SlideBar>

          {t && <div className="kpis kpis-4" data-testid="cr-kpis">
            {sales && <Kpi label="Net sales" value={fmtAEDShort(n(t.net))} sub={`${plural(t.invoices ?? 0, 'document')} · ${plural(t.customers ?? 0, 'customer')}`} icon={<BarChart3 size={18} />} testid="cr-kpi-net" />}
            {sales && <Kpi label="Quantity sold" value={t.units?.length === 1 ? `${fmtQty(n(t.units[0]!.qty))} ${t.units[0]!.uom}` : t.units?.length ? unitsText(t.units) : '0'} sub={t.units && t.units.length > 1 ? 'Each unit kept apart, never added together' : 'Added only within one unit'} tone="blue" icon={<Boxes size={18} />} testid="cr-kpi-qty" />}
            {sales && cost && f.report !== 'customers' && <Kpi label="Gross profit" value={fmtAEDShort(n(t.profit))} sub={t.marginPct != null ? `Margin ${(t.marginPct * 100).toFixed(1)}%` : 'No delivered sales'} tone="green" icon={<TrendingUp size={18} />} testid="cr-kpi-profit" />}
            {stock && <Kpi label="On hand" value={t.stockUnits?.length === 1 ? `${fmtQty(n(t.stockUnits[0]!.qty))} ${t.stockUnits[0]!.uom}` : t.stockUnits?.length ? unitsText(t.stockUnits) : '0'} sub={`${plural(t.inStock ?? 0, 'item')} in stock${t.stockUnits && t.stockUnits.length > 1 ? ', units kept apart' : ''}`} tone="navy" icon={<Layers size={18} />} testid="cr-kpi-stock" />}
            {stock && cost && <Kpi label="Stock value" value={fmtAEDShort(n(t.value))} sub="At average cost" tone="teal" icon={<Layers size={18} />} testid="cr-kpi-value" />}
            {f.report === 'movers' && <Kpi label="Fast · slow · not moving" value={`${t.fast ?? 0} · ${t.slow ?? 0} · ${t.notMoving ?? 0}`} sub={`Fast movers make up ${f.fast}% of sales`} tone="amber" icon={<TrendingUp size={18} />} testid="cr-kpi-moves" />}
            {f.report === 'customers' && <Kpi label="Customers" value={String(t.customers ?? 0)} sub={`${r!.groups.length} customer and group rows`} tone="blue" icon={<Users size={18} />} testid="cr-kpi-customers" />}
          </div>}

          <nav className="chips cr-trail" aria-label={tAttr('Drill-down')} data-testid="cr-trail">
            <button type="button" className={cx('chip', level === 'groups' && 'on')} onClick={() => { setGroup(null); setSku(null) }} data-testid="cr-trail-all">{flat ? 'All items' : (f.report === 'customers' ? 'All customers' : ALL_LABEL[grouping])}</button>
            {group && <><ChevronRight size={14} aria-hidden /><button type="button" className={cx('chip', level === 'items' && 'on')} onClick={() => setSku(null)} data-testid="cr-trail-group">{group.customer ? `${group.customer} · ` : ''}{group.label}</button></>}
            {sku && <><ChevronRight size={14} aria-hidden /><span className="chip on" data-testid="cr-trail-item">{sku.name} ({sku.sku})</span></>}
            <span className="chips-count" data-testid="cr-count">{rep.busy ? 'Reading…' : level === 'groups' ? `${groupRows.length} ${groupRows.length === 1 ? 'group' : 'groups'} · ${t?.items ?? 0} items` : level === 'items' ? `${itemRows.length} items` : ''}</span>
          </nav>
          {rep.err && <p className="field-error" data-testid="cr-error">{rep.err}</p>}

          {level !== 'item' && <div className="card table-card" data-testid="cr-table">
            <DataTable tools caption={def.name} cols={level === 'items' ? withPictureCol(itemCols, itemRows, picsShown) : groupCols} rows={tbl.rows}
              onRowClick={x => { if (level === 'groups') { const g = (r?.groups ?? []).find(y => `${y.customerId ?? ''}|${y.key}` === x._id); if (g) setGroup(g) } else { const i = (r?.items ?? []).find(y => `${y.customerId ?? ''}|${y.sku}` === x._id); if (i) setSku(i) } }}
              empty={<EmptyState title={rep.busy ? 'Reading the report…' : 'Nothing to show'}>{rep.busy ? '' : def.dated ? 'Nothing was sold or is in stock for this choice. Widen the dates or clear a filter.' : 'No item is in stock for this choice. Clear a filter.'}</EmptyState>} />
          </div>}

          {level === 'item' && sku && <div data-testid="cr-item">
            <Section title={`${sku.name} (${sku.sku})`} actions={<Btn size="sm" onClick={() => openDrawer({ kind: 'item', sku: sku.sku })} data-testid="cr-open-item">Open item</Btn>}>
              <p className="small muted">{[sku.category, sku.brand, sku.family ? `${sku.familyName} (${sku.family})` : '', valuesText(sku.values), `Unit ${sku.uom}`].filter(Boolean).join(' · ')}</p>
              {docs.err && <p className="field-error">{docs.err}</p>}
            </Section>
            {docs.data?.may.sales && def.dated && <Section title={`Sales and returns, ${fmtDate(docs.data.from)} to ${fmtDate(docs.data.to)}${sku.customer ? ` · ${sku.customer}` : ''}`}>
              <div className="card table-card" data-testid="cr-docs"><DataTable rows={docRows} onRowClick={x => openDrawer(x.kind === 'invoice' ? { kind: 'invoice', id: String(x.id) } : { kind: 'srn', id: String(x.id) })}
                empty={<EmptyState title="No documents">Nothing was sold or returned in the period.</EmptyState>}
                cols={[{ key: 'docNo', label: 'Document', sticky: true }, { key: 'kindText', label: 'Type' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'branch', label: 'Branch' },
                  { key: 'qty', label: 'Quantity', type: 'qty', total: true }, { key: 'net', label: 'Net', type: 'aed', total: true }, ...(docs.data.may.cost ? [{ key: 'cost', label: 'Cost of goods', type: 'aed', total: true } as Col] : [])]} /></div>
            </Section>}
            {docs.data?.may.stock && <Section title="Stock today">
              <div className="card table-card" data-testid="cr-item-stock"><DataTable phoneStack rows={stockRows} empty={<EmptyState title="No stock">None on hand in your warehouses.</EmptyState>}
                cols={[{ key: 'whName', label: 'Warehouse', sticky: true }, { key: 'branch', label: 'Branch' }, { key: 'onHand', label: 'On hand', type: 'qty', total: true }, { key: 'committed', label: 'Committed', type: 'qty', total: true }, { key: 'available', label: 'Available', type: 'qty', total: true, totalFn: rs => stockTotal(rs.map(x => ({ onHand: Number(x.onHand) || 0, committed: Number(x.committed) || 0 }))).available, totalByUnit: true },
                  ...(docs.data.may.cost ? [{ key: 'value', label: 'Value', type: 'aed', total: true } as Col] : [])]} /></div>
            </Section>}
            <Btn variant="link" onClick={() => setSku(null)} data-testid="cr-back-items">Back to {flat ? 'all items' : group?.label ?? 'the items'}</Btn>
          </div>}

          {r && <div className="small muted cr-notes" data-testid="cr-notes">{r.notes.map(x => <p key={x}>{x}</p>)}</div>}
        </section>
      </div>}
    </div>
  )
}
