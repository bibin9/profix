/* 1 Jan, the user's ask ("like group by reports in NetSuite, for main sales and purchase reports"): every purchase report on one
   screen, laid out like Sales Reports. Supplier bills line by line, purchase returns taken off. */
import { HeadEnd } from '../components/HeadEnd'
import { useEffect, useMemo, useState } from 'react'
import { PrintBrand } from '../components/PrintBrand'
import { DateSlicer } from '../components/DateSlicer'
import { FieldLabel } from '../components/FieldHelp'
import { useApp } from '../lib/store'
import { t as tr, t as tAria, tCount } from '../lib/i18n'
import { PageHeader } from '../components/ui'
import { SlideSide } from '../components/Slide'
import { FiltersBtn, ReportFilters, useReportList } from '../components/ReportFilters'
import { currencyCode, cx, fmtAED, round2, today } from '../lib/util'
import { usePageExport, useOnReportBar } from '../lib/exportActions'
import { useReading } from '../lib/useReading'
import { SERVER, purchaseLinesOnServer, type SPurchaseLine } from '../lib/server'
import { ReportViz } from './rx/ReportViz'
import { DrillPanel, type Drill } from './DrillPanel'
import type { Field, Row, Source } from './reportBuilder'
import { GroupedFields, GroupedNarrow, GroupedTable, groupedFiles, shownFacts, useGrouped } from './grouped/GroupedReport'
import { demoPurchases, purchaseFacts } from './grouped/facts'
import type { Dim, Fact, Layout, Pick1 } from './grouped/groupRows'

export interface PurchaseReportDef { id: string; name: string; what: string; layout: Layout; allYears?: boolean }
export const PURCHASE_REPORTS: PurchaseReportDef[] = [
  { id: 'supplier', name: 'Supplier Wise', what: 'Purchases per supplier.', layout: { by: 'party', then: '', split: '', show: 'line' } },
  { id: 'supplier-summary', name: 'Purchases by Supplier Summary', what: 'Each supplier with their category and country, and the net purchases of every year side by side.', layout: { by: 'party', then: '', split: 'year', show: 'sum' }, allYears: true },
  { id: 'item', name: 'Item Wise', what: 'Quantity and value bought per item, under its category.', layout: { by: 'category', then: 'item', split: 'branch', show: 'line' } },
  { id: 'buyer', name: 'Buyer Wise', what: 'What each buyer bought, by supplier.', layout: { by: 'person', then: 'party', split: 'quarter', show: 'line' } },
]
const NARROW: Pick1[] = ['party', 'type', 'country', 'person', 'branch', 'category', 'item']
const F = (key: string, label: string, type?: Field['type']): Field => ({ key, label, ...(type ? { type } : {}) })
const SRC: Source = { id: 'purchase-lines', label: 'Purchase lines', module: 'finance', doc: 'Purchase Invoice', dateField: 'date', defaults: [], rows: () => [],
  fields: [F('no', 'Bill'), F('date', 'Date', 'date'), F('month', 'Month'), F('supplier', 'Supplier'), F('buyer', 'Buyer'), F('branch', 'Branch'), F('item', 'Item'), F('category', 'Category'), F('qty', 'Qty', 'qty'), F('discount', 'Discount', 'aed'), F('amount', 'Amount', 'aed'), F('vat', 'VAT', 'aed'), F('totalWithVat', 'Total with VAT', 'aed')] }
const asRow = (f: Fact): Row => ({ _id: f.id, _open: f.open, no: f.doc, date: f.date, month: f.date.slice(0, 7), supplier: f.party, buyer: f.person, branch: f.branch, item: f.item, category: f.category, qty: f.qty, discount: f.discount, amount: f.net, vat: f.vat, totalWithVat: round2(f.net + f.vat) })
const SHOWS = ['qty', 'discount', 'amount', 'vat', 'totalWithVat']
const KEY: Partial<Record<Dim, string>> = { party: 'supplier', person: 'buyer', branch: 'branch', category: 'category', item: 'item', month: 'month' }
const firstOfYear = () => today().slice(0, 4) + '-01-01'

export function PurchaseReportsPage() {
  const { idx, toast, can } = useApp()
  const [id, setId] = useState('supplier'), def = PURCHASE_REPORTS.find(r => r.id === id)!
  const [from, setFrom] = useState(firstOfYear()), [to, setTo] = useState(today())
  const side = useReportList(), g = useGrouped('purchase', def.layout)
  // the whole list once, so a change of dates is instant; read again when the books change
  const [got, setGot] = useState<{ rows: SPurchaseLine[] | null; err: string }>({ rows: null, err: '' })
  useEffect(() => { if (!SERVER) return; let on = true
    purchaseLinesOnServer({}).then(r => { if (on) setGot({ rows: r.rows, err: '' }) }, (e: Error) => { if (on) setGot({ rows: null, err: e.message || 'The report could not be read.' }) })
    return () => { on = false } }, [idx.data])
  const loading = SERVER && !got.rows && !got.err
  useReading(loading)
  const facts = useMemo(() => SERVER ? purchaseFacts(idx, got.rows ?? []) : demoPurchases(idx), [got.rows, idx])
  const shown = shownFacts(facts, g, from || undefined, to || undefined)
  const books = useMemo(() => facts.reduce((a, f) => f.date < a ? f.date : a, today()).slice(0, 4) + '-01-01', [facts])
  const pick = (next: string) => {
    const d = PURCHASE_REPORTS.find(r => r.id === next)!
    g.put(d.layout); g.clear()
    if (d.allYears && from === firstOfYear()) setFrom(books); else if (def.allYears && !d.allYears && from === books) setFrom(firstOfYear())
    setId(next); side.picked()
  }
  const start = [def.allYears ? books : firstOfYear(), today()], clear = () => { g.clear(); setFrom(start[0]!); setTo(start[1]!) }
  const [drill, setDrill] = useState<Drill | null>(null)
  const period = `${from || '…'} to ${to || '…'}`, net = round2(shown.reduce((a, f) => a + f.net, 0)), title = `${tr('Purchases')}: ${tr(def.name)}`
  const files = groupedFiles(tr(def.name), `Purchases-${def.name.replace(/[^a-z0-9]+/gi, '-')}-${today()}`, [`${idx.data.company.legalName} · ${title}`, period, `Printed ${today()} · Values in ${currencyCode()}`], shown, g, false)
  const exportBtn = usePageExport({ own: shown.length ? { excel: () => { files.excel(); toast('ok', `Exported ${def.name} to Excel.`) }, csv: () => { files.csv(); toast('ok', `Exported ${def.name} to CSV.`) } } : {}, allow: can('reports', 'export'), onBar: useOnReportBar(), testid: 'pur-export' })
  return <div className="report sales-reports" data-testid="purchase-reports">
    <PageHeader title="Purchase Reports" subtitle={<span className="muted">{tr('Every purchase report in one place, from supplier bills less purchase returns. Pick one, then group it, split it into columns and filter it in the row above the report.')}</span>} actions={exportBtn} />
    <div className="print-header"><PrintBrand>{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfixs</PrintBrand><h1>{title}</h1><div>{period}</div></div>
    <div className={cx('rb', side.off && 'list-away')}>
      <SlideSide s={side} stack={1000} label="Reports" away="Slide the report list away" back="Slide the report list back" testid="pur-list" bare><aside className="rb-side card" aria-label={tAria('Reports')}>
        <div className="rb-block"><div className="rb-head"><b>{tr('Purchases')}</b></div><div role="radiogroup" aria-label={tAria('Purchases')}><ul className="sr-list">
          {PURCHASE_REPORTS.map(r => <li key={r.id}><label className={cx('check', r.id === id && 'on')} title={tr(r.what)}><input type="radio" name="pur-report" checked={r.id === id} onChange={() => pick(r.id)} data-testid={`pur-${r.id}`} /> {tr(r.name)}</label></li>)}
        </ul></div></div></aside></SlideSide>
      <section className="rb-main">
        <ReportFilters testid="pur-bar" clear={{ to: start, go: clear }} side={side} sideTestid="pur-list"><div className="card sr-filters" data-testid="pur-filters">
          <label className="field"><FieldLabel text="From" /><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="pur-from" /></label>
          <label className="field"><FieldLabel text="To" /><input type="date" value={to} onChange={e => setTo(e.target.value)} data-testid="pur-to" /></label>
          <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /><GroupedFields g={g} /><FiltersBtn />
          <GroupedNarrow g={g} facts={facts} dims={NARROW} />
        </div></ReportFilters>
        <HeadEnd><div className="chips"><span className="chip">{tr(def.name)}</span><span className="chip chip-when">{period}</span><span className="chips-count">{tCount(shown.length, 'line', 'lines')}</span>
          {shown.length > 0 && <button type="button" className="link small drill-total" onClick={() => setDrill({ title: def.name, rows: shown.map(asRow) })} title={tAria('See the documents behind this total')} data-testid="pur-total">{tr('Total')} {tr('Amount')}: <b>{fmtAED(net)}</b></button>}</div></HeadEnd>
        {got.err ? <p className="field-error" role="alert" data-testid="pur-error">{tr(got.err)}</p>
          : <GroupedTable g={g} facts={shown} cost={false} name={def.name} loading={loading} drill={{ src: SRC, row: asRow, show: SHOWS }} onClear={clear} />}
        {shown.length > 0 && <ReportViz rows={shown.map(asRow)} fields={SRC.fields} dateField="date" groupKey={KEY[g.layout.by]} testid="pur-viz" />}
        <p className="small muted rep-about">{tr(def.what)} {tr('Purchase returns are taken off. The buyer is the person who made the purchase order, or who entered the bill when there was none. Opening balances are not purchases and are left out.')}</p>
      </section>
    </div>
    {drill && <DrillPanel of={drill} src={SRC} show={SHOWS} onClose={() => setDrill(null)} />}
  </div>
}
