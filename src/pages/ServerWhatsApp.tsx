import { useCallback, useEffect, useState } from 'react'
import { PlugZap, KeyRound, Pencil, Plus, Send, RefreshCw, FlaskConical, UserCheck, UserX, MessageSquareReply, Sparkles, CheckCircle2, Upload } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  whatsAppOnServer, waConnectionOnServer, waTokenOnServer, waRemoveTokenOnServer, waTestOnServer, waSendingOnServer, waNewTemplateOnServer, waSaveTemplateOnServer,
  waStartersOnServer, waApproveOnServer, waSubmitOnServer, waCheckTemplateOnServer, waCheckMessageOnServer, waReplyOnServer,
  type SWhatsApp, type SWaTemplate, type SWaTemplateIn, type SWaConnection,
} from '../lib/waServer'
import { approvalLabel, approvalTone, fitVars, META_LABEL, metaTone, msgLabel, OPT_LABEL, optTone, placeholderCount, previewBody, templateProblems, templateStage, waStatusText, BODY_MAX } from '../lib/waConnection'
import { WaError, WaMsgBadge, WaOptPopup, WaTestSendPopup } from '../components/WaServer'
import { useWaCall } from '../lib/useWaCall'
import { waTime } from '../components/WhatsApp'
import { SidePanel } from '../components/SidePanel'
import { DataTable } from '../components/DataTable'
import { Badge, Btn, EmptyState, Field, KV, Modal, PageHeader, Section } from '../components/ui'
import { t, tf } from '../lib/i18n'
import { cx } from '../lib/util'
import { phoneShown } from '../lib/phone'

/* WhatsApp PR 1 of 5 (22 Dec, approved by the owner), Settings › WhatsApp on the server: the connection, the templates
   with the Owner's approval, who is opted in or out, and the WhatsApp log. Only the test connection exists so far: it
   never leaves PROfix, and every message on it is marked as a test. Sending is off until an Owner switches it on.
   Every button shows only when it is the valid next step for this person, and every step is a popup or a side panel on
   this one screen. The browser demo keeps its own WhatsApp page (pages/WhatsApp.tsx), unchanged. */

export function ServerWhatsAppPage() {
  const { idx } = useApp()
  const [d, setD] = useState<SWhatsApp | null>(null)
  const [failed, setFailed] = useState('')
  const load = useCallback(() => { whatsAppOnServer().then(x => { setD(x); setFailed('') }, e => setFailed((e as Error).message || 'WhatsApp could not be loaded.')) }, [])
  useEffect(() => { load() }, [load, idx.data])
  const head = <PageHeader title="WhatsApp" subtitle={<span className="muted">Send invoices, quotations, receipts, statements and payment reminders to customers on WhatsApp, with templates the Owner approves and only to customers who agreed. Set up here; nothing is sent until sending is switched on.</span>} />
  if (!d) return <div>{head}{failed ? <EmptyState art="lock" title="No access">{t(failed)}</EmptyState> : <p className="muted">{t('Loading…')}</p>}</div>
  const c = d.connection
  return (
    <div className="wa-server" data-testid="wa-server">
      {head}
      <div className="einv-banner small" role="status" data-testid="wa-banner"><FlaskConical size={15} aria-hidden /> {c.sending
        ? <><b>{t('Sending to the test connection.')}</b> {t('Nothing leaves PROfix: messages, templates and their status are simulated, and every message is marked as a test. A real WhatsApp provider is connected in a later step.')}</>
        : <><b>{t('Sending is off.')}</b> {t('Nothing is sent to any customer on WhatsApp until an Owner switches sending on. Only the test connection is available so far, and it never leaves PROfix.')}</>}</div>
      <Connection c={c} canSetup={d.can.setup} onDone={load} today={d.today} />
      <Templates d={d} onDone={load} />
      <Customers d={d} onDone={load} />
      <Log d={d} onDone={load} />
    </div>
  )
}

/* ---------------- the connection ---------------- */
function Connection({ c, canSetup, onDone, today }: { c: SWaConnection; canSetup: boolean; onDone: () => void; today: { sent: number; limit: number } }) {
  const [pop, setPop] = useState<'' | 'edit' | 'token' | 'on' | 'off' | 'remove'>('')
  const { busy, err, run } = useWaCall()
  const test = () => void run(() => waTestOnServer(), r => r.ok ? tf('Test passed: {message}', { message: t(r.message) }) : tf('Test failed: {message}', { message: t(r.message) })).then(r => { if (r) onDone() })
  return <Section title={<><PlugZap size={16} aria-hidden /> {t('Connection')}</>}>
    <div data-testid="wa-connection">
      <p className="small" data-testid="wa-connection-state">
        <span data-testid="wa-sending"><Badge tone={c.sending ? 'green' : 'neutral'}>{t(c.sending ? 'Sending is on' : 'Sending is off')}</Badge></span> · {t(c.providerName)}
        {c.tokenHint ? <> · {t('access token')} <code data-testid="wa-token-hint">{c.tokenHint}</code>{c.tokenSetBy ? ` ${tf('saved by {name}', { name: c.tokenSetBy })}` : ''}</> : ` · ${t('no access token saved')}`}
        {c.testedAt && <> · {t('last test')} <span data-testid="wa-test-result"><Badge tone={c.testOk ? 'green' : 'red'}>{t(c.testOk ? 'Passed' : 'Failed')}</Badge></span></>}
      </p>
      {c.testNote && <p className="small muted" data-testid="wa-test-note">{t(c.testNote)}</p>}
      <KV items={[['WhatsApp number', c.numberShown ? <bdi key="n">{c.numberShown}</bdi> : '—'], ['Profile name', c.profileName || '—'], ['Phone number ID', c.phoneNumberId ? <code key="p">{c.phoneNumberId}</code> : '—'],
        ['WhatsApp Business Account ID', c.wabaId ? <code key="w">{c.wabaId}</code> : '—'], ['Daily sending limit', <span key="l" data-testid="wa-limit">{tf('{sent} of {limit} sent today', { sent: today.sent, limit: c.dailyLimit })}</span>]]} />
      {canSetup ? <div className="row gap wa-row wa-acts">
        <Btn icon={<Pencil size={15} />} onClick={() => setPop('edit')} data-testid="wa-conn-edit">{c.detailsDone ? 'Edit details' : 'Fill in the details'}</Btn>
        <Btn icon={<KeyRound size={15} />} onClick={() => setPop('token')} data-testid="wa-token-open">{c.tokenHint ? 'Replace the access token' : 'Save the access token'}</Btn>
        {c.tokenHint && <Btn disabled={busy} onClick={test} data-testid="wa-test">Test the connection</Btn>}
        {c.tokenHint && c.detailsDone && c.testOk && !c.sending && <Btn variant="primary" onClick={() => setPop('on')} data-testid="wa-sending-on">Switch sending on</Btn>}
        {c.sending && <Btn variant="danger" onClick={() => setPop('off')} data-testid="wa-sending-off">Switch sending off</Btn>}
        {c.tokenHint && <Btn variant="ghost" onClick={() => setPop('remove')} data-testid="wa-token-remove">Remove the access token</Btn>}
      </div> : <p className="small muted">{t('Only an Owner or administrator can change the connection.')}</p>}
      {canSetup && c.tokenHint && !c.sending && !(c.detailsDone && c.testOk) && <p className="small muted" data-testid="wa-sending-why">{t(!c.detailsDone ? 'Fill in the details, then test the connection, before sending can be switched on.' : 'Test the connection before sending can be switched on.')}</p>}
      <WaError err={err} />
    </div>
    {pop === 'edit' && <ConnEdit c={c} onClose={() => setPop('')} onDone={onDone} />}
    {pop === 'token' && <TokenPopup c={c} onClose={() => setPop('')} onDone={onDone} />}
    {(pop === 'on' || pop === 'off' || pop === 'remove') && <Confirm kind={pop} onClose={() => setPop('')} onDone={onDone} />}
  </Section>
}

function ConnEdit({ c, onClose, onDone }: { c: SWaConnection; onClose: () => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const [f, setF] = useState({ number: c.numberShown, profileName: c.profileName, phoneNumberId: c.phoneNumberId, wabaId: c.wabaId, dailyLimit: String(c.dailyLimit) })
  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }))
  const save = () => void run(() => waConnectionOnServer({ ...f, dailyLimit: Number(f.dailyLimit) }), 'WhatsApp details saved.').then(r => { if (r) { onDone(); onClose() } })
  return <Modal title="WhatsApp connection" onClose={onClose} testid="wa-conn-popup"
    actions={<><Btn variant="primary" disabled={busy} onClick={save} data-testid="wa-conn-save">Save details</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <p className="small muted">{t('From Meta\'s WhatsApp Manager or your provider. Only the test connection is available so far: it never leaves PROfix.')}</p>
    <div className="form-grid">
      <Field label="Provider"><select value="test" disabled data-testid="wa-conn-provider"><option value="test">{t('Test connection')}</option></select></Field>
      <Field label="WhatsApp number" required><input value={f.number} onChange={e => set('number', e.target.value)} inputMode="tel" placeholder="+971 4 555 0100" data-testid="wa-conn-number" /></Field>
      <Field label="Profile name"><input value={f.profileName} onChange={e => set('profileName', e.target.value)} maxLength={120} data-testid="wa-conn-profile" /></Field>
      <Field label="Phone number ID" required><input value={f.phoneNumberId} onChange={e => set('phoneNumberId', e.target.value)} inputMode="numeric" data-testid="wa-conn-phoneid" /></Field>
      <Field label="WhatsApp Business Account ID" required><input value={f.wabaId} onChange={e => set('wabaId', e.target.value)} inputMode="numeric" data-testid="wa-conn-waba" /></Field>
      <Field label="Daily sending limit"><input type="number" min={1} max={100000} value={f.dailyLimit} onChange={e => set('dailyLimit', e.target.value)} data-testid="wa-conn-limit" /></Field>
    </div>
    <WaError err={err} />
  </Modal>
}

function TokenPopup({ c, onClose, onDone }: { c: SWaConnection; onClose: () => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const [token, setToken] = useState('')
  const save = () => void run(() => waTokenOnServer(token), c.tokenHint ? 'New access token saved. Test the connection again.' : 'Access token saved. Test the connection next.').then(r => { if (r) { onDone(); onClose() } })
  return <Modal title={c.tokenHint ? 'Replace the access token' : 'Save the access token'} onClose={onClose} testid="wa-token-popup"
    actions={<><Btn variant="primary" icon={<KeyRound size={15} />} disabled={!token.trim() || busy} onClick={save} data-testid="wa-token-save">Save the access token</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <div className="form-grid">
      <Field label="Access token" wide hint={t('Typed once and kept sealed on the server. Only its last four characters are shown again, and it never goes in the Audit Log.')}>
        <input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} placeholder={c.tokenHint ? tf('Replace {hint}', { hint: c.tokenHint }) : t('Paste the token')} data-testid="wa-token" /></Field>
    </div>
    <WaError err={err} />
  </Modal>
}

const CONFIRM = {
  on: { title: 'Switch sending on?', text: 'Messages can then go to customers who opted in, with approved templates only, up to the daily limit. On the test connection nothing leaves PROfix.', button: 'Switch sending on', ok: 'Sending is on.' },
  off: { title: 'Switch sending off?', text: 'Nothing more is sent to any customer on WhatsApp until it is switched on again. Templates, opt-ins and the log stay as they are.', button: 'Switch sending off', ok: 'Sending is off. Nothing more is sent until it is switched on.' },
  remove: { title: 'Remove the access token?', text: 'Sending switches off with it, and nothing can be sent or submitted to Meta until a token is saved again.', button: 'Remove the access token', ok: 'Access token removed. Sending is off.' },
} as const
function Confirm({ kind, onClose, onDone }: { kind: 'on' | 'off' | 'remove'; onClose: () => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const k = CONFIRM[kind]
  const go = () => void run<unknown>(() => kind === 'remove' ? waRemoveTokenOnServer() : waSendingOnServer(kind === 'on'), k.ok).then(r => { if (r) { onDone(); onClose() } })
  return <Modal title={k.title} onClose={onClose} testid={`wa-confirm-${kind}`}
    actions={<><Btn variant={kind === 'on' ? 'primary' : 'danger'} disabled={busy} onClick={go} data-testid="wa-confirm-yes">{k.button}</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <p>{t(k.text)}</p>
    <WaError err={err} />
  </Modal>
}

/* ---------------- templates ---------------- */
function Templates({ d, onDone }: { d: SWhatsApp; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const x = open && open !== 'new' ? d.templates.find(t => t.id === open) ?? null : null
  const starters = () => void run(() => waStartersOnServer(), r => tf('{n} starter templates added as drafts. The Owner approves each before it goes to Meta.', { n: r.added })).then(r => { if (r) onDone() })
  const lang = (l: string) => (l === 'ar' ? 'العربية' : 'English')
  return <Section title="Templates" actions={d.can.setup ? <>
    {d.startersMissing > 0 && <Btn icon={<Sparkles size={15} />} disabled={busy} onClick={starters} data-testid="wa-starters">Add starter templates</Btn>}
    <Btn icon={<Plus size={15} />} onClick={() => setOpen('new')} data-testid="wa-tpl-new">New template</Btn></> : undefined}>
    <p className="small muted">{t('A template is used only once the Owner has approved it here and Meta has approved it too. Any change sends it back to draft, and both approvals are needed again.')}</p>
    <WaError err={err} />
    <div data-testid="wa-templates"><DataTable compact rows={d.templates.map(x => ({ _id: x.id, name: x.name, language: lang(x.language), kind: t(x.kindLabel), approval: approvalLabel(x), approvalTone: approvalTone(x), meta: META_LABEL[x.metaStatus], metaStatus: x.metaStatus }))}
      onRowClick={r => setOpen(String(r._id))} rowName={r => `${String(r.name)} ${String(r.language)}`}
      cols={[{ key: 'name', label: 'Template', render: r => <code>{String(r.name)}</code> }, { key: 'language', label: 'Language' }, { key: 'kind', label: 'Used for' },
        { key: 'approval', label: 'PROfix', render: r => <span data-testid={`wa-tpl-approval-${String(r.name)}-${r.language === 'English' ? 'en' : 'ar'}`}><Badge tone={r.approvalTone as 'green'}>{t(String(r.approval))}</Badge></span> },
        { key: 'meta', label: 'Meta', render: r => <span data-testid={`wa-tpl-meta-${String(r.name)}-${r.language === 'English' ? 'en' : 'ar'}`}><Badge tone={metaTone(String(r.metaStatus))}>{t(String(r.meta))}</Badge></span> }]}
      empty={<EmptyState title="No templates yet">{t(d.can.setup ? 'Add the starter templates in one step, or write your own.' : 'An Owner or administrator adds them.')}</EmptyState>} /></div>
    {open && (open === 'new' || x) && <TemplatePanel key={open} t={x} d={d} onClose={() => setOpen(null)} onSaved={id => { onDone(); setOpen(id) }} onDone={onDone} />}
  </Section>
}

function TemplatePanel({ t: x, d, onClose, onSaved, onDone }: { t: SWaTemplate | null; d: SWhatsApp; onClose: () => void; onSaved: (id: string) => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const first: SWaTemplateIn = x ? { name: x.name, language: x.language, kind: x.kind, body: x.body, vars: x.vars } : { name: '', language: 'en', kind: 'invoice', body: '', vars: [] }
  const [f, setF] = useState<SWaTemplateIn>(first)
  const vars = fitVars(f.body, f.vars)
  const now = { ...f, vars }
  const dirty = JSON.stringify(now) !== JSON.stringify(first)
  const problems = templateProblems(now)
  const label = (v: string) => t(d.values.find(y => y.id === v)?.label ?? v)
  const editable = !x || x.canEdit
  const reset = !!x && (!!x.approvedAt || x.metaStatus !== 'not_submitted')
  const save = () => void run(() => x ? waSaveTemplateOnServer(x.id, now) : waNewTemplateOnServer(now), reset ? 'Template saved. It is back to draft: the Owner approves it again, then it goes to Meta again.' : 'Template saved as a draft.').then(r => { if (r) onSaved(r.id) })
  const step = (fn: () => Promise<SWaTemplate>, ok: (r: SWaTemplate) => string) => void run(fn, ok).then(r => { if (r) onDone() })
  return <SidePanel title={x ? x.name : 'New template'} sub={x ? `${x.language === 'ar' ? 'العربية' : 'English'} · ${t(x.kindLabel)}` : undefined} anchor={null} onClose={onClose} testid="wa-tpl-panel">
    {x && <div className="wa-tpl-state">
      <p className="small"><span data-testid="wa-tpl-approval"><Badge tone={approvalTone(x)}>{t(approvalLabel(x))}</Badge></span> <span data-testid="wa-tpl-meta"><Badge tone={metaTone(x.metaStatus)}>{t(META_LABEL[x.metaStatus])}</Badge></span>
        {x.metaTest && x.metaStatus !== 'not_submitted' && <> <Badge tone="amber">{t('Test')}</Badge></>}</p>
      <p className="small" data-testid="wa-tpl-stage">{t(templateStage(x))}</p>
      {x.approvedBy && <p className="small muted">{tf('Approved by {name} on {when}', { name: x.approvedBy, when: waTime(x.approvedAt!) })}</p>}
      {x.metaRef && <p className="small muted">{t('Meta reference')} <code>{x.metaRef}</code></p>}
      {x.metaStatus === 'rejected' && x.metaReason && <div className="einv-issues" role="alert" data-testid="wa-tpl-reason"><b>{t('Why Meta rejected it:')}</b> {x.metaReason}</div>}
      <div className="row gap wa-row">
        {x.canApprove && !dirty && <Btn variant="primary" icon={<CheckCircle2 size={15} />} disabled={busy} onClick={() => step(() => waApproveOnServer(x.id), () => t('Template approved. Submit it to Meta next.'))} data-testid="wa-tpl-approve">Approve</Btn>}
        {x.canSubmit && !dirty && <Btn variant="primary" icon={<Upload size={15} />} disabled={busy} onClick={() => step(() => waSubmitOnServer(x.id), () => t('Submitted to Meta. Check its status for Meta\'s answer.'))} data-testid="wa-tpl-submit">Submit to Meta</Btn>}
        {x.canCheck && !dirty && <Btn icon={<RefreshCw size={15} />} disabled={busy} onClick={() => step(() => waCheckTemplateOnServer(x.id), r => r.metaStatus === 'approved' ? t('Meta approved the template. It can be used now.') : r.metaStatus === 'rejected' ? t('Meta rejected the template. The reason is shown.') : t('Still waiting for Meta.'))} data-testid="wa-tpl-check">Check status with Meta</Btn>}
      </div>
      {!x.approvedAt && !d.can.approve && !x.problems.length && <p className="small muted">{t('Waiting for the Owner to approve it.')}</p>}
      {x.approvedAt && x.metaStatus === 'not_submitted' && d.can.setup && !x.canSubmit && !x.problems.length && <p className="small muted">{t('Save the access token to submit templates to Meta.')}</p>}
    </div>}
    {editable ? <div className="form-grid wa-tpl-form">
      <Field label="Template name" required hint={t('Small letters, digits and underscores, as Meta needs, for example invoice_issued.')}><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={600} data-testid="wa-tpl-name" /></Field>
      <Field label="Language" required><select value={f.language} onChange={e => setF({ ...f, language: e.target.value as 'en' | 'ar' })} data-testid="wa-tpl-language"><option value="en">English</option><option value="ar">العربية</option></select></Field>
      <Field label="Used for" required><select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })} data-testid="wa-tpl-kind">{d.kinds.map(k => <option key={k.id} value={k.id}>{t(k.label)}</option>)}</select></Field>
      <Field label="Message" wide required hint={tf('{n} of {max} characters. Write {{1}}, {{2}} … where a value from the document goes.', { n: f.body.length, max: BODY_MAX })}>
        <textarea rows={5} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} dir={f.language === 'ar' ? 'rtl' : undefined} className={cx('wa-text', f.language === 'ar' && 'rtl')} data-testid="wa-tpl-body" /></Field>
      {vars.map((v, i) => <Field key={i} label="Filled with" helpId="filled-with" hint={`{{${i + 1}}}`}><select value={v} onChange={e => { const n = [...vars]; n[i] = e.target.value; setF({ ...f, vars: n }) }} data-testid={`wa-tpl-var-${i + 1}`}>
        <option value="">{t('Choose…')}</option>{d.values.map(y => <option key={y.id} value={y.id}>{t(y.label)}</option>)}</select></Field>)}
    </div> : <pre className="wa-tpl-body" dir={x!.language === 'ar' ? 'rtl' : undefined}>{x!.body}</pre>}
    {placeholderCount(f.body) > 0 && <div className={cx('wa-bubble', f.language === 'ar' && 'rtl')} dir={f.language === 'ar' ? 'rtl' : undefined} data-testid="wa-tpl-preview"><pre>{previewBody(f.body, vars, label)}</pre></div>}
    {problems.length > 0 && <div className="einv-issues" role="alert" data-testid="wa-tpl-problems"><b>{t('Before it can be approved:')}</b><ul>{problems.map((p, i) => <li key={i}>{t(p)}</li>)}</ul></div>}
    {editable && reset && dirty && <p className="small muted" data-testid="wa-tpl-reset-note">{t('Saving this change sends the template back to draft: the Owner approves it again and it goes to Meta again.')}</p>}
    <WaError err={err} />
    {editable && (dirty || !x) && <div className="row gap wa-row"><Btn variant="primary" disabled={busy || !f.name.trim() || !f.body.trim()} onClick={save} data-testid="wa-tpl-save">{x ? 'Save changes' : 'Save as draft'}</Btn>
      {x && <Btn onClick={() => setF(first)} data-testid="wa-tpl-undo">Undo changes</Btn>}</div>}
  </SidePanel>
}

/* ---------------- customers on WhatsApp ---------------- */
function Customers({ d, onDone }: { d: SWhatsApp; onDone: () => void }) {
  const { idx, openDrawer } = useApp()
  const [pop, setPop] = useState<'' | 'in' | 'out' | 'reply'>('')
  const state = new Map(d.contacts.map(k => [k.customerId, k.state]))
  const all = idx.data.customers.filter(c => !c.inactive && !c.internal).map(c => ({ id: c.id, name: c.name, phone: phoneShown(c.phone, c.phoneCode) })).sort((a, b) => a.name.localeCompare(b.name))
  const inCount = d.contacts.filter(k => k.state === 'in').length
  return <Section title="Customers on WhatsApp" actions={<>
    {d.can.optIn && <Btn icon={<UserCheck size={15} />} onClick={() => setPop('in')} data-testid="wa-optin-open">Record an opt-in</Btn>}
    {d.can.optOut && <Btn icon={<UserX size={15} />} onClick={() => setPop('out')} data-testid="wa-optout-open">Record an opt-out</Btn>}
    {d.can.simulate && inCount > 0 && <Btn icon={<MessageSquareReply size={15} />} onClick={() => setPop('reply')} data-testid="wa-reply-open">Simulate a customer reply</Btn>}</>}>
    <p className="small muted">{t('Nothing goes to a customer until they have a mobile number and have agreed. An opt-out can always be recorded, and a reply of STOP records it at once.')}</p>
    <div data-testid="wa-contacts"><DataTable compact rows={d.contacts.map(k => ({ _id: k.customerId, customer: k.customer, number: k.numberShown, state: OPT_LABEL[k.state], st: k.state, how: t(k.how), by: k.by ?? t('by the customer'), at: waTime(k.at) }))}
      onRowClick={r => openDrawer({ kind: 'party', type: 'customers', id: String(r._id) })} rowName={r => String(r.customer)}
      cols={[{ key: 'customer', label: 'Customer', noProfile: true }, { key: 'number', label: 'WhatsApp number', render: r => <bdi>{String(r.number || '—')}</bdi> },
        { key: 'state', label: 'Status', render: r => <span data-testid={`wa-contact-state-${String(r._id)}`}><Badge tone={optTone(String(r.st))}>{t(String(r.state))}</Badge></span> },
        { key: 'how', label: 'How' }, { key: 'by', label: 'Recorded by' }, { key: 'at', label: 'When' }]}
      empty={<EmptyState title="No one yet">{t('Record a customer\'s opt-in when they agree to get messages on WhatsApp.')}</EmptyState>} /></div>
    {pop === 'in' && <WaOptPopup mode="in" customers={all.filter(c => state.get(c.id) !== 'in')} onClose={() => setPop('')} onDone={onDone} />}
    {pop === 'out' && <WaOptPopup mode="out" customers={all.filter(c => state.get(c.id) !== 'out')} onClose={() => setPop('')} onDone={onDone} />}
    {pop === 'reply' && <ReplyPopup d={d} onClose={() => setPop('')} onDone={onDone} />}
  </Section>
}

/** The test connection only: a customer's reply, as the provider's signed webhook will bring it later. STOP opts them out. */
function ReplyPopup({ d, onClose, onDone }: { d: SWhatsApp; onClose: () => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const opted = d.contacts.filter(k => k.state === 'in')
  const [cid, setCid] = useState(opted.length === 1 ? opted[0]!.customerId : '')
  const [text, setText] = useState('STOP')
  const k = opted.find(x => x.customerId === cid)
  const go = () => void run(() => waReplyOnServer(k!.number, text), r => r.stop ? tf('STOP received: {names} opted out at once.', { names: r.optedOut.join(', ') }) : t('Reply received. Only STOP changes anything.')).then(r => { if (r) { onDone(); onClose() } })
  return <Modal title="Simulate a customer reply" onClose={onClose} testid="wa-reply-popup"
    actions={<><Btn variant="primary" disabled={!k || !text.trim() || busy} onClick={go} data-testid="wa-reply-send">Receive the reply</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <p className="small muted"><FlaskConical size={13} aria-hidden /> {t('Test connection only. A real reply comes from the customer\'s WhatsApp once a provider is connected. A reply of STOP records their opt-out at once.')}</p>
    <div className="form-grid">
      <Field label="From customer" required><select value={cid} onChange={e => setCid(e.target.value)} data-testid="wa-reply-customer"><option value="">{t('Choose…')}</option>
        {opted.map(x => <option key={x.customerId} value={x.customerId}>{x.customer} · {x.numberShown}</option>)}</select></Field>
      <Field label="Their reply"><input value={text} onChange={e => setText(e.target.value)} maxLength={1000} data-testid="wa-reply-text" /></Field>
    </div>
    <WaError err={err} />
  </Modal>
}

/* ---------------- the log ---------------- */
function Log({ d, onDone }: { d: SWhatsApp; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const [pop, setPop] = useState(false)
  const usable = d.templates.filter(x => x.usable)
  const ready = d.contacts.filter(k => k.state === 'in').map(k => ({ id: k.customerId, name: k.customer, blocked: k.blocked }))
  const why = d.connection.blocked ? d.connection.blocked : !usable.length ? 'No template is approved by both the Owner and Meta yet.' : !ready.length ? 'No customer has opted in yet.'
    : ready.every(r => r.blocked) ? ready[0]!.blocked : ''
  const check = (id: string) => void run(() => waCheckMessageOnServer(id), r => tf('Status: {status}.', { status: waStatusText(msgLabel(r)) })).then(r => { if (r) onDone() })
  return <Section title="Message log" actions={d.can.send && !why ? <Btn variant="primary" icon={<Send size={15} />} onClick={() => setPop(true)} data-testid="wa-test-open">Send a test message</Btn> : undefined}>
    {d.can.send && why && <p className="small muted" data-testid="wa-log-why">{tf('To send a test message: {reason}', { reason: t(why) })}</p>}
    <WaError err={err} />
    <div data-testid="wa-log"><DataTable compact rows={d.messages.map((m, i) => ({ _id: m.id, i, at: waTime(m.at), customer: m.customer ?? '', to: m.toShown, template: m.templateName, status: msgLabel(m), st: m.status, test: m.test, by: m.by ?? '', error: m.error ?? '', canCheck: m.canCheck }))}
      cols={[{ key: 'at', label: 'When' }, { key: 'customer', label: 'Customer', noProfile: true }, { key: 'to', label: 'To', render: r => <bdi>{String(r.to)}</bdi> }, { key: 'template', label: 'Template', render: r => <code>{String(r.template)}</code> },
        { key: 'status', label: 'Status', render: r => <span className="wa-log-status"><WaMsgBadge m={{ status: r.st as 'sent', test: !!r.test }} testid={`wa-msg-status-${String(r.i)}`} />{r.error ? <span className="small bad-text" data-testid={`wa-msg-error-${String(r.i)}`}> {String(r.error)}</span> : null}</span> },
        { key: 'by', label: 'Sent by' },
        { key: 'check', label: '', noSort: true, noCsv: true, render: r => r.canCheck ? <Btn size="sm" icon={<RefreshCw size={13} />} disabled={busy} onClick={e => { e.stopPropagation(); check(String(r._id)) }} data-testid={`wa-msg-check-${String(r.i)}`}>Check status</Btn> : null }]}
      empty={<EmptyState title="No messages yet">{t('Every WhatsApp message is listed here, with who sent it, its template and where it stands.')}</EmptyState>} /></div>
    {pop && <WaTestSendPopup customers={ready} templates={usable} onClose={() => setPop(false)} onDone={onDone} />}
  </Section>
}
