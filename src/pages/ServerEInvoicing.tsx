import { Fragment, useEffect, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { AlertTriangle, CheckCircle2, FileCode2, PlugZap, Users, FileText, KeyRound, Download, Copy } from 'lucide-react'
import { useApp } from '../lib/store'
import { eInvoicingOnServer, eInvSettingsOnServer, customerPeppolOnServer, eInvDocOnServer, eInvXmlOnServer, tallyKeyOnServer, revokeTallyKeyOnServer, tallyVouchersOnServer, type SEInvoicing, type SEInvSettings } from '../lib/server'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, EmptyState } from '../components/ui'
import { cx, downloadText, fmtAED, fmtDate, today } from '../lib/util'
import { plainAttr, t as tr, tf, tfParts, tAttr } from '../lib/i18n'
import { tIssue } from '../lib/einvWords'
import { onReceivedEInvoices } from '../lib/einvReceived'
import { EInvReceived } from '../components/EInvReceived'
import { EInvSendBox, EInvConnectionSetup, einvTone } from '../components/EInvSend'
import { docFile } from '../lib/fileName'

/* E-invoicing on the server, "ready to send" (the owner's choice, 9 Dec): the ASP the company appointed, the seller details
   PINT AE needs, the go-live date and each customer's Peppol status are saved on the server, and every invoice and credit
   note is checked against the mandatory fields. Nothing leaves PROfixs until a provider's account and its key are connected in
   Setup and sending is switched on, so no document ever shows a status it has not reached. */
type Tab = 'documents' | 'received' | 'customers' | 'setup'
const blank = (): SEInvSettings => ({ asp: 'wafeq', appointed: false, licenceNo: '', licenceType: 'TL', legalName: '', address: '', city: '', emirate: '', goLive: null, tallyCompany: '', tallySalesLedger: 'Sales', tallyVatLedger: 'Output VAT @ 5%' })

export function ServerEInvoicingPage() {
  const { idx } = useApp()
  const [d, setD] = useState<SEInvoicing | null>(null)
  const [tab, setTab] = useState<Tab | null>(null)
  useEffect(() => { eInvoicingOnServer().then(setD, () => setD(null)) }, [idx.data])
  // a notification of supplier e-invoices opens their tab
  useEffect(() => onReceivedEInvoices(() => setTab('received')), [])
  if (!d) return <div><PageHeader title="E-Invoicing" /><p className="muted">{tr('Loading…')}</p></div>
  const t = tab ?? (d.settings ? 'documents' : 'setup')
  const ready = d.docs.filter(x => x.ready).length, fix = d.docs.length - ready
  return (
    <div>
      <PageHeader title="E-Invoicing" subtitle={<span className="muted">{tr("UAE e-invoicing (Peppol PINT AE) through your Accredited Service Provider. Set up the details every e-invoice needs; each invoice and credit note is checked against the Ministry of Finance's mandatory fields, with the fix for anything missing.")}</span>} />
      {/* step 3B (21 Dec): once sending is on, the banner says where documents go; off, it reads as before */}
      {d.connection?.sending && !d.connection.tally && d.connection.provider === 'http' ? <div className="einv-banner small" role="status" data-testid={d.connected ? 'einv-live' : 'einv-sandbox'}><PlugZap size={15} aria-hidden /> <b>{tf(d.connected ? 'Connected to {name}.' : 'Sending to the test system (sandbox) of {name}.', { name: d.connection.providerName })}</b> {tr(d.connected ? 'Documents sent from here are real e-invoices: delivered over Peppol and reported to the FTA.' : 'Every status is marked as a test, and nothing counts for Peppol or the FTA.')}</div>
      : d.connection?.sending && !d.connection.tally ? <div className="einv-banner small" role="status" data-testid="einv-test-sending"><PlugZap size={15} aria-hidden /> <b>{tr('Sending to the test connection.')}</b> {tr('Nothing leaves PROfixs: it checks each document as an ASP would, and every status it gives is marked as a test. Your ASP is connected once it is chosen and its sandbox key arrives.')}</div>
      : <div className="einv-banner small" role="status" data-testid="einv-not-connected"><PlugZap size={15} aria-hidden /> {d.settings?.asp === 'tally'
        ? <><b>{tr('Sending through TallyPrime.')}</b> {tr('Tally takes the ready invoices and credit notes from the voucher feed (or the file below) and its own e-invoicing sends them. Nothing is sent to Peppol or the FTA from PROfixs itself.')}</>
        : <><b>{tr('Ready to send, not sending.')}</b> {tr('Nothing is sent to an ASP, Peppol or the FTA from here until your ASP account and its API key are connected.')} {d.settings ? tf('Appointed ASP: {name}.', { name: d.asps.find(a => a.id === d.settings!.asp)?.name ?? '' }) : tr('Choose your ASP under Setup.')}</>}</div>}
      <div className="kpis kpis-4">
        <Kpi icon={<CheckCircle2 size={18} />} label="Ready to send" value={String(ready)} sub={tf('of {n} documents from {date}', { n: d.docs.length, date: fmtDate(d.from) })} tone="green" testid="einv-ready" />
        <Kpi icon={<AlertTriangle size={18} />} label="To fix first" value={String(fix)} sub="missing or wrong mandatory fields" tone={fix ? 'amber' : 'teal'} testid="einv-fix" onClick={() => setTab('documents')} />
        <Kpi icon={<Users size={18} />} label="Customers ready" value={`${d.customers.filter(c => c.ready).length} / ${d.customers.length}`} sub="valid TRN and emirate" tone="blue" onClick={() => setTab('customers')} />
        <Kpi icon={<FileText size={18} />} label="Need a PDF copy" value={String(d.docs.filter(x => x.pdfCopy).length)} sub="buyer not on Peppol, or export" />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">
        {(['documents', 'received', 'customers', 'setup'] as Tab[]).map(k => <button key={k} role="tab" aria-selected={t === k} className={cx(t === k && 'on')} onClick={() => setTab(k)} data-testid={`einv-tab-${k}`}>{tr(k === 'documents' ? 'Documents' : k === 'received' ? 'Received' : k === 'customers' ? 'Customers' : 'Setup')}</button>)}
      </div></div>
      {t === 'documents' && d.settings?.asp === 'tally' && <TallyDownload d={d} />}
      {t === 'documents' && <Documents d={d} />}
      {t === 'received' && <EInvReceived c={d.connection ?? null} canEdit={d.canEdit} onSetup={() => setTab('setup')} />}
      {t === 'customers' && <Customers d={d} />}
      {t === 'setup' && <Setup d={d} onSaved={() => setTab('documents')} />}
    </div>
  )
}

function Documents({ d }: { d: SEInvoicing }) {
  const { idx } = useApp()
  const [open, setOpen] = useState('')
  const x = d.docs.find(r => `${r.kind}:${r.id}` === open)
  // step 3B: the e-invoice status column, once sending has been used
  const sending = !!d.connection?.sending || d.docs.some(r => r.send?.status)
  const xml = (kind: 'invoice' | 'credit-note', id: string, no: string, customer: string) => void eInvXmlOnServer(kind, id).then(s => downloadText(`${docFile(idx.data.company, { no, party: customer })}.xml`, s, 'application/xml;charset=utf-8'))
  return <>
    <Section title={tf('Invoices and credit notes from {date}', { date: fmtDate(d.from) })}>
      <div data-testid="einv-docs"><DataTable compact tools rows={d.docs.map(r => ({ _id: `${r.kind}:${r.id}`, no: r.no, kind: tr(r.kind === 'invoice' ? 'Invoice' : 'Credit note'), date: r.date, customer: r.customer, total: r.total, endpoint: r.endpoint, ok: r.ready, check: r.ready ? tr('Ready') : tf('{n} to fix', { n: r.issues.length }), pdf: r.pdfCopy ? tr('Yes') : '', einv: r.send?.label ?? 'Not sent', einvStatus: r.send?.status ?? '' }))}
        onRowClick={r => setOpen(String(r._id))} rowName={r => String(r.no)}
        cols={[{ key: 'no', label: 'No.' }, { key: 'kind', label: 'Type' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'total', label: 'Total', type: 'aed' },
          { key: 'endpoint', label: 'Buyer endpoint', render: r => <code className="small">{String(r.endpoint)}</code> }, { key: 'pdf', label: 'PDF copy' },
          { key: 'check', label: 'Check', render: r => <Badge tone={r.ok ? 'green' : 'amber'}>{String(r.check)}</Badge> },
          ...(sending ? [{ key: 'einv', label: 'E-invoice', render: (r: Record<string, unknown>) => <span data-testid={`einv-doc-status-${String(r.no)}`}><Badge tone={einvTone(String(r.einvStatus))}>{tr(String(r.einv))}</Badge></span> }] : [])]}
        empty={<EmptyState title="No documents to check">{tr('Invoices and credit notes dated from the go-live date appear here.')}</EmptyState>} /></div>
    </Section>
    {x && <Section title={`${x.no} · ${x.customer} · ${fmtAED(x.total)}`} actions={<Btn icon={<FileCode2 size={15} />} onClick={() => xml(x.kind, x.id, x.no, x.customer)} data-testid="einv-xml">Download PINT AE XML</Btn>}>
      {x.ready ? <p className="small" data-testid="einv-doc-ready"><CheckCircle2 size={14} aria-hidden /> {tr('Every mandatory field is there.')} {d.settings?.asp === 'tally' ? tr('It is in the Tally voucher feed, and Tally sends it.') : x.send?.status ? '' : d.connection?.sending ? tr(d.connection.provider === 'http' ? 'Press Send to hand it to the provider.' : 'Press Send to hand it to the test connection.') : tr('It will go to the ASP once the account is connected.')}</p>
        : <div className="einv-issues" role="alert" data-testid="einv-issues"><b><AlertTriangle size={15} aria-hidden /> {tr('Fix these before it can be sent:')}</b><ul>{x.issues.map((i, n) => <li key={n}><b>{tIssue(i.field)}</b>: {tIssue(i.message)} <span className="muted">{tIssue(i.fix)}</span></li>)}</ul></div>}
      {x.pdfCopy && <p className="small einv-pdf"><FileText size={14} aria-hidden /> {tr('The buyer is not on Peppol (or is an export buyer): the e-invoice goes to the FTA only, so also give them the printed tax invoice.')}</p>}
      {x.send && d.connection && !d.connection.tally && <EInvSendBox kind={x.kind} docId={x.id} no={x.no} send={x.send} blocked={d.connection.blocked} sandbox={d.connection.provider === 'http'} />}
    </Section>}
  </>
}

function Customers({ d }: { d: SEInvoicing }) {
  const { busy, serverAct, openDrawer } = useApp()
  return (
    <Section title="Customers">
      <p className="small muted">{tr('A UAE customer needs a 15-digit TRN and an emirate. Set whether they are registered on Peppol: a customer not on it yet gets the FTA-only endpoint, and a printed copy too.')}</p>
      <div data-testid="einv-customers"><DataTable compact tools rows={d.customers.map(c => ({ _id: c.id, code: c.code, name: c.name, trn: c.trn, trnOk: c.trnOk, emirate: c.emirate, emOk: c.emirateOk, peppol: c.peppol, endpoint: c.endpoint, ready: c.ready }))}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Customer', render: r => <button className="link" onClick={() => openDrawer({ kind: 'party-edit', type: 'customers', id: String(r._id) })}>{String(r.name)}</button> },
          { key: 'trn', label: 'TRN', render: r => <span className={r.trnOk ? '' : 'neg'}>{String(r.trn) || '—'}</span> }, { key: 'emirate', label: 'Emirate', render: r => <span className={r.emOk ? '' : 'neg'}>{r.emirate ? tr(String(r.emirate)) : tr('Not a UAE emirate')}</span> },
          { key: 'peppol', label: 'On Peppol', render: r => d.canEdit && r.peppol !== 'Export' ? <select value={r.peppol === 'Registered' ? 'yes' : r.peppol === 'Not yet' ? 'no' : ''} disabled={busy} aria-label={plainAttr(tf('Peppol for {name}', { name: String(r.name) }))} data-testid={`einv-peppol-${r._id}`}
            onChange={e => void serverAct(() => customerPeppolOnServer(String(r._id), (e.target.value || null) as 'yes' | 'no' | null), 'Peppol status saved.')}><option value="">{tr('Not checked')}</option><option value="yes">{tr('Registered')}</option><option value="no">{tr('Not yet')}</option></select> : tr(String(r.peppol)) },
          { key: 'endpoint', label: 'Endpoint', render: r => <code className="small">{String(r.endpoint)}</code> }, { key: 'ready', label: 'Ready', render: r => <Badge tone={r.ready ? 'green' : 'amber'}>{r.ready ? 'Ready' : 'Fix first'}</Badge> }]} /></div>
    </Section>
  )
}

function Setup({ d, onSaved }: { d: SEInvoicing; onSaved: () => void }) {
  const { busy, serverAct } = useApp()
  const [f, setF] = useState<SEInvSettings>(d.settings ?? blank())
  const set = (p: Partial<SEInvSettings>) => setF({ ...f, ...p })
  const changed = JSON.stringify(f) !== JSON.stringify(d.settings ?? blank())
  const ro = !d.canEdit
  return (
    <Section title="Setup">
      <div className="form-grid" data-testid="einv-setup">
        <Field label="Accredited Service Provider" required><select value={f.asp} disabled={ro} onChange={e => set({ asp: e.target.value as SEInvSettings['asp'] })} data-testid="einv-asp">{d.asps.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Appointed in EmaraTax"><label className="chk"><input type="checkbox" checked={f.appointed} disabled={ro} onChange={e => set({ appointed: e.target.checked })} data-testid="einv-appointed" /> {tr('We have selected this ASP in EmaraTax')}</label></Field>
        <Field label="Trade licence number" required><input value={f.licenceNo} disabled={ro} onChange={e => set({ licenceNo: e.target.value })} placeholder="CN-1234567" data-testid="einv-licence" /></Field>
        <Field label="Registration type"><select value={f.licenceType} disabled={ro} onChange={e => set({ licenceType: e.target.value as SEInvSettings['licenceType'] })}><option value="TL">{tr('Trade licence')}</option><option value="EID">{tr('Emirates ID')}</option><option value="PAS">{tr('Passport')}</option><option value="CD">{tr('Cabinet decision')}</option></select></Field>
        <Field label="Legal name" hint="As on the trade licence. Blank uses the company name."><input value={f.legalName} disabled={ro} onChange={e => set({ legalName: e.target.value })} data-testid="einv-legal" /></Field>
        <Field label="Registered address" required><input value={f.address} disabled={ro} onChange={e => set({ address: e.target.value })} placeholder={tAttr('Office 12, Al Quoz 3')} data-testid="einv-address" /></Field>
        <Field label="City"><input value={f.city} disabled={ro} onChange={e => set({ city: e.target.value })} placeholder={tAttr('Dubai')} data-testid="einv-city" /></Field>
        <Field label="Emirate" required><select value={f.emirate} disabled={ro} onChange={e => set({ emirate: e.target.value })} data-testid="einv-emirate"><option value="">{tr('Choose…')}</option>{d.emirates.map(x => <option key={x.code} value={x.code}>{tr(x.name)}</option>)}</select></Field>
        <Field label="Go-live date" hint="Invoices dated from this day are checked, and sent once the ASP is connected."><input type="date" value={f.goLive ?? ''} disabled={ro} min="2020-01-01" onChange={e => set({ goLive: e.target.value || null })} data-testid="einv-golive" /></Field>
        {f.asp === 'tally' && <>
          <Field label="Tally company name" hint="The company in TallyPrime the vouchers go into. Blank uses the one open in Tally."><input value={f.tallyCompany} disabled={ro} onChange={e => set({ tallyCompany: e.target.value })} placeholder={tAttr('Delmon Trading LLC')} data-testid="einv-tally-company" /></Field>
          <Field label="Tally sales ledger" required hint="Spelt as in Tally."><input value={f.tallySalesLedger} disabled={ro} onChange={e => set({ tallySalesLedger: e.target.value })} data-testid="einv-tally-sales" /></Field>
          <Field label="Tally output VAT ledger" required hint="Spelt as in Tally."><input value={f.tallyVatLedger} disabled={ro} onChange={e => set({ tallyVatLedger: e.target.value })} data-testid="einv-tally-vat" /></Field>
        </>}
      </div>
      {!(f.asp !== 'tally' && d.connection?.provider === 'http') && <p className="small muted">{tr(d.asps.find(a => a.id === f.asp)?.price ?? '')}. {tr(f.asp === 'tally'
        ? 'Customers are matched to Tally ledgers by name, so keep each customer ledger in Tally named as the customer is here.'
        : 'Connecting the account (API key) is done once the ASP contract is signed; until then nothing is sent.')}</p>}
      {d.canEdit && changed && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => eInvSettingsOnServer(f), 'E-invoicing setup saved. Every document is checked against it.').then(r => { if (r) onSaved() })} data-testid="einv-save">Save setup</Btn>}
      {!d.canEdit && <p className="small muted">{tr('Only Finance can change the setup.')}</p>}
      {d.settings?.asp === 'tally' && <TallyFeed d={d} />}
      {d.settings && d.settings.asp !== 'tally' && d.connection && <EInvConnectionSetup c={d.connection} canEdit={d.canEdit} />}
    </Section>
  )
}

/** The voucher file for Tally, for a Finance user who imports it in TallyPrime by hand. */
function TallyDownload({ d }: { d: SEInvoicing }) {
  const { toast } = useApp()
  const [from, setFrom] = useState(d.from), [to, setTo] = useState(today())
  const [busy, setBusy] = useState(false)
  const ready = d.docs.filter(x => x.ready && x.date >= from && x.date <= to).length
  const get = () => { setBusy(true); void tallyVouchersOnServer(from, to).then(r => { downloadText(r.name, r.xml, 'application/xml;charset=utf-8'); toast('ok', `${r.count} voucher${r.count === 1 ? '' : 's'} for Tally${r.notReady ? `; ${r.notReady} not ready and left out` : ''}.`) }, e => toast('err', (e as Error).message)).finally(() => setBusy(false)) }
  return (
    <Section title="Vouchers for Tally" actions={ready > 0 ? <Btn icon={<Download size={15} />} disabled={busy} onClick={get} data-testid="einv-tally-download">{tr('Download for Tally')} ({ready})</Btn> : undefined}>
      <div className="toolbar slim" data-testid="einv-tally-range">
        <Field label="From"><input type="date" value={from} min={d.from} onChange={e => setFrom(e.target.value || d.from)} data-testid="einv-tally-from" /></Field>
        <Field label="To"><input type="date" value={to} onChange={e => setTo(e.target.value || today())} data-testid="einv-tally-to" /></Field>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} min={d.from} />
      </div>
      <p className="small muted">{ready ? tf("{n} ready invoices and credit notes in these dates, as TallyPrime Sales and Credit Note vouchers. In Tally: Import › Transactions, then send them from Tally's e-invoicing.", { n: ready }) : tr('No ready documents in these dates. Fix the documents below first.')}</p>
    </Section>
  )
}

/** The key Tally calls the voucher feed with. It is shown once; only Finance creates, replaces or revokes it. */
function TallyFeed({ d }: { d: SEInvoicing }) {
  const { busy, serverAct, toast } = useApp()
  const [shown, setShown] = useState('')
  const url = `${window.location.origin}${d.tallyFeedPath}`
  const make = () => void serverAct(async () => { const r = await tallyKeyOnServer(); setShown(r.key); return r }, d.tallyKey ? 'New key made. The old key no longer works.' : 'Feed key made. Copy it now: it is shown once.')
  const copy = (v: string) => void navigator.clipboard?.writeText(v).then(() => toast('ok', 'Copied.'), () => toast('err', 'Copy did not work. Select the text and copy it.'))
  return (
    <div className="einv-tally" data-testid="einv-tally-feed">
      <h4><KeyRound size={15} aria-hidden /> {tr('Tally voucher feed')}</h4>
      <p className="small muted">{tfParts("Tally (a TDL, a scheduled script or your Tally partner's connector) calls this address with the key, and gets the ready invoices and credit notes as TallyPrime import XML. Add {range} for a date range. A second import of the same document updates it in Tally instead of adding it again.", { range: <code>?from=YYYY-MM-DD&amp;to=YYYY-MM-DD</code> }).map((x, i) => <Fragment key={i}>{x}</Fragment>)}</p>
      <p className="small"><code data-testid="einv-tally-url">GET {url}</code> <button className="link" onClick={() => copy(url)} aria-label={tAttr('Copy the feed address')}><Copy size={13} aria-hidden /></button><br /><code>Authorization: Bearer &lt;key&gt;</code></p>
      {shown && <div className="einv-key" role="status" data-testid="einv-tally-key-shown"><b>{tr('Your key, shown once:')}</b> <code>{shown}</code> <Btn size="sm" icon={<Copy size={13} />} onClick={() => copy(shown)}>Copy</Btn><div className="small muted">{tr('Keep it with Tally only. If it is lost, make a new one.')}</div></div>}
      {d.tallyKey
        ? <p className="small" data-testid="einv-tally-key-status">{tfParts('Key {key} made by {who} on {date}.', { key: <code>{d.tallyKey.hint}</code>, who: d.tallyKey.createdBy, date: fmtDate(d.tallyKey.createdAt.slice(0, 10)) }).map((x, i) => <Fragment key={i}>{x}</Fragment>)} {d.tallyKey.lastUsedAt ? tf('Last used by Tally on {date}.', { date: fmtDate(d.tallyKey.lastUsedAt.slice(0, 10)) }) : tr('Not used yet.')}</p>
        : <p className="small muted" data-testid="einv-tally-key-status">{tr('No key yet: the feed answers no one.')}</p>}
      {d.canEdit && <div className="row gap">
        {!d.tallyKey && <Btn variant="primary" icon={<KeyRound size={15} />} disabled={busy} onClick={make} data-testid="einv-tally-key-new">Create feed key</Btn>}
        {d.tallyKey && <Btn icon={<KeyRound size={15} />} disabled={busy} onClick={make} data-testid="einv-tally-key-rotate">Replace key</Btn>}
        {d.tallyKey && <Btn variant="danger" disabled={busy} onClick={() => { setShown(''); void serverAct(() => revokeTallyKeyOnServer(), 'Key revoked. Tally can no longer read the feed.') }} data-testid="einv-tally-key-revoke">Revoke key</Btn>}
      </div>}
    </div>
  )
}

/** The e-invoice check on one invoice or credit note, on the server. */
export function ServerEInvoicePanel({ kind, docId }: { kind: 'invoice' | 'credit-note'; docId: string }) {
  const { idx, navigate, can } = useApp()
  const [c, setC] = useState<Awaited<ReturnType<typeof eInvDocOnServer>> | null>(null)
  useEffect(() => { if (can('finance', 'view')) eInvDocOnServer(kind, docId).then(setC, () => setC(null)) }, [idx.data, kind, docId, can])
  if (!c || (idx.data.company.country ?? 'ae').toLowerCase() !== 'ae') return null
  const open = () => navigate({ module: 'finance', page: 'einvoicing' })
  return (
    <Section title={<span>{tr('E-invoice (PINT AE)')} <Badge tone={c.ready ? 'green' : 'amber'}>{c.ready ? 'Ready to send' : 'Fix first'}</Badge></span>}>
      <div data-testid="einv-panel">
        {!c.configured ? <p className="small muted">{tr('E-invoicing is not set up yet.')} <button className="link" onClick={open}>{tr('Set it up')}</button></p>
          : c.beforeGoLive ? <p className="small muted" data-testid="einv-before">{tf('Dated before e-invoicing goes live on {date}, so it is not sent.', { date: fmtDate(c.goLive ?? today()) })}</p>
            : <>
              {c.ready ? <p className="small">{c.tally ? tr('Every mandatory field is there. It is in the Tally voucher feed; Tally sends it from its own e-invoicing.') : c.send?.status ? tr('Every mandatory field is there.') : c.connection?.sending ? tr(c.connection.provider === 'http' ? 'Every mandatory field is there. Press Send to hand it to the provider.' : 'Every mandatory field is there. Press Send to hand it to the test connection.') : tf('Every mandatory field is there. It goes to {asp} once the account is connected; nothing has been sent yet.', { asp: c.asp ?? tr('the ASP') })}</p>
                : <div className="einv-issues" role="alert"><b><AlertTriangle size={15} aria-hidden /> {tr('Fix these before it can be sent:')}</b><ul>{c.issues.map((i, n) => <li key={n}><b>{tIssue(i.field)}</b>: {tIssue(i.message)} <span className="muted">{tIssue(i.fix)}</span></li>)}</ul></div>}
              {c.pdfCopy && <p className="small einv-pdf"><FileText size={14} aria-hidden /> {tr('The buyer is not on Peppol (or is an export buyer): also give them the printed tax invoice.')}</p>}
              <p className="small muted">{tr('Buyer endpoint')} <code>{c.endpoint}</code> · {tr('transaction type')} <code>{c.transactionType}</code></p>
              {c.send && !c.tally && (c.send.status || c.connection?.sending) && <EInvSendBox kind={kind} docId={docId} send={c.send} blocked={c.connection?.blocked ?? ''} sandbox={c.connection?.provider === 'http'} />}
            </>}
      </div>
    </Section>
  )
}
