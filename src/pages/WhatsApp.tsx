import { tStatus, tAttr } from '../lib/i18n'
import { RichText, RichView } from '../components/RichText'
import { useState } from 'react'
import { MessageCircle, PlugZap, ScrollText, FileText, Users, Send, CheckCheck, AlertTriangle, Smartphone, Cloud, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  GRAPH_BASE, WA_KIND_LABEL, WA_VARS, WA_VAR_LABEL, addTemplate, connectWhatsApp, contactOf, disconnectWhatsApp, fillTemplate, removeTemplate, sendTest, setContact,
  showNumber, templatesOf, updateWhatsApp, varsIn, waLabel, waSummary, type WaKind, type WaMode, type WaVar,
} from '../lib/whatsapp'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { WaStatusBadge, useWhatsAppPoll, waTime } from '../components/WhatsApp'
import { Badge, Btn, EmptyState, Field, PageHeader, Section } from '../components/ui'
import { cx, fmtDate } from '../lib/util'

type Tab = 'connection' | 'messages' | 'templates' | 'customers' | 'log'
const SAMPLE: Record<WaVar, string> = { customer: 'Al Noor Contracting', contact: 'Omar', company: 'Delmon Trading', docNo: 'INV-0123', date: '2026-12-01', amount: 'AED 4,200.00', dueDate: '2026-12-31', balance: 'AED 4,200.00', validUntil: '2026-12-15', overdue: 'AED 9,850.00', invoices: 'invoices INV-0101, INV-0107', from: '2026-01-01', to: '2026-12-05', payBy: '2026-12-12' }

/** Settings › WhatsApp: connect (manual or Meta Cloud API), templates, customers' numbers and opt-in, and the log. */
export function WhatsAppPage() {
  const { idx, can } = useApp()
  const d = idx.data
  const s = d.whatsapp
  useWhatsAppPoll()
  const [tab, setTab] = useState<Tab>(s ? 'messages' : 'connection')
  const sum = waSummary(d)
  const admin = can('settings', 'create')
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'connection', label: 'Connection', icon: <PlugZap size={14} /> }, { id: 'messages', label: `Messages (${(d.waMessages ?? []).length})`, icon: <MessageCircle size={14} /> },
    { id: 'templates', label: 'Templates', icon: <FileText size={14} /> }, { id: 'customers', label: 'Customer numbers', icon: <Users size={14} /> },
    ...(s?.mode === 'cloud' || (d.waLog ?? []).length ? [{ id: 'log' as Tab, label: 'API log', icon: <ScrollText size={14} /> }] : []),
  ]
  return (
    <div className="settings">
      <PageHeader title="WhatsApp" subtitle={<span className="muted">Send invoices, quotations, statements and payment reminders to customers on WhatsApp. Connect your own WhatsApp by hand, or the Meta WhatsApp Cloud API to send from PROfixs with the PDF attached and see when it is read.</span>} />
      {s && <p className="small einv-conn" data-testid="wa-conn">{s.mode === 'cloud' ? <Cloud size={14} aria-hidden /> : <Smartphone size={14} aria-hidden />} {s.mode === 'cloud' ? <>Connected to the <b>WhatsApp Cloud API</b> ({s.env === 'sandbox' ? 'demo sandbox' : 'live'})</> : <>Set up for <b>manual sending</b> from {s.openWith === 'web' ? 'WhatsApp Web' : 'the WhatsApp app'}</>} · {showNumber(s.number)} · {s.profileName} · since {fmtDate(s.connectedOn)}</p>}
      {s && <div className="kpis kpis-4">
        <Kpi testid="wa-kpi-sent" label="Messages, 30 days" value={String(sum.total)} sub={`${sum.manual} opened in WhatsApp by hand`} icon={<Send size={18} />} onClick={() => setTab('messages')} />
        <Kpi testid="wa-kpi-read" label="Delivered" value={String(sum.delivered)} sub={`${sum.read} read by the customer`} tone="green" icon={<CheckCheck size={18} />} onClick={() => setTab('messages')} />
        <Kpi testid="wa-kpi-failed" label="Failed" value={String(sum.failed)} sub="Check the number and send again" tone={sum.failed ? 'red' : 'teal'} icon={<AlertTriangle size={18} />} onClick={() => setTab('messages')} />
        <Kpi testid="wa-kpi-optin" label="Customers opted in" value={String(sum.optIns)} sub="Agreed to WhatsApp messages" icon={<Users size={18} />} onClick={() => setTab('customers')} />
      </div>}
      <div className="toolbar slim"><div className="seg" role="tablist">{tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} data-testid={`wa-tab-${t.id}`}>{t.icon} {t.label}</button>)}</div></div>
      {tab === 'connection' && <Connection admin={admin} onDone={() => setTab('messages')} />}
      {tab === 'messages' && <Messages />}
      {tab === 'templates' && <Templates admin={admin} />}
      {tab === 'customers' && <Customers admin={admin} />}
      {tab === 'log' && <Log />}
    </div>
  )
}

function Connection({ admin, onDone }: { admin: boolean; onDone: () => void }) {
  const { idx, act, user } = useApp()
  const d = idx.data
  const s = d.whatsapp
  const [mode, setMode] = useState<WaMode>(s?.mode ?? 'manual')
  const [f, setF] = useState({ number: s ? showNumber(s.number) : '', profileName: s?.profileName ?? d.company.name, openWith: s?.openWith ?? 'app', signature: s?.signature ?? d.company.name, phoneNumberId: s?.phoneNumberId ?? '', wabaId: s?.wabaId ?? '', token: '', attachPdf: s?.attachPdf ?? true })
  const [testTo, setTestTo] = useState('')
  const [editing, setEditing] = useState(!s)
  const set = (k: keyof typeof f, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  const connect = () => act(dd => { connectWhatsApp(dd, { mode, ...f, openWith: f.openWith as 'app' | 'web' }, user.id) }, mode === 'cloud' ? 'Connected to the WhatsApp Cloud API. Templates synced from Meta.' : 'WhatsApp is set up. Documents now have a WhatsApp button.') && (setEditing(false), setF(x => ({ ...x, token: '' })), onDone())
  if (s && !editing) return (
    <>
      <Section title="Connection" actions={admin ? <><Btn onClick={() => { setMode(s.mode); setEditing(true) }} data-testid="wa-change">Change</Btn><Btn variant="danger" onClick={() => act(dd => disconnectWhatsApp(dd, user.id), 'WhatsApp disconnected. The message log is kept.')} data-testid="wa-disconnect">Disconnect</Btn></> : undefined}>
        <dl className="kv">
          <div><dt>Way of sending</dt><dd data-testid="wa-mode-shown">{s.mode === 'cloud' ? 'Meta WhatsApp Cloud API' : 'Manual (your own WhatsApp)'}</dd></div>
          <div><dt>Business number</dt><dd>{showNumber(s.number)}</dd></div>
          <div><dt>Profile name</dt><dd>{s.profileName}</dd></div>
          {s.mode === 'cloud' ? <>
            <div><dt>Phone number ID</dt><dd><code>{s.phoneNumberId}</code></dd></div>
            <div><dt>Business account ID</dt><dd><code>{s.wabaId}</code></dd></div>
            <div><dt>Access token</dt><dd>{s.tokenHint} {s.env === 'sandbox' && <Badge tone="amber">Demo sandbox</Badge>}</dd></div>
          </> : <div><dt>Opens in</dt><dd>{s.openWith === 'web' ? 'WhatsApp Web' : 'WhatsApp app (wa.me)'}</dd></div>}
          <div><dt>Connected</dt><dd>{fmtDate(s.connectedOn)} by {d.users.find(u => u.id === s.connectedBy)?.name ?? s.connectedBy}</dd></div>
        </dl>
        {admin && <div className="inline-form">
          {s.mode === 'cloud' && <label className="check"><input type="checkbox" checked={s.attachPdf} onChange={e => act(dd => updateWhatsApp(dd, { attachPdf: e.target.checked }, user.id), e.target.checked ? 'The PDF is attached to invoices, quotations and statements.' : 'Messages go without the PDF.')} data-testid="wa-attach-pdf" /> Attach the PDF to invoices, quotations and statements</label>}
          {s.mode === 'manual' && <label className="tf"><span>Open messages in</span><select value={s.openWith} onChange={e => act(dd => updateWhatsApp(dd, { openWith: e.target.value as 'app' | 'web' }, user.id), 'Saved.')} data-testid="wa-openwith-saved"><option value="app">WhatsApp app</option><option value="web">WhatsApp Web</option></select></label>}
        </div>}
      </Section>
      <Section title="Send a test message">
        <p className="small muted">{s.mode === 'cloud' ? 'Sends the hello_world template to a number, usually your own phone, to check that everything works.' : 'Opens WhatsApp with a test message to a number, usually your own phone.'}</p>
        <div className="inline-form"><input value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="+971 50 123 4567" aria-label={tAttr('Test number')} data-testid="wa-test-to" />
          <Btn perm={['settings', 'create']} variant="primary" icon={<Send size={15} />} disabled={!testTo.trim()} onClick={() => { let ok = false; let txt = ''; let to = ''
            if (act(dd => { const m = sendTest(dd, testTo, user.id); ok = m.status !== 'Failed'; txt = m.text; to = m.to }, () => ok ? (s.mode === 'cloud' ? 'Test message sent. Watch it turn Delivered and Read under Messages.' : 'WhatsApp opened with the test message.') : 'The test failed: see Messages.')) {
              if (s.mode === 'manual') window.open(`https://wa.me/${to}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener'); setTestTo('') } }} data-testid="wa-test-send">Send test</Btn></div>
      </Section>
      <HowItWorks />
    </>
  )
  return (
    <>
      <Section title="How do you want to send?">
        <div className="einv-asps" role="radiogroup" aria-label={tAttr('Way of sending')}>
          <button role="radio" aria-checked={mode === 'manual'} disabled={!admin} className={cx('country-card', mode === 'manual' && 'on')} onClick={() => setMode('manual')} data-testid="wa-mode-manual">
            <b><Smartphone size={15} aria-hidden /> Manual: your own WhatsApp</b><span className="small muted">No Meta account needed. PROfixs fills in the message and opens WhatsApp; you press Send. Free.</span></button>
          <button role="radio" aria-checked={mode === 'cloud'} disabled={!admin} className={cx('country-card', mode === 'cloud' && 'on')} onClick={() => setMode('cloud')} data-testid="wa-mode-cloud">
            <b><Cloud size={15} aria-hidden /> Meta WhatsApp Cloud API</b><span className="small muted">Sends from PROfixs with the PDF attached, using templates approved by Meta, and shows delivered and read. Meta charges per template message.</span></button>
        </div>
        <div className="form-grid">
          <Field label="Business WhatsApp number" hint="With the country code."><input value={f.number} onChange={e => set('number', e.target.value)} placeholder="+971 50 123 4567" disabled={!admin} data-testid="wa-number" /></Field>
          <Field label="Profile name" hint="The name customers see."><input value={f.profileName} onChange={e => set('profileName', e.target.value)} disabled={!admin} data-testid="wa-profile" /></Field>
          {mode === 'manual' ? <>
            <Field label="Open messages in"><select value={f.openWith} onChange={e => set('openWith', e.target.value)} disabled={!admin} data-testid="wa-openwith"><option value="app">WhatsApp app (phone or desktop)</option><option value="web">WhatsApp Web (browser)</option></select></Field>
            <Field label="Signature" hint="Added under each message."><input value={f.signature} onChange={e => set('signature', e.target.value)} disabled={!admin} data-testid="wa-signature" /></Field>
          </> : <>
            <Field label="Phone number ID" hint="Meta App Dashboard › WhatsApp › API Setup."><input value={f.phoneNumberId} onChange={e => set('phoneNumberId', e.target.value)} placeholder="106540352242922" disabled={!admin} data-testid="wa-pnid" /></Field>
            <Field label="WhatsApp Business Account ID"><input value={f.wabaId} onChange={e => set('wabaId', e.target.value)} placeholder="102290129340398" disabled={!admin} data-testid="wa-waba" /></Field>
            <Field label="Permanent access token" hint={s?.tokenHint ? `Current token ${s.tokenHint}. Paste it again to save.` : 'A system user token from Meta Business Settings. Starts with EAA.'}><input type="password" value={f.token} onChange={e => set('token', e.target.value)} placeholder="EAA…" autoComplete="off" disabled={!admin} data-testid="wa-token" /></Field>
            <Field label="Attachments"><label className="check"><input type="checkbox" checked={f.attachPdf} onChange={e => set('attachPdf', e.target.checked)} disabled={!admin} /> Attach the PDF of the document</label></Field>
          </>}
        </div>
        {mode === 'cloud' && <p className="small muted">API: <code>{GRAPH_BASE}/{'{phone-number-id}'}/messages</code>. Only the demo sandbox connects from the browser; in production the token is kept on the PROfixs server and Meta's status updates arrive by webhook.
          {admin && <> <button className="link" onClick={() => setF(x => ({ ...x, number: x.number || '+971 50 555 0100', phoneNumberId: '106540352242922', wabaId: '102290129340398', token: 'EAAdemoSandboxToken7Q2mXk91Lz0p' }))} data-testid="wa-fill-demo">Fill in the demo sandbox details</button></>}</p>}
        {admin ? <div className="inline-form">
          <Btn variant="primary" icon={<PlugZap size={15} />} onClick={connect} data-testid="wa-connect">{mode === 'cloud' ? 'Connect to Meta' : 'Save and switch on'}</Btn>
          {s && <Btn onClick={() => setEditing(false)}>Cancel</Btn>}
        </div> : <p className="small muted">Only an Owner can connect WhatsApp.</p>}
      </Section>
      <HowItWorks />
    </>
  )
}

function HowItWorks() {
  return <Section title="How it works">
    <ol className="small einv-how">
      <li>Open an invoice, a sent quotation, a customer's statement or a payment reminder and click <b>WhatsApp</b>. A popup shows the number, the message and the PDF.</li>
      <li><b>Manual:</b> click Open in WhatsApp. WhatsApp opens with the message filled in; press Send there. PROfixs logs it under Messages.</li>
      <li><b>Cloud API:</b> click Send on WhatsApp. It goes at once from your business number, with the PDF, and turns Delivered and then Read as the customer opens it.</li>
      <li>Meta's rules: a business may message a customer only after they agree (opt-in), and outside a chat the customer started in the last 24 hours only approved templates can be sent.</li>
    </ol>
  </Section>
}

function Messages() {
  const { idx, openDrawer } = useApp()
  const d = idx.data
  const [filter, setFilter] = useState('All')
  const [open, setOpen] = useState<string | null>(null)
  const list = [...(d.waMessages ?? [])].sort((a, b) => b.at.localeCompare(a.at)).filter(m => filter === 'All' || (filter === 'Failed' ? m.status === 'Failed' : WA_KIND_LABEL[m.kind] === filter || (filter === 'Other' && m.kind === 'document')))
  const x = list.find(m => m.id === open)
  const cust = (id?: string) => d.customers.find(c => c.id === id)?.name ?? ''
  if (!(d.waMessages ?? []).length) return <EmptyState title="No WhatsApp messages yet">Open an invoice and click WhatsApp to send the first one.</EmptyState>
  return <>
    <div className="toolbar slim"><div className="seg">{['All', 'Invoice', 'Quotation', 'Statement', 'Payment reminder', ...((d.waMessages ?? []).some(m => m.kind === 'document') ? ['Other'] : []), 'Failed'].map(k => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)} data-testid={`wa-filter-${k.split(' ')[0].toLowerCase()}`}>{tStatus(k)}</button>)}</div></div>
    <div className="card table-card" data-testid="wa-messages"><DataTable compact onRowClick={r => setOpen(String(r._id))} highlight={r => r._id === open} empty="Nothing here."
      rows={list.map(m => ({ _id: m.id, at: waTime(m.at), kind: waLabel(m), doc: m.docNo ?? '', cust: cust(m.customerId), to: showNumber(m.to), via: m.via === 'cloud' ? 'Cloud API' : 'Manual', status: m.status, by: d.users.find(u => u.id === m.by)?.name ?? '' }))}
      cols={[{ key: 'at', label: 'Time' }, { key: 'kind', label: 'Type' }, { key: 'doc', label: 'Document' }, { key: 'cust', label: 'Customer' }, { key: 'to', label: 'To' }, { key: 'via', label: 'Sent by' },
        { key: 'status', label: 'Status', render: r => <WaStatusBadge status={r.status as never} /> }, { key: 'by', label: 'User' }]} /></div>
    {x && <Section title={<>{waLabel(x)} {x.docNo ?? ''}{x.to ? ` to ${showNumber(x.to)}` : ''} <WaStatusBadge status={x.status} /></>} actions={<>
      {x.kind === 'invoice' && x.docId && d.invoices.some(i => i.id === x.docId) && <Btn onClick={() => openDrawer({ kind: 'invoice', id: x.docId! })}>Open the invoice</Btn>}
      {x.kind === 'quotation' && x.docId && <Btn onClick={() => openDrawer({ kind: 'quote', id: x.docId! })}>Open the quotation</Btn>}</>}>
      <div className="wa-detail" data-testid="wa-detail">
        <div className="wa-bubble"><RichView text={x.text} format="whatsapp" />{x.attachment && <span className="small">📎 {x.attachment}</span>}</div>
        <ol className="einv-events">{[...x.events].reverse().map((e, i) => <li key={i}><span className="muted small">{waTime(e.at)}</span> <b>{e.status}</b>{e.note ? <span className="small muted"> · {e.note}</span> : null}</li>)}</ol>
        {x.error && <p className="small bad-text" role="alert">{x.error}</p>}
        {x.wamid && <p className="small muted">Message id <code>{x.wamid}</code></p>}
      </div>
    </Section>}
  </>
}

function Templates({ admin }: { admin: boolean }) {
  const { idx, act, user } = useApp()
  const d = idx.data
  const list = templatesOf(d)
  const cloud = d.whatsapp?.mode === 'cloud'
  const [adding, setAdding] = useState(false)
  const [f, setF] = useState<{ label: string; kind: WaKind; language: 'en' | 'ar'; body: string; vars: WaVar[]; pdf: boolean }>({ label: '', kind: 'invoice', language: 'en', body: 'Dear {{1}}, ', vars: ['contact'], pdf: true })
  const n = varsIn(f.body)
  const vars = Array.from({ length: n }, (_, i) => f.vars[i] ?? 'customer')
  return <>
    <Section title={`Templates (${list.length})`} actions={admin && !adding ? <Btn icon={<Plus size={15} />} onClick={() => setAdding(true)} data-testid="wa-tpl-new">New template</Btn> : undefined}>
      <p className="small muted">{cloud ? 'With the Cloud API, a message to a customer who has not written to you in the last 24 hours must use a template Meta has approved. A new template goes to Meta for review first.' : 'Templates fill in the message for you. In manual mode you can still change the words before WhatsApp opens.'}</p>
      <div data-testid="wa-templates"><DataTable compact rows={list.map(t => ({ _id: t.id, label: t.label, name: t.name, kind: WA_KIND_LABEL[t.kind], lang: t.language === 'ar' ? 'Arabic' : 'English', pdf: t.pdf ? 'PDF' : '', status: t.status, preview: fillTemplate(t, SAMPLE), custom: t.custom ? 'yes' : '' }))}
        cols={[{ key: 'label', label: 'Template' }, { key: 'name', label: 'Name at Meta', render: r => <code>{String(r.name)}</code> }, { key: 'kind', label: 'Used for' }, { key: 'lang', label: 'Language' }, { key: 'pdf', label: 'Attachment' },
          { key: 'status', label: 'Status', render: r => <Badge tone={r.status === 'Approved' ? 'green' : r.status === 'In review' ? 'amber' : 'red'}>{String(r.status)}</Badge> },
          { key: 'preview', label: 'Message (sample values)', render: r => <span className="small wa-preview" dir={r.lang === 'Arabic' ? 'rtl' : undefined}><RichView as="span" format="whatsapp" text={String(r.preview)} /></span> },
          { key: 'x', label: '', noSort: true, noCsv: true, render: r => admin && r.custom ? <button className="icon-btn" aria-label={`Remove ${r.label}`} onClick={() => act(dd => removeTemplate(dd, String(r._id), user.id), 'Template removed.')}><Trash2 size={14} /></button> : null }]} /></div>
    </Section>
    {adding && <Section title="New template">
      <div className="form-grid">
        <Field label="Name"><input value={f.label} onChange={e => setF({ ...f, label: e.target.value })} placeholder={tAttr('Order confirmation')} data-testid="wa-tpl-label" /></Field>
        <Field label="Used for"><select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as WaKind })} data-testid="wa-tpl-kind">{(['invoice', 'quotation', 'statement', 'reminder'] as WaKind[]).map(k => <option key={k} value={k}>{WA_KIND_LABEL[k]}</option>)}</select></Field>
        <Field label="Language"><select value={f.language} onChange={e => setF({ ...f, language: e.target.value as 'en' | 'ar' })}><option value="en">English</option><option value="ar">Arabic</option></select></Field>
        <Field label="Attachment"><label className="check"><input type="checkbox" checked={f.pdf} onChange={e => setF({ ...f, pdf: e.target.checked })} /> Send the PDF with it</label></Field>
        <Field label="Message" wide hint="Put {{1}}, {{2}} … where a value from the document goes, then choose what fills each one."><RichText format="whatsapp" rows={4} value={f.body} onChange={body => setF(x => ({ ...x, body }))} data-testid="wa-tpl-body" /></Field>
        {vars.map((v, i) => <Field key={i} label={`{{${i + 1}}} is`}><select value={v} onChange={e => { const nv = [...vars]; nv[i] = e.target.value as WaVar; setF({ ...f, vars: nv }) }} data-testid={`wa-tpl-var-${i + 1}`}>{WA_VARS.map(x => <option key={x} value={x}>{WA_VAR_LABEL[x]}</option>)}</select></Field>)}
      </div>
      {n > 0 && <p className="small"><b>Preview:</b> <RichView as="span" className="wa-preview" format="whatsapp" text={fillTemplate({ body: f.body, vars }, SAMPLE)} /></p>}
      <div className="inline-form">
        <Btn variant="primary" onClick={() => { if (act(dd => { addTemplate(dd, { ...f, vars }, user.id) }, cloud ? 'Template sent to Meta for review. It is usually approved within minutes.' : 'Template added.')) { setAdding(false); setF({ label: '', kind: 'invoice', language: 'en', body: 'Dear {{1}}, ', vars: ['contact'], pdf: true }) } }} data-testid="wa-tpl-save">{cloud ? 'Submit to Meta' : 'Add template'}</Btn>
        <Btn onClick={() => setAdding(false)}>Cancel</Btn>
      </div>
    </Section>}
  </>
}

function Customers({ admin }: { admin: boolean }) {
  const { idx } = useApp()
  const d = idx.data
  const list = d.customers.filter(c => !c.internal)
  return <Section title="Customers' WhatsApp numbers">
    <p className="small muted">The mobile number each customer uses on WhatsApp, and whether they agreed to get messages from you. Meta requires the agreement before a business sends to a number; the date and who recorded it are kept.</p>
    <table className="dt" data-testid="wa-customers"><thead><tr><th>Customer</th><th>Phone on file</th><th>WhatsApp number</th><th>Agreed to messages</th><th>Last message</th><th></th></tr></thead>
      <tbody>{list.map(c => <CustomerRow key={c.id} id={c.id} admin={admin} />)}</tbody></table>
  </Section>
}
function CustomerRow({ id, admin }: { id: string; admin: boolean }) {
  const { idx, act, user } = useApp()
  const d = idx.data
  const c = d.customers.find(x => x.id === id)!
  const k = contactOf(d, id)
  const [num, setNum] = useState(k.number ? showNumber(k.number) : '')
  const [opt, setOpt] = useState(k.optIn)
  const last = (d.waMessages ?? []).filter(m => m.customerId === id).sort((a, b) => b.at.localeCompare(a.at))[0]
  const dirty = (num.trim() ? showNumber(num) : '') !== (k.number ? showNumber(k.number) : '') || opt !== k.optIn
  return <tr data-testid={`wa-cust-${id}`}>
    <td><b>{c.name}</b></td><td className="small muted">{c.phone}</td>
    <td><input value={num} onChange={e => setNum(e.target.value)} placeholder="+971 5…" disabled={!admin} aria-label={`WhatsApp number for ${c.name}`} data-testid={`wa-cust-num-${id}`} /></td>
    <td><label className="check"><input type="checkbox" checked={opt} onChange={e => setOpt(e.target.checked)} disabled={!admin} data-testid={`wa-cust-opt-${id}`} /> {k.optIn && k.optInOn ? <span className="small muted">since {fmtDate(k.optInOn)}</span> : null}</label></td>
    <td>{last ? <span className="small">{waTime(last.at)} <WaStatusBadge status={last.status} /></span> : <span className="small muted">None</span>}</td>
    <td>{admin && dirty && <Btn size="sm" variant="primary" onClick={() => { if (act(dd => setContact(dd, id, { number: num, optIn: opt }, user.id), `Saved for ${c.name}.`)) setNum(num.trim() ? showNumber(num) : '') }} data-testid={`wa-cust-save-${id}`}>Save</Btn>}</td>
  </tr>
}

function Log() {
  const { idx } = useApp()
  const list = [...(idx.data.waLog ?? [])].reverse()
  const [open, setOpen] = useState<string | null>(list[0]?.id ?? null)
  const x = list.find(l => l.id === open)
  return <>
    <div className="card table-card"><DataTable compact rows={list.map(l => ({ _id: l.id, at: waTime(l.at), method: l.method, path: l.path, status: l.status }))} onRowClick={r => setOpen(String(r._id))} highlight={r => r._id === open} empty="No calls yet."
      cols={[{ key: 'at', label: 'Time' }, { key: 'method', label: 'Method' }, { key: 'path', label: 'Path', render: r => <code>{String(r.path)}</code> }, { key: 'status', label: 'Response', render: r => <Badge tone={Number(r.status) < 300 ? 'green' : 'red'}>{String(r.status)}</Badge> }]} /></div>
    {x && <div className="api-res" data-testid="wa-log-detail">
      <span className={cx('api-status', x.status < 300 ? 'ok' : 'bad')}>{x.method} {x.method === 'WEBHOOK' ? x.path : GRAPH_BASE + x.path} · {x.status}</span>
      <pre>{x.request ? `Request\n${JSON.stringify(x.request, null, 2)}\n\n` : ''}{x.method === 'WEBHOOK' ? 'Webhook from Meta' : 'Response'}{'\n'}{JSON.stringify(x.response, null, 2)}</pre>
    </div>}
    <p className="small muted">Calls between PROfixs and the WhatsApp Cloud API, and the status updates Meta sends back. In production they run on the PROfixs server and the webhook is signed by Meta.</p>
  </>
}
