// BRD v1.2 stream B: payables ageing (BR-43), due and overdue payables printout (BR-44), purchase register (BR-45) and
// goods receipt register (BR-46). Server books only: each figure is read from the server, in base currency, for the
// branches the user works in. Each report filters, drills to its documents, prints (or saves as PDF) and exports CSV.
import { t as tx } from '../lib/i18n'
import { docColour } from '../lib/letterhead'
import { tAttr } from '../lib/i18n'
import { SlideBar } from '../components/Slide'
import { DateSlicer } from '../components/DateSlicer'
import { PRINT_TAGLINE } from '../lib/brand'
import { useEffect, useMemo, useState } from 'react'
import { ItemOptions } from '../components/LazyOptions'
import { AlertTriangle, CalendarClock, PackageCheck, Printer, Receipt, Scale, Wallet } from 'lucide-react'
import { useApp } from '../lib/store'
import { useOnReportBar, usePageExport } from '../lib/exportActions'
import { payablesReportOnServer, purchaseRegisterOnServer, grnRegisterOnServer, type SPayables, type SPayDoc, type SPurchaseRegister, type SGrnRegister, type ApBucketId } from '../lib/server'
import { printHtml, STYLE, header, esc, aed, dmy } from '../lib/printDoc'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, EmptyState, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { AgeBucketPicker } from '../components/AgeBucketPicker'
import { boundsOf, isStd, keepBounds, lastBounds, overdueIndex, overdueLabels } from '../lib/ageBuckets'
import { addDays, csvEscape, downloadText, fmtAED, fmtAEDShort, fmtDate, today } from '../lib/util'
import { WrapSelect } from '../components/MasterSelect'
import { footHtml } from '../lib/richText'

const n = (s: string | number | null | undefined) => Number(s ?? 0)
const qs = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as Record<string, string>
const csv = (name: string, head: string[], rows: (string | number | null | undefined)[][]) => downloadText(name, [head, ...rows].map(r => r.map(csvEscape).join(',')).join('\n'))
const STATUS_LABEL: Record<string, string> = { not_due: 'Not due', due_today: 'Due today', overdue: 'Overdue', unpaid: 'Unpaid', partly_paid: 'Partly paid', paid: 'Paid', debit_note: 'Debit note', unbilled: 'Not billed', partly_billed: 'Partly billed', billed: 'Billed' }
const tone = (s: string) => (s === 'overdue' || s === 'unpaid' || s === 'unbilled' ? 'red' : s === 'due_today' || s === 'partly_paid' || s === 'partly_billed' ? 'amber' : s === 'debit_note' ? 'blue' : 'green') as 'red' | 'amber' | 'blue' | 'green'

/** The report's own error, said on the page: a role without access, or a filter the server refused. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; err: string } {
  const [got, setGot] = useState<{ data: T | null; err: string }>({ data: null, err: '' })
  const key = JSON.stringify(deps.map(d => typeof d === 'object' ? 0 : d))
  const [tick, setTick] = useState(0)
  // the books changed (a document posted on another screen): read the report again
  const books = deps.find(d => typeof d === 'object')
  const [seen, setSeen] = useState(books)
  if (seen !== books) { setSeen(books); setTick(t => t + 1) }
  useEffect(() => {
    let on = true
    load().then(r => { if (on) setGot({ data: r, err: '' }) }, (e: Error) => { if (on) setGot({ data: null, err: e.message || 'The report could not be read.' }) })
    return () => { on = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick])
  return got
}

/** Supplier, branch and currency filters shared by the payables reports. */
function PartyFilters({ sup, setSup, branch, setBranch, cur, setCur }: { sup: string; setSup: (v: string) => void; branch: string; setBranch: (v: string) => void; cur?: string; setCur?: (v: string) => void }) {
  const { idx, user } = useApp()
  const branches = idx.data.branches.filter(b => !user.branches || user.branches === 'all' || (user.branches as string[]).includes(b.id))
  const currencies = [...new Set(idx.data.suppliers.map(s => s.currency).filter(Boolean) as string[])]
  return <>
    <label className="tf"><span>Supplier</span><WrapSelect value={sup} onChange={e => setSup(e.target.value)} data-testid="pr-supplier" data-rec-kind="supplier"><option value="">{tx('All suppliers')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</WrapSelect></label>
    <label className="tf"><span>Branch</span><select value={branch} onChange={e => setBranch(e.target.value)} data-testid="pr-branch"><option value="">{tx('All my branches')}</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
    {setCur && <label className="tf"><span>Currency</span><select value={cur} onChange={e => setCur(e.target.value)} data-testid="pr-currency"><option value="">{tx('All currencies')}</option><option value="BASE">Base currency only</option>{currencies.map(c => <option key={c} value={c}>{c}</option>)}</select></label>}
  </>
}

const printPage = (d: ReturnType<typeof useApp>['idx']['data'], title: [string, string], sub: string, body: string) => printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title[0])}</title><style>${STYLE(docColour(d.company))} .sub td{background:#f9fafb;font-weight:600} .grand td{font-weight:700;border-top:2px solid #111827}</style></head><body>
  ${header(d, title)}<p class="m" style="margin:10px 0">${esc(sub)}</p>${body}<div class="foot">${footHtml(d.company.docFooter)} · Prepared in PROfix · printed ${dmy(today())}${PRINT_TAGLINE}</div></body></html>`, 'report')

/* =================== BR-43: payables ageing =================== */
export function ServerPayablesAgeingPage() {
  const onBar = useOnReportBar()
  const { idx, openDrawer } = useApp()
  const [asOf, setAsOf] = useState(today())
  const [sup, setSup] = useState(''), [branch, setBranch] = useState(''), [cur, setCur] = useState(''), [bucket, setBucket] = useState<string>('')
  const [drill, setDrill] = useState<string | null>(null)
  // client notes 17 Dec (4.1): the day limits the user chose; the standard 30, 60, 90 reads the server's own buckets as before
  const [ageing, setAgeing] = useState<string | undefined>(() => lastBounds('ap'))
  const custom = !isStd(ageing)
  const bounds = boundsOf(ageing)
  const { data: r, err } = useLoad<SPayables>(() => payablesReportOnServer({ asOf, ...qs({ supplierId: sup, branchId: branch, currency: cur, bucket: custom ? '' : bucket }) }), [asOf, sup, branch, cur, custom ? '' : bucket, idx.data])
  const cbuckets = [{ id: 'not_due', label: 'Not due' }, { id: 'due_today', label: 'Due today' }, ...overdueLabels(bounds).map((label, i) => ({ id: `o${i}`, label }))]
  const docBucket = (d: SPayDoc) => d.days < 0 ? 'not_due' : d.days === 0 ? 'due_today' : `o${overdueIndex(d.days, bounds)}`
  const allDocs = custom ? (r?.docs ?? []).filter(d => !bucket || docBucket(d) === bucket) : (r?.docs ?? [])
  const buckets: { id: string; label: string }[] = custom ? cbuckets : (r?.buckets ?? [])
  const sums = (ds: SPayDoc[]) => Object.fromEntries(cbuckets.map(b => [b.id, ds.filter(d => docBucket(d) === b.id).reduce((t, d) => t + n(d.outstanding), 0)])) as Record<string, number>
  const suppliers: { supplierId: string; name: string; code: string; currencies: string[]; total: number; docs: number; oldestDays: number; by: Record<string, number> }[] = !r ? [] : custom
    ? [...new Set(allDocs.map(d => d.supplierId))].map(id => { const ds = allDocs.filter(d => d.supplierId === id), meta = r.suppliers.find(x => x.supplierId === id)
      return { supplierId: id, name: meta?.name ?? ds[0].supplierName, code: meta?.code ?? '', currencies: meta?.currencies ?? [], total: ds.reduce((t, d) => t + n(d.outstanding), 0), docs: ds.length, oldestDays: Math.max(0, ...ds.map(d => d.days)), by: sums(ds) } }).sort((a, b) => b.total - a.total)
    : r.suppliers.map(s => ({ supplierId: s.supplierId, name: s.name, code: s.code, currencies: s.currencies, total: n(s.total), docs: s.docs, oldestDays: s.oldestDays, by: Object.fromEntries(buckets.map(b => [b.id, n(s[b.id as ApBucketId])])) }))
  const totals: { total: number; by: Record<string, number> } = !r ? { total: 0, by: {} } : custom ? { total: allDocs.reduce((t, d) => t + n(d.outstanding), 0), by: sums(allDocs) } : { total: n(r.totals.total), by: Object.fromEntries(buckets.map(b => [b.id, n(r.totals[b.id as ApBucketId])])) }
  const rows: Row[] = suppliers.map(s => ({ _id: s.supplierId, name: s.name, code: s.code, cur: s.currencies.join(', '), ...Object.fromEntries(buckets.map(b => [b.id, s.by[b.id] ?? 0])), total: s.total, docs: s.docs, oldest: s.oldestDays }))
  const docs = allDocs.filter(d => !drill || d.supplierId === drill)
  const overdue = !r ? 0 : custom ? allDocs.filter(d => d.days > 0).reduce((t, d) => t + n(d.outstanding), 0) : n(r.totals.d1_30) + n(r.totals.d31_60) + n(r.totals.d61_90) + n(r.totals.over90)
  const over90 = !r ? 0 : custom ? allDocs.filter(d => d.days > 90).reduce((t, d) => t + n(d.outstanding), 0) : n(r.totals.over90)
  const exportCsv = () => r && csv(`payables-ageing-${asOf}.csv`, ['Supplier', 'Code', ...buckets.map(b => b.label), 'Total', 'Documents'], suppliers.map(s => [s.name, s.code, ...buckets.map(b => (s.by[b.id] ?? 0).toFixed(2)), s.total.toFixed(2), s.docs]))
  const print = () => r && printPage(idx.data, ['Payables Ageing', 'أعمار الذمم الدائنة'], `As of ${fmtDate(asOf)}${sup ? ` · ${idx.suppliers.get(sup)?.name}` : ''}${branch ? ` · ${idx.branches.get(branch)?.name}` : ''}${custom ? ` · age buckets ${bounds.join(' / ')} days` : ''} · amounts in base currency`,
    `<table><thead><tr><th>Supplier</th>${buckets.map(b => `<th class="n">${esc(b.label)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${suppliers.map(s => `<tr><td>${esc(s.name)}</td>${buckets.map(b => `<td class="n">${aed(s.by[b.id] ?? 0)}</td>`).join('')}<td class="n"><b>${aed(s.total)}</b></td></tr>`).join('')}
     <tr class="grand"><td>Total</td>${buckets.map(b => `<td class="n">${aed(totals.by[b.id] ?? 0)}</td>`).join('')}<td class="n">${aed(totals.total)}</td></tr></tbody></table>${n(r.advanceTotal) ? `<p class="note">Advances paid to suppliers, not yet applied: ${aed(n(r.advanceTotal))} (shown apart, not netted).</p>` : ''}`)
  // one Export button (9 Dec rule): the report's own CSV sits in the Export menu with Excel, PDF and HTML
  const exportBtn = usePageExport({ own: { csv: () => { exportCsv() } }, allow: !!r, onBar, testid: 'pa-export', print: r ? print : undefined })
  return (
    <div data-testid="payables-ageing">
      <PageHeader title="Payables Ageing" subtitle={<span className="muted">What the company owes each supplier on a date, by how long past the due date. Click a supplier to see the bills behind the figure; click a bill to open it.</span>}
        actions={<><Btn icon={<Printer size={16} />} onClick={print} disabled={!r} data-testid="pa-print">Print or PDF</Btn>{exportBtn}</>} />
      {r && <div className="kpis kpis-4">
        <Kpi label="Payable" value={fmtAEDShort(totals.total)} sub={`${suppliers.length} suppliers · ${allDocs.length} bills`} icon={<Wallet size={18} />} />
        <Kpi label="Overdue" value={fmtAEDShort(overdue)} sub={totals.total ? `${(overdue / totals.total * 100).toFixed(0)}% of what is owed` : ''} tone={overdue ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label="Over 90 days" value={fmtAEDShort(over90)} sub="Oldest bills" tone={over90 ? 'red' : 'green'} icon={<CalendarClock size={18} />} />
        <Kpi label="Advances paid" value={fmtAEDShort(n(r.advanceTotal))} sub="Kept apart, not netted" tone="blue" icon={<Receipt size={18} />} />
      </div>}
      <div className="toolbar slim">
        <label className="tf"><span>As of</span><input type="date" value={asOf} max={today()} onChange={e => setAsOf(e.target.value || today())} data-testid="pa-asof" /></label>
        <DateSlicer from={asOf} onChange={setAsOf} />
        <PartyFilters sup={sup} setSup={v => { setSup(v); setDrill(null) }} branch={branch} setBranch={setBranch} cur={cur} setCur={setCur} />
        <AgeBucketPicker key={ageing ?? ''} value={ageing} onChange={k => { keepBounds('ap', k); setAgeing(k); setBucket('') }} testid="pa-age-buckets" />
        <label className="tf"><span>Age</span><select value={bucket} onChange={e => setBucket(e.target.value)} data-testid="pa-bucket"><option value="">{tx('All')}</option>{buckets.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}</select></label>
      </div>
      {err && <p className="field-error" data-testid="pa-error">{err}</p>}
      <div className="card table-card" data-testid="pa-table"><DataTable tools searchScope caption="Payables Ageing" rows={rows} onRowClick={x => setDrill(String(x._id) === drill ? null : String(x._id))} highlight={x => String(x._id) === drill}
        empty={r || err ? <EmptyState title="Nothing owed">No supplier bill is open on this date.</EmptyState> : 'Loading…'}
        cols={[{ key: 'name', label: 'Supplier', sticky: true, noProfile: true }, { key: 'code', label: 'Code', defaultHidden: true }, ...buckets.map(b => ({ key: b.id, label: b.label, type: 'aed' as const, total: true })), { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'docs', label: 'Bills', type: 'num' }, { key: 'oldest', label: 'Oldest (days past due)', type: 'num', render: x => Number(x.oldest) > 0 ? String(x.oldest) : '-' }, { key: 'cur', label: 'Foreign currency', defaultHidden: true }]} /></div>
      {r && <Section title={drill ? `Bills of ${idx.suppliers.get(drill)?.name ?? ''}` : 'Bills behind the figures'}>
        <PayDocsTable docs={docs} onOpen={id => openDrawer({ kind: 'bill', id })} />
        {drill && <Btn variant="link" onClick={() => setDrill(null)} data-testid="pa-drill-clear">Show every supplier's bills</Btn>}
      </Section>}
      {r && <Section title="Checks">
        {r.byCurrency.length > 0 && <p className="small" data-testid="pa-fx">Owed in foreign currency (never added to another currency): {r.byCurrency.map(c => `${c.currency} ${fmtAED(n(c.amount)).replace(/^[A-Z]{3}\s?/, '')} (${fmtAED(n(c.base))} in base)`).join(' · ')}</p>}
        {r.control && <p className="small" data-testid="pa-control">Open bills {fmtAED(n(r.control.documents))} · Accounts Payable ledger on {fmtDate(asOf)} {fmtAED(n(r.control.ledger))} · difference {fmtAED(n(r.control.difference))}{n(r.control.difference) !== 0 ? ' (opening balances, manual journals or supplier debit notes not yet set against a bill)' : ''}</p>}
        {r.advances.length > 0 && <p className="small" data-testid="pa-advances">Advances paid and not applied: {r.advances.map(a => `${a.name} ${fmtAED(n(a.amount))}`).join(' · ')}</p>}
        {r.notes.map(x => <p key={x} className="muted small">{x}</p>)}
      </Section>}
    </div>
  )
}

function PayDocsTable({ docs, onOpen }: { docs: SPayDoc[]; onOpen: (id: string) => void }) {
  const rows: Row[] = docs.map(d => ({ _id: d.id, no: d.docNo, ref: d.supplierInvoiceNo, supplier: d.supplierName, branch: d.branchName, date: d.date, due: d.dueDate, days: d.days, status: d.status, original: n(d.original), settled: n(d.settled), outstanding: n(d.outstanding),
    cur: d.currency ? `${d.currency} ${n(d.outstandingFx).toFixed(2)}` : '', po: d.poNo ?? '', paid: d.settlements.map(s => `${s.kind} ${s.docNo} ${s.amount}`.trim()).join('; ') }))
  return <div className="card table-card" data-testid="pa-docs"><DataTable rows={rows} onRowClick={x => onOpen(String(x._id))} empty={<EmptyState title="No open bills">Nothing is open for this choice.</EmptyState>}
    cols={[{ key: 'no', label: 'Bill', sticky: true }, { key: 'ref', label: 'Supplier invoice' }, { key: 'supplier', label: 'Supplier', noProfile: true }, { key: 'branch', label: 'Branch', defaultHidden: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'due', label: 'Due', type: 'date' },
      { key: 'days', label: 'Days past due', type: 'num', render: x => Number(x.days) > 0 ? String(x.days) : Number(x.days) === 0 ? 'Due today' : `Due in ${-Number(x.days)} days` }, { key: 'status', label: 'Status', render: x => <Badge tone={tone(String(x.status))}>{STATUS_LABEL[String(x.status)]}</Badge>, value: x => STATUS_LABEL[String(x.status)] ?? '' },
      { key: 'original', label: 'Bill amount', type: 'aed', total: true }, { key: 'settled', label: 'Paid or settled', type: 'aed', total: true }, { key: 'outstanding', label: 'Outstanding', type: 'aed', total: true },
      { key: 'cur', label: 'In its currency', defaultHidden: true }, { key: 'po', label: 'Purchase order', defaultHidden: true }, { key: 'paid', label: 'Settled by', defaultHidden: true }]} /></div>
}

/* =================== BR-44: due and overdue payables, to print =================== */
export function ServerPayablesDuePage() {
  const onBar = useOnReportBar()
  const { idx, openDrawer } = useApp()
  const [asOf, setAsOf] = useState(today())
  const [sup, setSup] = useState(''), [branch, setBranch] = useState(''), [show, setShow] = useState<'due' | 'overdue' | 'all'>('due')
  const { data: r, err } = useLoad<SPayables>(() => payablesReportOnServer({ asOf, ...qs({ supplierId: sup, branchId: branch }) }), [asOf, sup, branch, idx.data])
  // "due" = overdue and due today; "overdue" = past the due date only; "all" adds what is not yet due
  const docs = (r?.docs ?? []).filter(d => show === 'all' || (show === 'overdue' ? d.status === 'overdue' : d.status !== 'not_due'))
  const bySup = useMemo(() => {
    const m = new Map<string, { name: string; docs: SPayDoc[] }>()
    for (const d of docs) { const x = m.get(d.supplierId) ?? { name: d.supplierName, docs: [] }; x.docs.push(d); m.set(d.supplierId, x) }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [docs])
  const sum = (ds: SPayDoc[], f: (d: SPayDoc) => number) => ds.reduce((t, d) => t + f(d), 0)
  const label = show === 'due' ? 'Due and overdue' : show === 'overdue' ? 'Overdue' : 'All open'
  const print = () => r && printPage(idx.data, ['Payables Due', 'الذمم الدائنة المستحقة'], `${label} supplier bills as of ${fmtDate(asOf)}${branch ? ` · ${idx.branches.get(branch)?.name}` : ''} · amounts in base currency`,
    `<table data-print="payables-due"><thead><tr><th>Bill</th><th>Supplier invoice</th><th>Date</th><th>Due</th><th class="n">Days past due</th><th>Status</th><th class="n">Bill amount</th><th class="n">Paid</th><th class="n">Outstanding</th></tr></thead><tbody>
    ${bySup.map(g => `<tr class="sub"><td colspan="9">${esc(g.name)}</td></tr>${g.docs.map(d => `<tr><td>${esc(d.docNo)}</td><td>${esc(d.supplierInvoiceNo)}</td><td>${dmy(d.date)}</td><td>${dmy(d.dueDate)}</td><td class="n">${d.days > 0 ? d.days : ''}</td><td>${STATUS_LABEL[d.status]}</td><td class="n">${aed(n(d.original))}</td><td class="n">${aed(n(d.settled))}</td><td class="n">${aed(n(d.outstanding))}${d.currency ? `<br><span class="m">${esc(d.currency)} ${aed(n(d.outstandingFx))}</span>` : ''}</td></tr>`).join('')}
      <tr class="sub"><td colspan="6">Subtotal ${esc(g.name)}</td><td class="n">${aed(sum(g.docs, d => n(d.original)))}</td><td class="n">${aed(sum(g.docs, d => n(d.settled)))}</td><td class="n">${aed(sum(g.docs, d => n(d.outstanding)))}</td></tr>`).join('')}
    <tr class="grand"><td colspan="6">Total</td><td class="n">${aed(sum(docs, d => n(d.original)))}</td><td class="n">${aed(sum(docs, d => n(d.settled)))}</td><td class="n">${aed(sum(docs, d => n(d.outstanding)))}</td></tr></tbody></table>
    <table class="tot" style="margin-top:12px"><tr><td>Overdue</td><td class="n">${aed(sum(docs.filter(d => d.status === 'overdue'), d => n(d.outstanding)))}</td></tr><tr><td>Due today</td><td class="n">${aed(sum(docs.filter(d => d.status === 'due_today'), d => n(d.outstanding)))}</td></tr>${show === 'all' ? `<tr><td>Not yet due</td><td class="n">${aed(sum(docs.filter(d => d.status === 'not_due'), d => n(d.outstanding)))}</td></tr>` : ''}<tr><td>Total</td><td class="n">${aed(sum(docs, d => n(d.outstanding)))}</td></tr></table>`)
  const exportCsv = () => csv(`payables-due-${asOf}.csv`, ['Supplier', 'Bill', 'Supplier invoice', 'Date', 'Due', 'Days past due', 'Status', 'Bill amount', 'Paid', 'Outstanding', 'Currency', 'Outstanding in currency'],
    docs.map(d => [d.supplierName, d.docNo, d.supplierInvoiceNo, d.date, d.dueDate, d.days, STATUS_LABEL[d.status], d.original, d.settled, d.outstanding, d.currency ?? '', d.outstandingFx ?? '']))
  // one Export button (9 Dec rule): the report's own CSV sits in the Export menu with Excel, PDF and HTML
  const exportBtn = usePageExport({ own: { csv: () => { exportCsv() } }, allow: !!r, onBar, testid: 'pd-export', print: r ? print : undefined })
  return (
    <div data-testid="payables-due">
      <PageHeader title="Payables Due" subtitle={<span className="muted">Supplier bills to pay: due today and overdue on a date, grouped by supplier with subtotals, ready to print, save as PDF or export.</span>}
        actions={<><Btn icon={<Printer size={16} />} onClick={print} disabled={!r} data-testid="pd-print">Print or PDF</Btn>{exportBtn}</>} />
      <div className="toolbar slim">
        <div className="seg" role="tablist">{([['due', 'Due and overdue'], ['overdue', 'Overdue only'], ['all', 'All open']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={show === k} className={show === k ? 'on' : ''} onClick={() => setShow(k)} data-testid={`pd-${k}`}>{l}</button>)}</div>
        <label className="tf"><span>As of</span><input type="date" value={asOf} max={today()} onChange={e => setAsOf(e.target.value || today())} data-testid="pd-asof" /></label>
        <DateSlicer from={asOf} onChange={setAsOf} />
        <PartyFilters sup={sup} setSup={setSup} branch={branch} setBranch={setBranch} />
      </div>
      {err && <p className="field-error" data-testid="pd-error">{err}</p>}
      {r && <div className="kpis kpis-3">
        <Kpi label="Overdue" value={fmtAEDShort(sum(docs.filter(d => d.status === 'overdue'), d => n(d.outstanding)))} sub="Past the due date" tone="red" icon={<AlertTriangle size={18} />} />
        <Kpi label="Due today" value={fmtAEDShort(sum(docs.filter(d => d.status === 'due_today'), d => n(d.outstanding)))} sub={fmtDate(asOf)} tone="amber" icon={<CalendarClock size={18} />} />
        <Kpi label={label} value={fmtAEDShort(sum(docs, d => n(d.outstanding)))} sub={`${docs.length} bills · ${bySup.length} suppliers`} icon={<Wallet size={18} />} />
      </div>}
      <div className="card table-card"><PayDocsTable docs={docs} onOpen={id => openDrawer({ kind: 'bill', id })} /></div>
    </div>
  )
}

/* =================== BR-45: purchase register =================== */
export function ServerPurchaseRegisterPage() {
  const onBar = useOnReportBar()
  const { idx, openDrawer } = useApp()
  const [from, setFrom] = useState(addDays(today(), -30)), [to, setTo] = useState(today())
  const [sup, setSup] = useState(''), [branch, setBranch] = useState(''), [cur, setCur] = useState(''), [status, setStatus] = useState(''), [returns, setReturns] = useState('include'), [invoice, setInvoice] = useState(''), [sku, setSku] = useState('')
  const [detail, setDetail] = useState(false)
  const { data: r, err } = useLoad<SPurchaseRegister>(() => purchaseRegisterOnServer(qs({ from, to, supplierId: sup, branchId: branch, currency: cur, status, returns, invoice: invoice.trim(), sku, detail: detail ? '1' : '' })), [from, to, sup, branch, cur, status, returns, invoice, sku, detail, idx.data])
  const rows: Row[] = (r?.rows ?? []).map(x => ({ _id: x.id, _kind: x.kind, no: x.docNo, date: x.date, ref: x.supplierRef, supplier: x.supplierName, trn: x.supplierTrn ?? '', branch: x.branchName, po: x.poNo ?? '', grn: x.receiptNos.join(', '),
    gross: n(x.gross), lineDisc: n(x.lineDiscount), docDisc: n(x.docDiscount), net: n(x.net), vat: n(x.vat), ro: n(x.roundOff), total: n(x.total), outstanding: n(x.outstanding), status: x.status, cur: x.currency ?? '' }))
  const lines: Row[] = (r?.lines ?? []).map((l, i) => ({ _id: `${l.billId}:${l.lineNo}:${i}`, _bill: l.billId, no: l.docNo, date: l.date, supplier: l.supplierName, item: l.sku ? `${l.sku} ${l.itemName ?? ''}` : l.accountName ?? l.chargeType ?? l.description, category: l.category ?? '',
    unit: l.uom ?? l.stockUom ?? '', qty: n(l.qty), rate: n(l.unitPrice), gross: n(l.gross), disc: n(l.lineDiscount) + n(l.docDiscount), net: n(l.net), vat: n(l.vat), grn: l.receiptNo ?? '', po: l.poNo ?? '' }))
  const open = (x: Row) => openDrawer(x._kind === 'return' ? { kind: 'prn', id: String(x._id) } : { kind: 'bill', id: String(x._bill ?? x._id) })
  const exportCsv = () => r && (detail
    ? csv(`purchase-register-lines-${from}-${to}.csv`, ['Bill', 'Date', 'Supplier', 'Item or account', 'Category', 'Unit', 'Qty', 'Rate', 'Gross', 'Discount', 'Net', 'VAT', 'GRN', 'PO'], lines.map(l => [l.no, l.date, l.supplier, l.item, l.category, l.unit, l.qty, l.rate, l.gross, l.disc, l.net, l.vat, l.grn, l.po] as (string | number)[]))
    : csv(`purchase-register-${from}-${to}.csv`, ['Document', 'Date', 'Supplier invoice', 'Supplier', 'Supplier TRN', 'Branch', 'PO', 'GRN', 'Gross', 'Line discount', 'Bill discount', 'Net', 'VAT', 'Round off', 'Total', 'Outstanding', 'Status', 'Currency'],
      r.rows.map(x => [x.docNo, x.date, x.supplierRef, x.supplierName, x.supplierTrn ?? '', x.branchName, x.poNo ?? '', x.receiptNos.join(' '), x.gross, x.lineDiscount, x.docDiscount, x.net, x.vat, x.roundOff, x.total, x.outstanding, STATUS_LABEL[x.status] ?? x.status, x.currency ?? ''])))
  const print = () => r && printPage(idx.data, ['Purchase Register', 'سجل المشتريات'], `${fmtDate(from)} to ${fmtDate(to)}${sup ? ` · ${idx.suppliers.get(sup)?.name}` : ''}${branch ? ` · ${idx.branches.get(branch)?.name}` : ''} · purchase returns shown negative`,
    `<table><thead><tr><th>Document</th><th>Date</th><th>Supplier invoice</th><th>Supplier</th><th class="n">Gross</th><th class="n">Discounts</th><th class="n">Net</th><th class="n">VAT</th><th class="n">Round off</th><th class="n">Total</th><th>Status</th></tr></thead><tbody>
    ${r.rows.map(x => `<tr><td>${esc(x.docNo)}</td><td>${dmy(x.date)}</td><td>${esc(x.supplierRef)}</td><td>${esc(x.supplierName)}</td><td class="n">${aed(n(x.gross))}</td><td class="n">${aed(n(x.lineDiscount) + n(x.docDiscount))}</td><td class="n">${aed(n(x.net))}</td><td class="n">${aed(n(x.vat))}</td><td class="n">${aed(n(x.roundOff))}</td><td class="n">${aed(n(x.total))}</td><td>${STATUS_LABEL[x.status] ?? esc(x.status)}</td></tr>`).join('')}
    <tr class="grand"><td colspan="4">Total</td><td class="n">${aed(n(r.totals.gross))}</td><td class="n">${aed(n(r.totals.lineDiscount) + n(r.totals.docDiscount))}</td><td class="n">${aed(n(r.totals.net))}</td><td class="n">${aed(n(r.totals.vat))}</td><td class="n">${aed(n(r.totals.roundOff))}</td><td class="n">${aed(n(r.totals.total))}</td><td></td></tr></tbody></table>`)
  // one Export button (9 Dec rule): the report's own CSV sits in the Export menu with Excel, PDF and HTML
  const exportBtn = usePageExport({ own: { csv: () => { exportCsv() } }, allow: !!r, onBar, testid: 'preg-export', print: r ? print : undefined })
  return (
    <div data-testid="purchase-register">
      <PageHeader title="Purchase Register" subtitle={<span className="muted">Every supplier bill in the period with its order and goods receipt, gross, discounts, net, VAT and total; purchase returns are shown negative. Click a row to open the document.</span>}
        actions={<><Btn icon={<Printer size={16} />} onClick={print} disabled={!r} data-testid="preg-print">Print or PDF</Btn>{exportBtn}</>} />
      {r && <div className="kpis kpis-4">
        <Kpi label="Net purchases" value={fmtAEDShort(n(r.totals.net))} sub={`${r.rows.length} documents`} icon={<Receipt size={18} />} />
        <Kpi label="Input VAT" value={fmtAEDShort(n(r.totals.vat))} sub="On the bills, less returns" icon={<Scale size={18} />} />
        <Kpi label="Discounts received" value={fmtAEDShort(n(r.totals.lineDiscount) + n(r.totals.docDiscount))} sub="Line and bill discounts" tone="green" icon={<Wallet size={18} />} />
        <Kpi label="Still to pay" value={fmtAEDShort(n(r.totals.outstanding))} sub="On these bills" tone={n(r.totals.outstanding) ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>}
      <SlideBar testid="preg-bar"><div className="toolbar slim">
        <label className="tf"><span>From</span><input type="date" value={from} onChange={e => setFrom(e.target.value || from)} data-testid="preg-from" /></label>
        <label className="tf"><span>To</span><input type="date" value={to} onChange={e => setTo(e.target.value || to)} data-testid="preg-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        <PartyFilters sup={sup} setSup={setSup} branch={branch} setBranch={setBranch} cur={cur} setCur={setCur} />
        <label className="tf"><span>Item</span><WrapSelect value={sku} onChange={e => setSku(e.target.value)} data-testid="preg-sku" data-rec-kind="item"><option value="">{tx('All items')}</option><ItemOptions items={idx.data.items} value={sku} format="space" /></WrapSelect></label>
        <label className="tf"><span>Status</span><select value={status} onChange={e => setStatus(e.target.value)} data-testid="preg-status"><option value="">{tx('Any')}</option><option value="unpaid">Unpaid</option><option value="partly_paid">Partly paid</option><option value="paid">Paid</option></select></label>
        <label className="tf"><span>Returns</span><select value={returns} onChange={e => setReturns(e.target.value)} data-testid="preg-returns"><option value="include">Include</option><option value="exclude">Leave out</option><option value="only">Only returns</option></select></label>
        <label className="tf"><span>Invoice no.</span><input value={invoice} onChange={e => setInvoice(e.target.value)} placeholder={tAttr('Any part of it')} data-testid="preg-invoice" /></label>
        <div className="seg" role="tablist">{([[false, 'Summary'], [true, 'Detail by line']] as const).map(([v, l]) => <button key={l} role="tab" aria-selected={detail === v} className={detail === v ? 'on' : ''} onClick={() => setDetail(v)} data-testid={`preg-${v ? 'detail' : 'summary'}`}>{l}</button>)}</div>
      </div></SlideBar>
      {err && <p className="field-error" data-testid="preg-error">{err}</p>}
      {!detail ? <div className="card table-card" data-testid="preg-table"><DataTable rows={rows} onRowClick={open} empty={r || err ? <EmptyState title="No purchases">No supplier bill or return in this period for this choice.</EmptyState> : 'Loading…'}
        cols={[{ key: 'no', label: 'Document', sticky: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'ref', label: 'Supplier invoice' }, { key: 'supplier', label: 'Supplier', noProfile: true }, { key: 'trn', label: 'Supplier TRN', defaultHidden: true }, { key: 'branch', label: 'Branch', defaultHidden: true },
          { key: 'po', label: 'PO' }, { key: 'grn', label: 'GRN' }, { key: 'gross', label: 'Gross', type: 'aed', total: true }, { key: 'lineDisc', label: 'Line discount', type: 'aed', total: true }, { key: 'docDisc', label: 'Bill discount', type: 'aed', total: true },
          { key: 'net', label: 'Net', type: 'aed', total: true }, { key: 'vat', label: 'VAT', type: 'aed', total: true }, { key: 'ro', label: 'Round off', type: 'aed', total: true }, { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'outstanding', label: 'Outstanding', type: 'aed', total: true },
          { key: 'status', label: 'Status', render: x => <Badge tone={tone(String(x.status))}>{STATUS_LABEL[String(x.status)] ?? String(x.status)}</Badge>, value: x => STATUS_LABEL[String(x.status)] ?? '' }, { key: 'cur', label: 'Currency', defaultHidden: true }]} /></div>
        : <div className="card table-card" data-testid="preg-lines"><DataTable rows={lines} onRowClick={open} empty={r || err ? <EmptyState title="No lines">No bill line in this period for this choice.</EmptyState> : 'Loading…'}
          cols={[{ key: 'no', label: 'Bill', sticky: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'supplier', label: 'Supplier', noProfile: true }, { key: 'item', label: 'Item or account' }, { key: 'category', label: 'Category', defaultHidden: true }, { key: 'unit', label: 'Unit' },
            { key: 'qty', label: 'Qty', type: 'qty', total: true }, { key: 'rate', label: 'Rate', type: 'aed' }, { key: 'gross', label: 'Gross', type: 'aed', total: true }, { key: 'disc', label: 'Discount', type: 'aed', total: true }, { key: 'net', label: 'Net', type: 'aed', total: true }, { key: 'vat', label: 'VAT', type: 'aed', total: true }, { key: 'grn', label: 'GRN' }, { key: 'po', label: 'PO' }]} /></div>}
      {r && <p className="small" data-testid="preg-control">Check: bills in the register {fmtAED(n(r.control.bills))} · posted to Accounts Payable {fmtAED(n(r.control.postedAp))} · difference {fmtAED(n(r.control.difference))}</p>}
    </div>
  )
}

/* =================== BR-46: goods receipt register =================== */
export function ServerGrnRegisterPage() {
  const onBar = useOnReportBar()
  const { idx, openDrawer } = useApp()
  const [from, setFrom] = useState(addDays(today(), -30)), [to, setTo] = useState(today())
  const [sup, setSup] = useState(''), [branch, setBranch] = useState(''), [wh, setWh] = useState(''), [billing, setBilling] = useState(''), [grn, setGrn] = useState(''), [batch, setBatch] = useState(''), [sku, setSku] = useState('')
  const [detail, setDetail] = useState(false)
  const { data: r, err } = useLoad<SGrnRegister>(() => grnRegisterOnServer(qs({ from, to, supplierId: sup, branchId: branch, wh, billing, grn: grn.trim(), batch: batch.trim(), sku, detail: detail ? '1' : '' })), [from, to, sup, branch, wh, billing, grn, batch, sku, detail, idx.data])
  const rows: Row[] = (r?.rows ?? []).map(x => ({ _id: x.id, no: x.docNo, date: x.date, supplier: x.supplierName, dn: x.deliveryNote, orders: x.orders.map(o => o.docNo).join(', ') || 'Without an order', wh: x.whName, branch: x.branchName,
    qty: n(x.qty), value: n(x.value), billed: n(x.billedQty), unbilled: n(x.unbilledQty), unbilledValue: n(x.unbilledValue), billing: x.billing, by: x.postedBy ?? '' }))
  const lines: Row[] = (r?.lines ?? []).map((l, i) => ({ _id: `${l.receiptId}:${i}`, _grn: l.receiptId, no: l.docNo, date: l.date, po: l.poNo ? `${l.poNo} · ${l.poLineNo}` : 'Not on an order', item: `${l.sku} ${l.name}`, unit: l.uom, uomQty: n(l.uomQty), qty: n(l.qty), stockUom: l.stockUom,
    cost: n(l.unitCost), value: n(l.value), billed: n(l.billed), unbilled: n(l.unbilled), batches: l.batches.map(b => `${b.batchNo}${b.expiry ? ` (exp ${fmtDate(b.expiry)})` : ''}`).join(', ') }))
  const whs = idx.data.warehouses.filter(w => !branch || w.branchId === branch)
  const open = (x: Row) => openDrawer({ kind: 'grn', id: String(x._grn ?? x._id) })
  const exportCsv = () => r && (detail
    ? csv(`grn-register-lines-${from}-${to}.csv`, ['GRN', 'Date', 'PO line', 'Item', 'Unit', 'Qty in unit', 'Qty (stock unit)', 'Cost', 'Value', 'Billed', 'To bill', 'Batches'], lines.map(l => [l.no, l.date, l.po, l.item, l.unit, l.uomQty, l.qty, l.cost, l.value, l.billed, l.unbilled, l.batches] as (string | number)[]))
    : csv(`grn-register-${from}-${to}.csv`, ['GRN', 'Date', 'Supplier', 'Delivery note', 'Orders', 'Warehouse', 'Branch', 'Qty', 'Value', 'Billed qty', 'To bill qty', 'To bill value', 'Billing'], rows.map(x => [x.no, x.date, x.supplier, x.dn, x.orders, x.wh, x.branch, x.qty, x.value, x.billed, x.unbilled, x.unbilledValue, STATUS_LABEL[String(x.billing)]] as (string | number)[])))
  const print = () => r && printPage(idx.data, ['Goods Receipt Register', 'سجل استلام البضائع'], `${fmtDate(from)} to ${fmtDate(to)}${sup ? ` · ${idx.suppliers.get(sup)?.name}` : ''}${branch ? ` · ${idx.branches.get(branch)?.name}` : ''}`,
    `<table><thead><tr><th>GRN</th><th>Date</th><th>Supplier</th><th>Delivery note</th><th>Orders</th><th>Warehouse</th><th class="n">Qty</th><th class="n">Value</th><th class="n">To bill</th><th>Billing</th></tr></thead><tbody>
    ${r.rows.map(x => `<tr><td>${esc(x.docNo)}</td><td>${dmy(x.date)}</td><td>${esc(x.supplierName)}</td><td>${esc(x.deliveryNote)}</td><td>${esc(x.orders.map(o => o.docNo).join(', '))}</td><td>${esc(x.whName)}</td><td class="n">${n(x.qty)}</td><td class="n">${aed(n(x.value))}</td><td class="n">${aed(n(x.unbilledValue))}</td><td>${STATUS_LABEL[x.billing]}</td></tr>`).join('')}
    <tr class="grand"><td colspan="6">Total</td><td class="n">${n(r.totals.qty)}</td><td class="n">${aed(n(r.totals.value))}</td><td class="n">${aed(n(r.totals.unbilledValue))}</td><td></td></tr></tbody></table>`)
  // one Export button (9 Dec rule): the report's own CSV sits in the Export menu with Excel, PDF and HTML
  const exportBtn = usePageExport({ own: { csv: () => { exportCsv() } }, allow: !!r, onBar, testid: 'greg-export', print: r ? print : undefined })
  return (
    <div data-testid="grn-register">
      <PageHeader title="Goods Receipt Register" subtitle={<span className="muted">Every goods receipt in the period with the supplier's delivery note, the orders it received, where the goods went, and how much is billed. Goods received and not billed are shown apart from payables.</span>}
        actions={<><Btn icon={<Printer size={16} />} onClick={print} disabled={!r} data-testid="greg-print">Print or PDF</Btn>{exportBtn}</>} />
      {r && <div className="kpis kpis-3">
        <Kpi label="Received" value={fmtAEDShort(n(r.totals.value))} sub={`${r.rows.length} receipts`} icon={<PackageCheck size={18} />} />
        <Kpi label="Received, not billed" value={fmtAEDShort(n(r.totals.unbilledValue))} sub="Goods received not invoiced" tone={n(r.totals.unbilledValue) ? 'amber' : 'green'} icon={<Receipt size={18} />} />
        <Kpi label="Against the stock ledger" value={n(r.control.difference) === 0 ? 'Agrees' : `${r.control.difference} off`} sub={`${n(r.control.registerQty)} units in, ${n(r.control.stockLedgerQty)} in the stock ledger`} tone={n(r.control.difference) === 0 ? 'green' : 'red'} icon={<Scale size={18} />} />
      </div>}
      <SlideBar testid="greg-bar"><div className="toolbar slim">
        <label className="tf"><span>From</span><input type="date" value={from} onChange={e => setFrom(e.target.value || from)} data-testid="greg-from" /></label>
        <label className="tf"><span>To</span><input type="date" value={to} onChange={e => setTo(e.target.value || to)} data-testid="greg-to" /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        <PartyFilters sup={sup} setSup={setSup} branch={branch} setBranch={v => { setBranch(v); setWh('') }} />
        <label className="tf"><span>Warehouse</span><select value={wh} onChange={e => setWh(e.target.value)} data-testid="greg-wh"><option value="">{tx('All')}</option>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label className="tf"><span>Item</span><WrapSelect value={sku} onChange={e => setSku(e.target.value)} data-testid="greg-sku" data-rec-kind="item"><option value="">{tx('All items')}</option><ItemOptions items={idx.data.items} value={sku} format="space" /></WrapSelect></label>
        <label className="tf"><span>Billing</span><select value={billing} onChange={e => setBilling(e.target.value)} data-testid="greg-billing"><option value="">{tx('Any')}</option><option value="unbilled">Not billed</option><option value="partly_billed">Partly billed</option><option value="billed">Billed</option></select></label>
        <label className="tf"><span>GRN no.</span><input value={grn} onChange={e => setGrn(e.target.value)} placeholder={tAttr('Any part of it')} data-testid="greg-grn" /></label>
        <label className="tf"><span>Batch</span><input value={batch} onChange={e => setBatch(e.target.value)} placeholder={tAttr('Any part of it')} data-testid="greg-batch" /></label>
        <div className="seg" role="tablist">{([[false, 'Summary'], [true, 'Detail by line']] as const).map(([v, l]) => <button key={l} role="tab" aria-selected={detail === v} className={detail === v ? 'on' : ''} onClick={() => setDetail(v)} data-testid={`greg-${v ? 'detail' : 'summary'}`}>{l}</button>)}</div>
      </div></SlideBar>
      {err && <p className="field-error" data-testid="greg-error">{err}</p>}
      {!detail ? <div className="card table-card" data-testid="greg-table"><DataTable rows={rows} onRowClick={open} empty={r || err ? <EmptyState title="No receipts">No goods receipt in this period for this choice.</EmptyState> : 'Loading…'}
        cols={[{ key: 'no', label: 'GRN', sticky: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'supplier', label: 'Supplier', noProfile: true }, { key: 'dn', label: 'Delivery note' }, { key: 'orders', label: 'Purchase orders' }, { key: 'wh', label: 'Warehouse' }, { key: 'branch', label: 'Branch', defaultHidden: true },
          { key: 'qty', label: 'Qty', type: 'qty', total: true }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'billed', label: 'Billed qty', type: 'qty', total: true }, { key: 'unbilled', label: 'To bill qty', type: 'qty', total: true }, { key: 'unbilledValue', label: 'To bill value', type: 'aed', total: true },
          { key: 'billing', label: 'Billing', render: x => <Badge tone={tone(String(x.billing))}>{STATUS_LABEL[String(x.billing)]}</Badge>, value: x => STATUS_LABEL[String(x.billing)] ?? '' }, { key: 'by', label: 'Received by', defaultHidden: true }]} /></div>
        : <div className="card table-card" data-testid="greg-lines"><DataTable rows={lines} onRowClick={open} empty={r || err ? <EmptyState title="No lines">No goods receipt line in this period for this choice.</EmptyState> : 'Loading…'}
          cols={[{ key: 'no', label: 'GRN', sticky: true }, { key: 'date', label: 'Date', type: 'date' }, { key: 'po', label: 'Order line' }, { key: 'item', label: 'Item' }, { key: 'unit', label: 'Unit' }, { key: 'uomQty', label: 'Qty in unit', type: 'qty' }, { key: 'qty', label: 'Qty (stock unit)', type: 'qty', total: true },
            { key: 'cost', label: 'Cost', type: 'aed' }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'billed', label: 'Billed', type: 'qty', total: true }, { key: 'unbilled', label: 'To bill', type: 'qty', total: true }, { key: 'batches', label: 'Batch and expiry' }]} /></div>}
    </div>
  )
}

/** In the browser demo these reports have no server books to read. */
export function ServerOnlyNote({ what }: { what: string }) {
  return <div><PageHeader title={what} /><EmptyState title="Runs on the company's books">{what} reads the posted documents on the server. Sign in to the company to see it.</EmptyState></div>
}
