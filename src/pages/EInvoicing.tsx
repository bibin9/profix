import { t as tx } from '../lib/i18n'
import { tAttr } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { Send, FileCode2, Inbox, Users, PlugZap, ScrollText, CheckCircle2, AlertTriangle, Clock, FileText, RefreshCw, Download } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerEInvoicingPage, ServerEInvoicePanel } from './ServerEInvoicing'
import {
  ASPS, EMIRATES, advanceEDocs, aspOf, bookInbound, buildPayload, connectAsp, customerReadiness, disconnectAsp, eDocFor, eSummary, fetchInbox, hasPending,
  pintAeXml, rejectInbound, sendAll, sendEDoc, setCustomerPeppol, supplierForInbound, testConnection, unsent, updateEInvoiceSettings, type AspId, type EDoc, type EInvoiceSettings,
} from '../lib/einvoice'
import { DataTable, type Row } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, EmptyState, DocStepper, KV } from '../components/ui'
import { cx, downloadText, fmtAED, fmtDate } from '../lib/util'
import { docFile } from '../lib/fileName'

const TONE: Record<string, 'green' | 'blue' | 'amber' | 'red' | 'neutral'> = { Reported: 'green', Delivered: 'blue', Submitted: 'amber', Rejected: 'red', 'Not sent': 'neutral' }
export const EStatusBadge = ({ status }: { status: string }) => <Badge tone={TONE[status] ?? 'neutral'}>{status === 'Reported' ? 'Reported to FTA' : status === 'Submitted' ? 'With the ASP' : status}</Badge>
const time = (iso: string) => new Date(iso).toLocaleString('en-AE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** While a document is with the ASP, check back every second for its next status (in production: ASP webhooks). */
export function useEInvoicePoll() {
  const { idx, act } = useApp()
  const pending = hasPending(idx.data)
  useEffect(() => {
    if (!pending) return
    const t = setInterval(() => act(d => { advanceEDocs(d) }, undefined, { quiet: true }), 1000)
    return () => clearInterval(t)
  }, [pending, act])
}

function steps(e?: EDoc) {
  const has = (s: string) => !!e?.events.some(x => x.step.startsWith(s))
  const ev = (s: string) => e?.events.filter(x => x.step.startsWith(s)).at(-1)
  const rejected = e?.status === 'Rejected'
  return [
    { label: 'Sent to ASP', sub: ev('Sent') ? time(ev('Sent')!.at) : 'Not yet', state: e ? 'done' as const : 'current' as const },
    { label: rejected ? 'Rejected' : 'Validated', sub: rejected ? `${e!.issues.length} to fix` : ev('Validated') ? 'PINT AE' : '', state: rejected ? 'current' as const : has('Validated') ? 'done' as const : 'todo' as const },
    { label: e?.pdfCopy ? 'FTA only' : 'Delivered', sub: e?.pdfCopy ? 'Send a PDF too' : has('Delivered') ? 'Over Peppol' : '', state: e && ['Delivered', 'Reported'].includes(e.status) ? 'done' as const : e?.status === 'Submitted' ? 'current' as const : 'todo' as const },
    { label: 'Reported to FTA', sub: e?.ftaRef ?? '', state: e?.status === 'Reported' ? 'done' as const : e?.status === 'Delivered' ? 'current' as const : 'todo' as const },
  ]
}

/** What happened to one document: its steps, any reasons the ASP refused it, and the PINT AE XML. */
function EDocDetail({ e, kind, docId }: { e?: EDoc; kind: 'invoice' | 'credit-note'; docId: string }) {
  const { idx, act, user, openDrawer } = useApp()
  const [xml, setXml] = useState(false)
  const d = idx.data
  const payload = buildPayload(d, kind, docId, e?.uuid ?? 'not-sent-yet')
  const doc = pintAeXml(payload)
  return (
    <div className="einv-detail" data-testid="einv-detail">
      <DocStepper steps={steps(e)} />
      {e?.status === 'Rejected' && <div className="einv-issues" role="alert" data-testid="einv-issues">
        <b><AlertTriangle size={15} aria-hidden /> The ASP refused this document. Fix these, then send it again:</b>
        <ul>{e.issues.map((i, n) => <li key={n}><b>{i.field}</b>: {i.message} <span className="muted">{i.fix}</span></li>)}</ul>
      </div>}
      {e?.pdfCopy && e.status !== 'Rejected' && <p className="small einv-pdf" data-testid="einv-pdf"><FileText size={14} aria-hidden /> {payload.buyer.country !== 'AE' ? 'Export buyer with no UAE Peppol id' : 'This customer is not on Peppol yet'}: the e-invoice goes to the FTA only, so also give them the printed tax invoice.</p>}
      {e && <ol className="einv-events" data-testid="einv-events">{[...e.events].reverse().map((x, i) => <li key={i}><span className="muted small">{time(x.at)}</span> <b>{x.step}</b>{x.note ? <span className="small muted"> · {x.note}</span> : null}</li>)}</ol>}
      <KV items={[['Buyer endpoint', <code key="ep">{payload.buyer.endpoint}</code>], ['Transaction type', <code key="tt">{payload.transaction_type}</code>], ['UUID', <code key="u">{e?.uuid ?? 'Given when sent'}</code>], ['ASP reference', e?.aspRef ?? '—']]} />
      <div className="inline-form">
        {(!e || e.status === 'Rejected') && <Btn perm={['finance', 'post']} variant="primary" icon={<Send size={15} />} disabled={!d.einvoice} onClick={() => act(dd => { sendEDoc(dd, kind, docId, user.id) }, () => 'Sent to the ASP.')} data-testid="einv-send">{e ? 'Send again' : 'Send e-invoice'}</Btn>}
        {e?.status === 'Rejected' && <Btn onClick={() => openDrawer({ kind: 'party-edit', type: 'customers', id: e.customerId })}>Open the customer</Btn>}
        <Btn icon={<FileCode2 size={15} />} onClick={() => setXml(x => !x)} data-testid="einv-xml-toggle">{xml ? 'Hide XML' : 'View PINT AE XML'}</Btn>
        <Btn icon={<Download size={15} />} onClick={() => downloadText(`${docFile(d.company, { no: `${payload.invoice_number}-pint-ae`, party: payload.buyer.name })}.xml`, doc, 'application/xml')}>Download XML</Btn>
      </div>
      {xml && <div className="api-res"><pre data-testid="einv-xml">{doc}</pre></div>}
    </div>
  )
}

/** The e-invoicing block on an invoice or credit note. */
export function EInvoicePanel(p: { kind: 'invoice' | 'credit-note'; docId: string; date: string }) { return useApp().server ? <ServerEInvoicePanel kind={p.kind} docId={p.docId} /> : <DemoEInvoicePanel {...p} /> }
function DemoEInvoicePanel({ kind, docId, date }: { kind: 'invoice' | 'credit-note'; docId: string; date: string }) {
  const { idx, navigate } = useApp()
  useEInvoicePoll()
  const s = idx.data.einvoice
  if ((idx.data.company.country ?? 'ae') !== 'ae') return null
  const e = eDocFor(idx.data, kind, docId)
  return (
    <Section title={<span>E-invoice (PINT AE) {e ? <EStatusBadge status={e.status} /> : <EStatusBadge status="Not sent" />}</span>}>
      {!s ? <p className="small muted">E-invoicing is not connected for this company. <button className="link" onClick={() => navigate({ module: 'finance', page: 'einvoicing' })}>Connect an ASP</button></p>
        : !e && date < s.goLive ? <p className="small muted" data-testid="einv-before">Dated before e-invoicing went live on {fmtDate(s.goLive)}, so it is not sent.</p>
          : <EDocDetail e={e} kind={kind} docId={docId} />}
    </Section>
  )
}

type Tab = 'documents' | 'received' | 'customers' | 'connection' | 'log'
export function EInvoicingPage() { return useApp().server ? <ServerEInvoicingPage /> : <DemoEInvoicingPage /> }
function DemoEInvoicingPage() {
  const { idx, act, user, can } = useApp()
  const d = idx.data
  const s = d.einvoice
  useEInvoicePoll()
  const [tab, setTab] = useState<Tab>(s ? 'documents' : 'connection')
  const sum = eSummary(d)
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'documents', label: `Sent (${sum.sent + sum.unsent})`, icon: <Send size={14} /> }, { id: 'received', label: `Received${sum.inboxNew ? ` (${sum.inboxNew} new)` : ''}`, icon: <Inbox size={14} /> },
    { id: 'customers', label: 'Customer readiness', icon: <Users size={14} /> }, { id: 'connection', label: 'Connection', icon: <PlugZap size={14} /> }, { id: 'log', label: 'API log', icon: <ScrollText size={14} /> },
  ]
  return (
    <div>
      <PageHeader title="E-Invoicing (UAE)" subtitle={<span className="muted">Every tax invoice and credit note goes to your Accredited Service Provider (ASP) in PINT AE format. The ASP delivers it to the buyer over Peppol and reports it to the FTA. Supplier e-invoices arrive here the same way.</span>}
        actions={s && sum.unsent > 0 ? <Btn perm={['finance', 'post']} variant="primary" icon={<Send size={16} />} onClick={() => { let r = { ok: 0, bad: 0 }; act(dd => { r = sendAll(dd, user.id) }, () => `${r.ok} sent to the ASP${r.bad ? `, ${r.bad} rejected: see the reasons` : ''}.`) }} data-testid="einv-send-all">Send all waiting ({sum.unsent})</Btn> : undefined} />
      {s && <div className="kpis kpis-4">
        <Kpi testid="einv-kpi-reported" label="Reported to FTA" value={String(sum.reported)} sub={`${sum.pdf} also need a PDF copy`} tone="green" icon={<CheckCircle2 size={18} />} onClick={() => setTab('documents')} />
        <Kpi testid="einv-kpi-flight" label="With the ASP" value={String(sum.inFlight)} sub="Waiting for delivery or FTA" tone="blue" icon={<Clock size={18} />} onClick={() => setTab('documents')} />
        <Kpi testid="einv-kpi-waiting" label="Not sent yet" value={String(sum.unsent)} sub={`Issued since ${fmtDate(s.goLive)}`} tone="amber" icon={<Send size={18} />} onClick={() => setTab('documents')} />
        <Kpi testid="einv-kpi-rejected" label="Rejected" value={String(sum.rejected)} sub="Fix and send again" tone="red" icon={<AlertTriangle size={18} />} onClick={() => setTab('documents')} />
      </div>}
      {s && <p className="small einv-conn" data-testid="einv-conn"><PlugZap size={14} aria-hidden /> Connected to <b>{aspOf(s.asp).name}</b> ({s.env}) · Live since {fmtDate(s.goLive)} · {s.autoSend ? 'New invoices are sent automatically' : 'Invoices are sent when you click Send'}{s.appointed ? ' · Appointed in EmaraTax' : ' · Not yet appointed in EmaraTax'}</p>}
      <div className="toolbar slim"><div className="seg" role="tablist">{tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} data-testid={`einv-tab-${t.id}`}>{t.icon} {t.label}</button>)}</div></div>
      {tab === 'documents' && (s ? <Documents /> : <EmptyState title="Connect an ASP first">Open the Connection tab and connect the demo ASP sandbox.</EmptyState>)}
      {tab === 'received' && (s ? <Received /> : <EmptyState title="Connect an ASP first">Supplier e-invoices arrive through your ASP.</EmptyState>)}
      {tab === 'customers' && <Readiness />}
      {tab === 'connection' && <Connection onConnected={() => setTab('documents')} admin={can('settings', 'create')} />}
      {tab === 'log' && <Log />}
    </div>
  )
}

function Documents() {
  const { idx } = useApp()
  const d = idx.data
  const [filter, setFilter] = useState('All')
  const [open, setOpen] = useState<string | null>(null)
  const sent: Row[] = (d.eDocs ?? []).map(e => ({ _id: `${e.kind}:${e.docId}`, kind: e.kind, docId: e.docId, no: e.docNo, type: e.kind === 'invoice' ? 'Tax invoice' : 'Credit note', date: e.date, customer: idx.customers.get(e.customerId)?.name, total: e.kind === 'invoice' ? e.total : -e.total, status: e.status, pdf: e.pdfCopy && e.status !== 'Rejected' ? 'PDF copy too' : '', fta: e.ftaRef ?? '' }))
  const waiting: Row[] = unsent(d).map(x => ({ _id: `${x.kind}:${x.id}`, kind: x.kind, docId: x.id, no: x.no, type: x.kind === 'invoice' ? 'Tax invoice' : 'Credit note', date: x.date, customer: idx.customers.get(x.customerId)?.name, total: x.kind === 'invoice' ? x.total : -x.total, status: 'Not sent', pdf: '', fta: '' }))
  const all = [...waiting, ...sent].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no)))
  const filters = ['All', 'Not sent', 'Rejected', 'Submitted', 'Delivered', 'Reported']
  const rows = all.filter(r => filter === 'All' || r.status === filter)
  const sel = all.find(r => r._id === open)
  return (
    <>
      <div className="toolbar slim"><div className="seg" role="tablist" aria-label={tAttr('Status')}>{filters.map(f => <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)} data-testid={`einv-filter-${f.replace(' ', '-').toLowerCase()}`}>{f === 'Submitted' ? 'With the ASP' : f === 'Reported' ? 'Reported to FTA' : f} ({all.filter(r => f === 'All' || r.status === f).length})</button>)}</div></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => setOpen(open === r._id ? null : String(r._id))} highlight={r => r._id === open} empty={<EmptyState title="Nothing here">No documents with this status.</EmptyState>}
        cols={[{ key: 'no', label: 'Document' }, { key: 'type', label: 'Type' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'total', label: 'Total', type: 'aed' },
          { key: 'status', label: 'Status', render: r => <EStatusBadge status={String(r.status)} /> }, { key: 'pdf', label: 'Buyer copy', render: r => r.pdf ? <Badge tone="amber">{String(r.pdf)}</Badge> : r.status === 'Rejected' || r.status === 'Not sent' ? <span className="muted small">—</span> : <span className="muted small">Over Peppol</span> }, { key: 'fta', label: 'FTA acknowledgement', render: r => r.fta ? <code className="small">{String(r.fta)}</code> : '' }]} /></div>
      {sel && <Section title={<span>{String(sel.no)} · {String(sel.customer)} <EStatusBadge status={String(sel.status)} /></span>} actions={<button className="link small" onClick={() => setOpen(null)}>Close</button>}>
        <EDocDetail e={eDocFor(d, sel.kind as 'invoice' | 'credit-note', String(sel.docId))} kind={sel.kind as 'invoice' | 'credit-note'} docId={String(sel.docId)} />
      </Section>}
    </>
  )
}

function Received() {
  const { idx, act, user, openDrawer } = useApp()
  const d = idx.data
  const list = d.eInbox ?? []
  const [open, setOpen] = useState<string | null>(list.find(x => x.status === 'New')?.id ?? null)
  const [account, setAccount] = useState('6750')
  const [reason, setReason] = useState('')
  const x = list.find(i => i.id === open)
  const sup = x ? supplierForInbound(d, x) : undefined
  const expense = d.accounts.filter(a => a.type === 'Expense' && !a.system)
  return (
    <>
      <div className="inline-form"><Btn perm={['finance', 'post']} icon={<RefreshCw size={15} />} onClick={() => { let n = '', id = ''; if (act(dd => { const x = fetchInbox(dd, user.id); n = x?.no ?? ''; id = x?.id ?? '' }, () => `New supplier e-invoice ${n} received over Peppol.`)) setOpen(id) }} data-testid="einv-fetch">Check for new e-invoices</Btn>
        <span className="small muted">Your suppliers' ASPs deliver to your Peppol id. The demo ASP brings one sample each time.</span></div>
      <div className="card table-card"><DataTable tools rows={list.map(i => ({ _id: i.id, no: i.no, supplier: i.supplierName, trn: i.supplierTrn, date: i.date, received: i.receivedAt.slice(0, 10), total: i.total, status: i.status, bill: i.billId ? d.bills.find(b => b.id === i.billId)?.no : '' }))}
        onRowClick={r => setOpen(String(r._id))} highlight={r => r._id === open} empty={<EmptyState title="No supplier e-invoices yet">Click Check for new e-invoices.</EmptyState>}
        cols={[{ key: 'no', label: 'Supplier invoice' }, { key: 'supplier', label: 'Supplier' }, { key: 'trn', label: 'TRN' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'total', label: 'Total', type: 'aed', total: true },
          { key: 'status', label: 'Status', render: r => <Badge tone={r.status === 'Booked' ? 'green' : r.status === 'Rejected' ? 'red' : 'blue'}>{String(r.status)}</Badge> }, { key: 'bill', label: 'Purchase bill' }]} /></div>
      {x && <Section title={<span>{x.no} from {x.supplierName}</span>}>
        <table className="dt"><thead><tr><th>Description</th><th className="num">Qty</th><th className="num">Price</th><th className="num">Net</th></tr></thead>
          <tbody>{x.lines.map((l, i) => <tr key={i}><td>{l.description}</td><td className="num">{l.qty}</td><td className="num">{fmtAED(l.price)}</td><td className="num">{fmtAED(l.qty * l.price)}</td></tr>)}</tbody></table>
        <div className="totals"><span>Net {fmtAED(x.net)}</span><span>VAT {fmtAED(x.vat)}</span><span><b>Total {fmtAED(x.total)}</b></span></div>
        {x.status === 'New' && <>
          <p className="small">{sup ? <>Matched by TRN to supplier <b>{sup.name}</b>.</> : <span className="bad-text" data-testid="einv-nosupplier">No supplier has TRN {x.supplierTrn}. Add {x.supplierName} as a supplier with that TRN, then book it.</span>}</p>
          <div className="inline-form">
            <Field label="Expense account"><select value={account} onChange={e => setAccount(e.target.value)} data-testid="einv-account">{expense.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></Field>
            <Btn perm={['finance', 'post']} variant="primary" disabled={!sup} onClick={() => act(dd => { bookInbound(dd, x.id, account, user.id) }, 'Booked as a purchase bill.')} data-testid="einv-book">Book as purchase bill</Btn>
            {!sup && <Btn onClick={() => openDrawer({ kind: 'party-new', type: 'suppliers' })}>New supplier</Btn>}
          </div>
          <div className="inline-form"><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Reason, e.g. price does not match the order')} aria-label={tAttr('Reason for rejecting')} />
            <Btn perm={['finance', 'post']} variant="danger" onClick={() => { if (act(dd => rejectInbound(dd, x.id, reason, user.id), 'Rejected. The supplier is told through their ASP.')) setReason('') }}>Reject</Btn></div>
        </>}
        {x.billId && <p><button className="link" onClick={() => openDrawer({ kind: 'bill', id: x.billId! })}>Open the purchase bill</button></p>}
        {x.note && <p className="small muted">Rejected: {x.note}</p>}
      </Section>}
    </>
  )
}

function Readiness() {
  const { idx, act, user, openDrawer, can } = useApp()
  const rows = customerReadiness(idx.data)
  const ready = rows.filter(r => r.ready).length
  return (
    <>
      <p className="small">{ready} of {rows.length} customers have what PINT AE needs: a valid 15-digit TRN and an emirate. Their Peppol id is 0235 followed by the first 10 digits of the TRN. A customer not on Peppol yet still gets the e-invoice through the FTA, plus a PDF copy from you.</p>
      <div className="card table-card"><DataTable tools rows={rows.map(r => ({ _id: r.id, ...r }))} onRowClick={r => openDrawer({ kind: 'party', type: 'customers', id: String(r._id) })}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Customer' }, { key: 'trn', label: 'TRN', render: r => r.trnOk ? String(r.trn || 'Export') : <span className="bad-text">{String(r.trn || 'Missing')}</span> },
          { key: 'emirate', label: 'Emirate', render: r => r.emirateOk ? String(r.emirate) : <span className="bad-text">Unknown city</span> }, { key: 'endpoint', label: 'Peppol id', render: r => <code className="small">{String(r.endpoint)}</code> },
          { key: 'peppol', label: 'On Peppol', render: r => r.peppol === 'Export' ? <span className="muted small">Export</span> : can('finance', 'post')
            ? <select value={r.peppol === 'Registered' ? 'yes' : r.peppol === 'Not yet' ? 'no' : ''} onClick={e => e.stopPropagation()} onChange={e => act(dd => setCustomerPeppol(dd, String(r._id), (e.target.value || undefined) as 'yes' | 'no' | undefined, user.id))} aria-label={`Peppol status of ${r.name}`}>
              <option value="">{tx('Not checked')}</option><option value="yes">Registered</option><option value="no">Not yet</option></select> : String(r.peppol) },
          { key: 'ready', label: 'Ready', render: r => r.ready ? <Badge tone="green">Ready</Badge> : <Badge tone="red">Fix first</Badge> }]} /></div>
    </>
  )
}

function Connection({ onConnected, admin }: { onConnected: () => void; admin: boolean }) {
  const { idx, act, user } = useApp()
  const s = idx.data.einvoice
  const [asp, setAsp] = useState<AspId>(s?.asp ?? 'demo')
  const [key, setKey] = useState('')
  const [f, setF] = useState<Pick<EInvoiceSettings, 'goLive' | 'licenceNo' | 'licenceType' | 'emirate' | 'appointed' | 'autoSend'>>({ goLive: s?.goLive ?? new Date().toISOString().slice(0, 10), licenceNo: s?.licenceNo ?? '', licenceType: s?.licenceType ?? 'TL', emirate: s?.emirate ?? 'DXB', appointed: s?.appointed ?? false, autoSend: s?.autoSend ?? false })
  const a = aspOf(asp)
  return (
    <>
      <Section title="Accredited Service Provider">
        <div className="einv-asps" role="radiogroup" aria-label="ASP">{ASPS.map(x => <button key={x.id} role="radio" aria-checked={asp === x.id} disabled={!admin} className={cx('country-card', asp === x.id && 'on')} onClick={() => setAsp(x.id)} data-testid={`einv-asp-${x.id}`}>
          <b>{x.name}</b><span className="small muted">{x.price}</span>{!x.ready && <Badge>Production</Badge>}</button>)}</div>
        <p className="small muted">{a.note} API: <code>{a.base}</code></p>
        <div className="form-grid">
          <Field label="API key" hint={s ? `Current key ${s.keyHint}. Paste a new one to replace it.` : 'From the ASP portal. Any value of 8 or more characters works in the demo sandbox.'}><input type="password" value={key} onChange={e => setKey(e.target.value)} placeholder={tAttr('sbx_…')} disabled={!admin} data-testid="einv-key" autoComplete="off" /></Field>
          <Field label="Go-live date" hint="Invoices dated on or after this are sent."><input type="date" value={f.goLive} onChange={e => setF({ ...f, goLive: e.target.value })} disabled={!admin} data-testid="einv-golive" /></Field>
          <Field label="Trade licence number" hint="Legal registration id on every e-invoice."><input value={f.licenceNo} onChange={e => setF({ ...f, licenceNo: e.target.value })} disabled={!admin} data-testid="einv-licence" /></Field>
          <Field label="Registration type"><select value={f.licenceType} onChange={e => setF({ ...f, licenceType: e.target.value as EInvoiceSettings['licenceType'] })} disabled={!admin}><option value="TL">Trade licence (TL)</option><option value="EID">Emirates ID (EID)</option><option value="PAS">Passport (PAS)</option><option value="CD">Cabinet decision (CD)</option></select></Field>
          <Field label="Emirate"><select value={f.emirate} onChange={e => setF({ ...f, emirate: e.target.value })} disabled={!admin} data-testid="einv-emirate">{EMIRATES.map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.autoSend} onChange={e => setF({ ...f, autoSend: e.target.checked })} disabled={!admin} data-testid="einv-auto" /> Send each new invoice and credit note to the ASP automatically</label>
        <label className="check"><input type="checkbox" checked={f.appointed} onChange={e => setF({ ...f, appointed: e.target.checked })} disabled={!admin} /> We have selected this ASP in EmaraTax (the FTA portal)</label>
        {admin && <div className="inline-form">
          <Btn variant="primary" icon={<PlugZap size={15} />} onClick={() => { if (act(dd => connectAsp(dd, { asp, apiKey: key || undefined, ...f }, user.id), s ? 'Connection saved.' : `Connected to ${a.name}.`)) { setKey(''); if (!s) onConnected() } }} data-testid="einv-connect">{s ? 'Save' : 'Connect'}</Btn>
          {s && <Btn onClick={() => act(dd => testConnection(dd, user.id), 'Connection OK: the ASP, Peppol and the FTA are reachable.')} data-testid="einv-test">Test connection</Btn>}
          {s && <Btn variant="danger" onClick={() => act(dd => disconnectAsp(dd, user.id), 'Disconnected. Documents already sent keep their status.')}>Disconnect</Btn>}
          {s && <Btn onClick={() => act(dd => updateEInvoiceSettings(dd, { autoSend: !s.autoSend }, user.id), s.autoSend ? 'Automatic sending off.' : 'Automatic sending on.')}>{s.autoSend ? 'Turn automatic sending off' : 'Turn automatic sending on'}</Btn>}
        </div>}
      </Section>
      <Section title="How it works">
        <ol className="small einv-how">
          <li>PROfixs sends each invoice to your ASP as data (corner 1 to 2). The ASP checks the mandatory fields and turns it into PINT AE XML.</li>
          <li>The ASP delivers it over Peppol to the buyer's ASP and the buyer (corners 3 and 4). A buyer who is not on Peppol yet gets your printed tax invoice as well.</li>
          <li>Both ASPs report the tax data to the FTA (corner 5). The acknowledgement comes back here.</li>
          <li>Your suppliers' e-invoices come in the same way, under Received, ready to book as bills.</li>
        </ol>
        <p className="small muted">Deadlines: businesses with revenue of AED 50 million or more go live on 1 January 2027; the rest appoint an ASP by 31 March 2027 and go live on 1 July 2027. Every ASP must give each client 100 free e-invoices a year.</p>
      </Section>
    </>
  )
}

function Log() {
  const { idx } = useApp()
  const list = idx.data.eLog ?? []
  const [open, setOpen] = useState<string | null>(list[0]?.id ?? null)
  const x = list.find(l => l.id === open)
  return (
    <>
      <div className="card table-card"><DataTable compact rows={list.map(l => ({ _id: l.id, at: time(l.at), method: l.method, path: l.path, status: l.status }))} onRowClick={r => setOpen(String(r._id))} highlight={r => r._id === open} empty="No calls yet."
        cols={[{ key: 'at', label: 'Time' }, { key: 'method', label: 'Method' }, { key: 'path', label: 'Path', render: r => <code>{String(r.path)}</code> }, { key: 'status', label: 'Response', render: r => <Badge tone={Number(r.status) < 300 ? 'green' : 'red'}>{String(r.status)}</Badge> }]} /></div>
      {x && <div className="api-res" data-testid="einv-log-detail">
        <span className={cx('api-status', x.status < 300 ? 'ok' : 'bad')}>{x.method} {x.path} · {x.status}</span>
        <pre>{x.request ? `Request\n${JSON.stringify(x.request, null, 2)}\n\n` : ''}Response{'\n'}{JSON.stringify(x.response, null, 2)}</pre>
      </div>}
      <p className="small muted">Calls between PROfixs and the ASP for this company. In production they run on the PROfixs server, and status changes arrive by signed webhooks.</p>
    </>
  )
}
