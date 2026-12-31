/* Sales Reports: every sales report on one screen, the way the old ERP lists them.
   Pick a report on the left, Detailed or Summary, dates and filters at the top. */
import { NameInput } from '../components/NameInput'
import { PrintBrand } from '../components/PrintBrand'
import { useMemo, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { FieldLabel } from '../components/FieldHelp'
import { filterHelp } from '../lib/help/fields'
import { Wand2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { getLang, tCount, t as tAria, t as tr } from '../lib/i18n'
import { NewestNote } from '../components/NewestNote'
import { DataTable, toCsv, type Row } from '../components/DataTable'
import { usePicturesShown, withPictureCol } from '../components/ItemPicture'
import { Btn, PageHeader } from '../components/ui'
import { SlideSide } from '../components/Slide'
import { FiltersBtn, ReportFilters, useReportList } from '../components/ReportFilters'
import { cx, downloadText, fmtAED, today } from '../lib/util'
import { downloadBytes } from '../lib/xlsx'
import { MONTHS, builderLink, runSpec, sourceFor } from './reportBuilder'
import { DrillPanel, drillOf, soleDoc, type Drill } from './DrillPanel'
import { sectionsOf } from './mis/catalog'
import { countLine, outTable, tableXlsx } from './outTable'
import { SALES_REPORTS, salesSpec, type SalesFilters } from './salesReportRows'
import { usePageExport } from '../lib/exportActions'
import { ReportViz } from './rx/ReportViz'
import { RxEmpty } from './rx/RxEmpty'
import { useOnReportBar } from '../lib/exportActions'
import { SalesProfitBtn, profitViewOf } from '../components/SalesProfitBtn'

// 29 Dec: under the Report Library's own headings, in its order, so a report is found in the same place in both
const LIST = sectionsOf(SALES_REPORTS, () => 'Selling')
const firstOfYear = () => today().slice(0, 4) + '-01-01'

export function SalesReportsPage() {
  const { idx, openDrawer, toast, can } = useApp()
  const [id, setId] = useState('all')
  const side = useReportList()
  const [f, setF] = useState<SalesFilters>(() => ({ from: firstOfYear(), to: today(), code: '', detail: false }))
  const def = SALES_REPORTS.find(r => r.id === id)!
  const spec = useMemo(() => salesSpec(def, f), [def, f])
  const lang = getLang()
  const out = useMemo(() => runSpec(idx, spec), [idx, spec, lang])
  const table = outTable(out, spec)
  const src = sourceFor(idx, spec.source)!
  // 29 Dec: from a total to the invoices behind it
  const [drill, setDrill] = useState<Drill | null>(null)
  const main = out.sumFields.find(x => x.key === 'amount' || x.key === 'net' || x.key === 'value')
  const opens = (r: Row) => !!r._path || table.kind === 'groups' || table.kind === 'pivot'
  // BR-60, BR-61: a picture beside each item line when the administrator has switched pictures on (none on group rows)
  const picsShown = usePicturesShown()
  const set = (p: Partial<SalesFilters>) => setF(x => ({ ...x, ...p }))
  const monthWise = !!def.spec.pivot
  const isSales = def.spec.source === 'sales-items', isTargets = def.spec.source === 'salesman-targets'
  const years = useMemo(() => [...new Set(idx.data.invoices.map(i => Number(i.date.slice(0, 4))))].sort(), [idx])
  const opts = (k: string) => [...new Set(runSpec(idx, { ...spec, conds: [], groupBy: '', thenBy: [], pivot: null, detail: false }).rows.map(r => String(r[k] ?? '')).filter(Boolean))].sort().slice(0, 300)
  const period = monthWise ? `${f.fromYear ?? years[0] ?? ''} to ${f.toYear ?? years.at(-1) ?? ''}${f.months?.length ? ', ' + f.months.map(m => MONTHS[m - 1]).join(' ') : ''}` : `${f.from ?? '…'} to ${f.to ?? '…'}`
  const file = `${def.name.replace(/[^a-z0-9]+/gi, '-')}-${today()}`
  const xlsx = () => { downloadBytes(`${file}.xlsx`, tableXlsx(def.name, [`${idx.data.company.legalName} · ${def.name}${def.fixed || !spec.groupBy ? '' : f.detail ? ' (Detailed)' : ' (Summary)'}`, period, `Printed ${today()} · Values in AED`], table)); toast('ok', `Exported ${def.name} to Excel.`) }
  const csv = () => { downloadText(`${file}.csv`, toCsv(table.cols, table.rows)); toast('ok', `Exported ${def.name} to CSV.`) }
  const exportBtn = usePageExport({ own: table.rows.length ? { excel: xlsx, csv } : {}, allow: can('reports', 'export'), onBar: useOnReportBar(), testid: 'sr-export' })
  const text = (k: keyof SalesFilters, label: string, field: string) => (
    <label className="field"><FieldLabel text={label} id={`report-filter:${k}`} help={filterHelp(label)} />
      <NameInput list={`sr-${k}`} value={String(f[k] ?? '')} onChange={e => set({ [k]: e.target.value })} data-testid={`sr-${k}`} placeholder="All" />
      <datalist id={`sr-${k}`}>{opts(field).map(o => <option key={o} value={o} />)}</datalist></label>)

  return (
    <div className="report sales-reports">
      <PageHeader title="Sales Reports" subtitle={<span className="muted">{tr('Every sales report in one place. Pick one, choose Detailed or Summary, then filter.')}</span>}
        actions={<>
          <SalesProfitBtn view={profitViewOf(spec.groupBy)} from={f.from} to={f.to} />
          {exportBtn}
          <Btn icon={<Wand2 size={16} />} onClick={() => builderLink(spec)} data-testid="sr-builder">Customise</Btn>
        </>} />
      <div className="print-header">
        <PrintBrand>{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfix</PrintBrand>
        <h1>{tr(def.name)}</h1><div>{period}</div>
      </div>
      <div className={cx('rb', side.off && 'list-away')}>
        <SlideSide s={side} stack={1000} label="Reports" away="Slide the report list away" back="Slide the report list back" testid="sr-list" bare><aside className="rb-side card" aria-label={tAria('Reports')}>
          {LIST.map(({ subject: a, entries }) => (
            <div key={a} className="rb-block" data-testid="sr-group">
              <div className="rb-head"><b>{tAria(a)}</b></div>
              <div role="radiogroup" aria-label={tAria(a)}><ul className="sr-list">
                {entries.map(r => (
                  <li key={r.id}><label className={cx('check', r.id === id && 'on')} title={tr(r.what)}>
                    <input type="radio" name="sr-report" checked={r.id === id} onChange={() => { setId(r.id); side.picked() }} data-testid={`sr-${r.id}`} /> {tr(r.name)}</label></li>))}
              </ul></div>
            </div>))}
        </aside></SlideSide>
        <section className="rb-main">
          <ReportFilters testid="sr-bar" side={side} sideTestid="sr-list"><div className="card sr-filters" data-testid="sr-filters">
            {monthWise ? <>
              <label className="field"><FieldLabel text="From year" />
                <select value={f.fromYear ?? ''} onChange={e => set({ fromYear: Number(e.target.value) || undefined })} data-testid="sr-from-year"><option value="">{tAria('Any')}</option>{years.map(y => <option key={y}>{y}</option>)}</select></label>
              <label className="field"><FieldLabel text="To year" />
                <select value={f.toYear ?? ''} onChange={e => set({ toYear: Number(e.target.value) || undefined })} data-testid="sr-to-year"><option value="">{tAria('Any')}</option>{years.map(y => <option key={y}>{y}</option>)}</select></label>
              <FiltersBtn />
              <div className="rb-months sr-months" data-rf={f.months?.length ? 1 : 0} role="group" aria-label={tAria('Months')}>{MONTHS.map((m, i) => {
                const on = !f.months?.length || f.months.includes(i + 1)
                return <label key={m} className="check"><input type="checkbox" checked={on} onChange={() => { const cur = f.months?.length ? f.months : MONTHS.map((_, j) => j + 1); const n = on ? cur.filter(x => x !== i + 1) : [...cur, i + 1].sort((a, b) => a - b); set({ months: n.length === 12 ? [] : n }) }} data-testid={`sr-month-${i + 1}`} /> {m}</label>
              })}</div>
            </> : <>
              <label className="field"><FieldLabel text="From" /><input type="date" value={f.from ?? ''} onChange={e => set({ from: e.target.value || undefined })} data-testid="sr-from" /></label>
              <label className="field"><FieldLabel text="To" /><input type="date" value={f.to ?? ''} onChange={e => set({ to: e.target.value || undefined })} data-testid="sr-to" /></label>
              <DateSlicer from={f.from ?? ''} to={f.to ?? ''} onChange={(a, b) => set({ from: a || undefined, to: b || undefined })} /><FiltersBtn />
            </>}
            {!def.fixed && def.spec.groupBy && <div className="sr-layout" data-rf={f.detail ? 1 : 0} role="radiogroup" aria-label={tAria('Layout')}>
              <label className="check"><input type="radio" name="sr-layout" checked={!f.detail} onChange={() => set({ detail: false })} data-testid="sr-summary" /> {tr('Summary')}</label>
              <label className="check"><input type="radio" name="sr-layout" checked={!!f.detail} onChange={() => set({ detail: true })} data-testid="sr-detailed" /> {tr('Detailed')}</label>
            </div>}
            {isSales && <label className="field"><FieldLabel text="Transaction code" />
              <select value={f.code ?? ''} onChange={e => set({ code: e.target.value as SalesFilters['code'] })} data-testid="sr-code"><option value="">{tAria('All')}</option><option value="POS">{tAria('POS (till)')}</option><option value="SI">{tAria('SI (direct invoice)')}</option></select></label>}
            {isTargets ? text('salesman', 'Salesman', 'salesman') : <>{text('docNo', 'Doc no', isSales ? 'invoice' : 'no')}
            {text('customer', 'Customer name', 'customer')}</>}
            {isSales && <>{text('salesman', 'Salesman', 'salesman')}{text('item', 'Item name', 'item')}{text('department', 'Department', 'department')}{text('category', 'Category', 'category')}{text('brand', 'Brand', 'brand')}</>}
          </div></ReportFilters>
          {src.newest && <NewestNote list={src.newest} held={new Set(out.rows.map(r => r._open?.id)).size} />}
          <div className="chips"><span className="chip">{tr(def.name)}</span><span className="chip">{period}</span>
            <span className="chips-count" data-testid="sr-count">{countLine(tCount(out.rows.length, 'line', 'lines'), out.groups?.length)}</span>
            {main && out.rows.length > 0 && <button type="button" className="link small drill-total" onClick={() => setDrill(drillOf(out, null, def.name, src.dateField))} title={tAria('See the documents behind this total')} data-testid="sr-total">{tAria('Total')} {tAria(main.label)}: <b>{fmtAED(out.totals[main.key] ?? 0)}</b></button>}</div>
          {!monthWise && <ReportViz rows={out.rows} fields={sourceFor(idx, spec.source)?.fields ?? []} dateField={sourceFor(idx, spec.source)?.dateField} groupKey={spec.groupBy || undefined} testid="sr-viz" />}
          <div className="card table-card" data-testid="sr-table">
            <DataTable tools cols={withPictureCol(table.cols, table.kind === 'records' || table.kind === 'levels' ? table.rows : [], picsShown)} rows={table.rows} caption={def.name} highlight={table.bold}
              onRowClick={r => { if (opens(r)) { const d = drillOf(out, r, def.name, src.dateField), one = soleDoc(d); if (one) openDrawer(one); else setDrill(d) } else if (table.clickable(r) && r._open) openDrawer(r._open) }}
              empty={<RxEmpty title="No sales match" testid="sr-empty" action={<Btn onClick={() => setF(x => ({ from: firstOfYear(), to: today(), code: '', detail: x.detail }))} data-testid="sr-reset">Clear filters</Btn>}>{tr('Widen the dates or clear a filter.')}</RxEmpty>} />
          </div>
          {table.rows.some(opens) && <p className="small muted" data-testid="sr-drill-hint">{tAria('Click a line, or the total above, to see the invoices behind it.')}</p>}
          <p className="small muted">{tr(def.what)} {tr('Customise opens it in the report builder, where you can add columns such as colour, size, substance or customer slab, and save it for the company.')}</p>
        </section>
      </div>
      {drill && <DrillPanel of={drill} src={src} show={table.kind === 'pivot' ? [def.spec.pivot!.measure] : spec.columns} onClose={() => setDrill(null)} />}
    </div>
  )
}
