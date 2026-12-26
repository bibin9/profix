/* Sales Reports: every sales report on one screen, the way the old ERP lists them.
   Pick a report on the left, Detailed or Summary, dates and filters at the top. */
import { PrintBrand } from '../components/PrintBrand'
import { useMemo, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { FieldLabel } from '../components/FieldHelp'
import { filterHelp } from '../lib/help/fields'
import { Printer, Wand2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { tCount, t as tAria } from '../lib/i18n'
import { DataTable, toCsv } from '../components/DataTable'
import { usePicturesShown, withPictureCol } from '../components/ItemPicture'
import { Btn, PageHeader } from '../components/ui'
import { SlideBar, SlideSide, useSlide } from '../components/Slide'
import { cx, downloadText, today } from '../lib/util'
import { downloadBytes } from '../lib/xlsx'
import { MONTHS, builderLink, runSpec, sourceById } from './reportBuilder'
import { outTable, tableXlsx } from './outTable'
import { SALES_REPORTS, salesSpec, type SalesFilters } from './salesReportRows'
import { usePageExport } from '../lib/exportActions'
import { ReportViz } from './rx/ReportViz'
import { RxEmpty } from './rx/RxEmpty'
import { useOnReportBar } from '../lib/exportActions'

const AREAS = ['Sales', 'Targets, areas and customers', 'Profit and analysis', 'Month wise'] as const
const firstOfYear = () => today().slice(0, 4) + '-01-01'

export function SalesReportsPage() {
  const { idx, openDrawer, toast, can } = useApp()
  const [id, setId] = useState('all')
  const side = useSlide('profix.salesReports.list')
  const [f, setF] = useState<SalesFilters>(() => ({ from: firstOfYear(), to: today(), code: '', detail: false }))
  const def = SALES_REPORTS.find(r => r.id === id)!
  const spec = useMemo(() => salesSpec(def, f), [def, f])
  const out = useMemo(() => runSpec(idx, spec), [idx, spec])
  const table = outTable(out, spec)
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
      <input list={`sr-${k}`} value={String(f[k] ?? '')} onChange={e => set({ [k]: e.target.value })} data-testid={`sr-${k}`} placeholder="All" />
      <datalist id={`sr-${k}`}>{opts(field).map(o => <option key={o} value={o} />)}</datalist></label>)

  return (
    <div className="report sales-reports">
      <PageHeader title="Sales Reports" subtitle={<span className="muted">Every sales report in one place. Pick one, choose Detailed or Summary, then filter.</span>}
        actions={<>
          {exportBtn}
          <Btn icon={<Printer size={16} />} onClick={() => window.print()}>Print</Btn>
          <Btn icon={<Wand2 size={16} />} onClick={() => builderLink(spec)} data-testid="sr-builder">Customise</Btn>
        </>} />
      <div className="print-header">
        <PrintBrand>{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfix</PrintBrand>
        <h1>{def.name}</h1><div>{period}</div>
      </div>
      <div className={cx('rb', side.off && 'rb-side-off')}>
        <SlideSide s={side} stack={1000} label="Reports" away="Slide the report list away" back="Slide the report list back" testid="sr-list"><aside className="rb-side card" aria-label={tAria('Reports')}>
          {AREAS.map(a => (
            <div key={a} className="rb-block">
              <div className="rb-head"><b>{a}</b></div>
              <div role="radiogroup" aria-label={a}><ul className="sr-list">
                {SALES_REPORTS.filter(r => r.area === a).map(r => (
                  <li key={r.id}><label className={cx('check', r.id === id && 'on')} title={r.what}>
                    <input type="radio" name="sr-report" checked={r.id === id} onChange={() => setId(r.id)} data-testid={`sr-${r.id}`} /> {r.name}</label></li>))}
              </ul></div>
            </div>))}
        </aside></SlideSide>
        <section className="rb-main">
          <SlideBar testid="sr-filters"><div className="card sr-filters" data-testid="sr-filters">
            {!def.fixed && def.spec.groupBy && <div className="sr-layout" role="radiogroup" aria-label={tAria('Layout')}>
              <label className="check"><input type="radio" name="sr-layout" checked={!f.detail} onChange={() => set({ detail: false })} data-testid="sr-summary" /> Summary</label>
              <label className="check"><input type="radio" name="sr-layout" checked={!!f.detail} onChange={() => set({ detail: true })} data-testid="sr-detailed" /> Detailed</label>
            </div>}
            {monthWise ? <>
              <label className="field"><FieldLabel text="From year" />
                <select value={f.fromYear ?? ''} onChange={e => set({ fromYear: Number(e.target.value) || undefined })} data-testid="sr-from-year"><option value="">{tAria('Any')}</option>{years.map(y => <option key={y}>{y}</option>)}</select></label>
              <label className="field"><FieldLabel text="To year" />
                <select value={f.toYear ?? ''} onChange={e => set({ toYear: Number(e.target.value) || undefined })} data-testid="sr-to-year"><option value="">{tAria('Any')}</option>{years.map(y => <option key={y}>{y}</option>)}</select></label>
              <div className="rb-months sr-months" role="group" aria-label={tAria('Months')}>{MONTHS.map((m, i) => {
                const on = !f.months?.length || f.months.includes(i + 1)
                return <label key={m} className="check"><input type="checkbox" checked={on} onChange={() => { const cur = f.months?.length ? f.months : MONTHS.map((_, j) => j + 1); const n = on ? cur.filter(x => x !== i + 1) : [...cur, i + 1].sort((a, b) => a - b); set({ months: n.length === 12 ? [] : n }) }} data-testid={`sr-month-${i + 1}`} /> {m}</label>
              })}</div>
            </> : <>
              <label className="field"><FieldLabel text="From" /><input type="date" value={f.from ?? ''} onChange={e => set({ from: e.target.value || undefined })} data-testid="sr-from" /></label>
              <label className="field"><FieldLabel text="To" /><input type="date" value={f.to ?? ''} onChange={e => set({ to: e.target.value || undefined })} data-testid="sr-to" /></label>
              <DateSlicer from={f.from ?? ''} to={f.to ?? ''} onChange={(a, b) => set({ from: a || undefined, to: b || undefined })} />
            </>}
            {isSales && <label className="field"><FieldLabel text="Transaction code" />
              <select value={f.code ?? ''} onChange={e => set({ code: e.target.value as SalesFilters['code'] })} data-testid="sr-code"><option value="">{tAria('All')}</option><option value="POS">POS (till)</option><option value="SI">SI (direct invoice)</option></select></label>}
            {isTargets ? text('salesman', 'Salesman', 'salesman') : <>{text('docNo', 'Doc no', isSales ? 'invoice' : 'no')}
            {text('customer', 'Customer name', 'customer')}</>}
            {isSales && <>{text('salesman', 'Salesman', 'salesman')}{text('item', 'Item name', 'item')}{text('department', 'Department', 'department')}{text('category', 'Category', 'category')}{text('brand', 'Brand', 'brand')}</>}
          </div></SlideBar>
          <div className="chips"><span className="chip">{def.name}</span><span className="chip">{period}</span>
            <span className="chips-count" data-testid="sr-count">{tCount(out.rows.length, 'line', 'lines')}{out.groups ? ` in ${out.groups.length} groups` : ''}</span></div>
          {!monthWise && <ReportViz rows={out.rows} fields={sourceById(spec.source)?.fields ?? []} dateField={sourceById(spec.source)?.dateField} groupKey={spec.groupBy || undefined} testid="sr-viz" />}
          <div className="card table-card" data-testid="sr-table">
            <DataTable tools cols={withPictureCol(table.cols, table.kind === 'records' || table.kind === 'levels' ? table.rows : [], picsShown)} rows={table.rows} caption={def.name} highlight={table.bold}
              onRowClick={table.kind === 'records' || table.kind === 'levels' ? r => { if (table.clickable(r) && r._open) openDrawer(r._open) } : undefined}
              empty={<RxEmpty title="No sales match" testid="sr-empty" action={<Btn onClick={() => setF(x => ({ from: firstOfYear(), to: today(), code: '', detail: x.detail }))} data-testid="sr-reset">Clear filters</Btn>}>Widen the dates or clear a filter.</RxEmpty>} />
          </div>
          <p className="small muted">{def.what} Customise opens it in the report builder, where you can add columns such as colour, size, substance or customer slab, and save it for the company.</p>
        </section>
      </div>
    </div>
  )
}
