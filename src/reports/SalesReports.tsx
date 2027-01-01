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
import { currencyCode, cx, downloadText, fmtAED, round2, today } from '../lib/util'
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
import { GroupedFields, GroupedNarrow, GroupedTable, groupedFiles, shownFacts, useGrouped } from './grouped/GroupedReport'
import { salesFacts } from './grouped/facts'
import type { Dim, Fact } from './grouped/groupRows'
import { costRestricted } from '../lib/costAccess'
import { SalesProfitBtn, profitViewOf } from '../components/SalesProfitBtn'

// 29 Dec: under the Report Library's own headings, in its order, so a report is found in the same place in both
const LIST = sectionsOf(SALES_REPORTS, () => 'Selling')
/** What a grouped report is narrowed by on top of the boxes every sales report has. */
const MORE: Exclude<Dim, 'month' | 'quarter' | 'year'>[] = ['type', 'dept', 'country', 'branch']
const part = (v: string | undefined, of: string) => !v?.trim() || of.toLowerCase().includes(v.trim().toLowerCase())
/** An invoiced line as the report builder's own record of it, so charts and the list of invoices read both alike. */
const asRow = (f: Fact): Row => ({ _id: f.id, _open: f.open, invoice: f.doc, date: f.date, month: f.date.slice(0, 7), year: f.date.slice(0, 4), transactionCode: f.channel === 'Point of sale' ? 'POS' : 'SI', customer: f.party, customerType: f.partyType, salesman: f.person, branch: f.branch, sku: f.sku, item: f.item,
  brand: f.brand, department: f.itemDept, category: f.category, unit: f.uom, qty: f.qty, discount: f.discount, amount: f.net, vat: f.vat, totalWithVat: round2(f.net + f.vat), cost: f.cost ?? 0, margin: f.cost === null ? 0 : round2(f.net - f.cost), marginPct: f.cost !== null && f.net ? (f.net - f.cost) / f.net : 0 })
const DRILL_SHOWS = ['qty', 'discount', 'amount', 'vat', 'totalWithVat']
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
  // 1 Jan: customer, item and salesman wise are grouped reports, with their amounts side by side and returns taken off
  const grouped = !!def.grouped, g = useGrouped('sales', def.grouped ?? { by: 'party', then: '', split: '', show: 'sum' }), cost = !costRestricted(idx.data)
  const facts = useMemo(() => grouped ? salesFacts(idx).filter(x => (!f.code || (x.channel === 'Point of sale') === (f.code === 'POS')) && part(f.docNo, x.doc) && part(f.customer, x.party) && part(f.salesman, x.person) && part(f.item, x.item) && part(f.department, x.itemDept) && part(f.category, x.category) && part(f.brand, x.brand)) : [], [idx, grouped, f])
  const shown = shownFacts(facts, g, f.from, f.to)
  const books = useMemo(() => idx.data.invoices.reduce((a, i) => i.date < a ? i.date : a, today()).slice(0, 4) + '-01-01', [idx])
  const pick = (next: string) => {
    const d = SALES_REPORTS.find(r => r.id === next)!
    if (d.grouped) { g.put(d.grouped); g.clear() }
    // the yearly summary opens on every year; the others keep the dates that were set
    setF(x => d.allYears && x.from === firstOfYear() ? { ...x, from: books } : def.allYears && !d.allYears && x.from === books ? { ...x, from: firstOfYear() } : x)
    setId(next)
  }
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
  const files = grouped ? groupedFiles(tr(def.name), file, [`${idx.data.company.legalName} · ${tr(def.name)}`, period, `Printed ${today()} · Values in ${currencyCode()}`], shown, g, cost) : null
  const xlsx = () => { if (files) { files.excel(); toast('ok', `Exported ${def.name} to Excel.`); return }
     downloadBytes(`${file}.xlsx`, tableXlsx(def.name, [`${idx.data.company.legalName} · ${def.name}${def.fixed || !spec.groupBy ? '' : f.detail ? ' (Detailed)' : ' (Summary)'}`, period, `Printed ${today()} · Values in AED`], table)); toast('ok', `Exported ${def.name} to Excel.`) }
  const csv = () => { if (files) { files.csv(); toast('ok', `Exported ${def.name} to CSV.`); return }
     downloadText(`${file}.csv`, toCsv(table.cols, table.rows)); toast('ok', `Exported ${def.name} to CSV.`) }
  const exportBtn = usePageExport({ own: (grouped ? shown.length : table.rows.length) ? { excel: xlsx, csv } : {}, allow: can('reports', 'export'), onBar: useOnReportBar(), testid: 'sr-export' })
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
                    <input type="radio" name="sr-report" checked={r.id === id} onChange={() => { pick(r.id); side.picked() }} data-testid={`sr-${r.id}`} /> {tr(r.name)}</label></li>))}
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
              <DateSlicer from={f.from ?? ''} to={f.to ?? ''} onChange={(a, b) => set({ from: a || undefined, to: b || undefined })} />{grouped && <GroupedFields g={g} />}<FiltersBtn />
            </>}
            {!def.fixed && !grouped && def.spec.groupBy && <div className="sr-layout" data-rf={f.detail ? 1 : 0} role="radiogroup" aria-label={tAria('Layout')}>
              <label className="check"><input type="radio" name="sr-layout" checked={!f.detail} onChange={() => set({ detail: false })} data-testid="sr-summary" /> {tr('Summary')}</label>
              <label className="check"><input type="radio" name="sr-layout" checked={!!f.detail} onChange={() => set({ detail: true })} data-testid="sr-detailed" /> {tr('Detailed')}</label>
            </div>}
            {isSales && <label className="field"><FieldLabel text="Transaction code" />
              <select value={f.code ?? ''} onChange={e => set({ code: e.target.value as SalesFilters['code'] })} data-testid="sr-code"><option value="">{tAria('All')}</option><option value="POS">{tAria('POS (till)')}</option><option value="SI">{tAria('SI (direct invoice)')}</option></select></label>}
            {isTargets ? text('salesman', 'Salesman', 'salesman') : <>{text('docNo', 'Doc no', isSales ? 'invoice' : 'no')}
            {text('customer', 'Customer name', 'customer')}</>}
            {isSales && <>{text('salesman', 'Salesman', 'salesman')}{text('item', 'Item name', 'item')}{text('department', 'Department', 'department')}{text('category', 'Category', 'category')}{text('brand', 'Brand', 'brand')}</>}
            {grouped && <GroupedNarrow g={g} facts={facts} dims={MORE} />}
          </div></ReportFilters>
          {src.newest && <NewestNote list={src.newest} held={new Set(out.rows.map(r => r._open?.id)).size} />}
          <div className="chips"><span className="chip">{tr(def.name)}</span><span className="chip">{period}</span>
            <span className="chips-count" data-testid="sr-count">{grouped ? tCount(shown.length, 'line', 'lines') : countLine(tCount(out.rows.length, 'line', 'lines'), out.groups?.length)}</span>
            {main && (grouped ? shown : out.rows).length > 0 && <button type="button" className="link small drill-total" onClick={() => setDrill(grouped ? { title: def.name, rows: shown.map(asRow) } : drillOf(out, null, def.name, src.dateField))} title={tAria('See the documents behind this total')} data-testid="sr-total">{tAria('Total')} {tAria(main.label)}: <b>{fmtAED(grouped ? round2(shown.reduce((a, x) => a + x.net, 0)) : out.totals[main.key] ?? 0)}</b></button>}</div>
          {!monthWise && <ReportViz rows={grouped ? shown.map(asRow) : out.rows} fields={sourceFor(idx, spec.source)?.fields ?? []} dateField={sourceFor(idx, spec.source)?.dateField} groupKey={spec.groupBy || undefined} testid="sr-viz" />}
          {grouped ? <div data-testid="sr-table"><GroupedTable g={g} facts={shown} cost={cost} name={def.name} drill={{ src, row: asRow, show: cost ? [...DRILL_SHOWS, 'margin'] : DRILL_SHOWS }} onClear={() => { g.clear(); setF({ from: def.allYears ? books : firstOfYear(), to: today(), code: '', detail: false }) }} /></div> : <div className="card table-card" data-testid="sr-table">
            <DataTable tools cols={withPictureCol(table.cols, table.kind === 'records' || table.kind === 'levels' ? table.rows : [], picsShown)} rows={table.rows} caption={def.name} highlight={table.bold}
              onRowClick={r => { if (opens(r)) { const d = drillOf(out, r, def.name, src.dateField), one = soleDoc(d); if (one) openDrawer(one); else setDrill(d) } else if (table.clickable(r) && r._open) openDrawer(r._open) }}
              empty={<RxEmpty title="No sales match" testid="sr-empty" action={<Btn onClick={() => setF(x => ({ from: firstOfYear(), to: today(), code: '', detail: x.detail }))} data-testid="sr-reset">Clear filters</Btn>}>{tr('Widen the dates or clear a filter.')}</RxEmpty>} />
          </div>}
          {!grouped && table.rows.some(opens) && <p className="small muted" data-testid="sr-drill-hint">{tAria('Click a line, or the total above, to see the invoices behind it.')}</p>}
          <p className="small muted">{grouped && shown.length > 0 && <span data-testid="sr-drill-hint">{tAria('Click a line, or the total above, to see the invoices behind it.')} {tr('Returns are taken off. Gross profit counts only what has been costed.')} </span>}{tr(def.what)} {tr('Customise opens it in the report builder, where you can add columns such as colour, size, substance or customer slab, and save it for the company.')}</p>
        </section>
      </div>
      {drill && <DrillPanel of={drill} src={src} show={grouped ? DRILL_SHOWS : table.kind === 'pivot' ? [def.spec.pivot!.measure] : spec.columns} onClose={() => setDrill(null)} />}
    </div>
  )
}
