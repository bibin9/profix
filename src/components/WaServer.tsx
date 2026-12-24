import { useCallback, useEffect, useRef, useState } from 'react'
import { MessageCircle, Send, RefreshCw, UserCheck, UserX, FlaskConical, History } from 'lucide-react'
import { useApp } from '../lib/store'
import { waCustomerOnServer, waOptInOnServer, waOptOutOnServer, waTestMessageOnServer, waCheckMessageOnServer, type SWaCustomer, type SWaMessage } from '../lib/waServer'
import { msgLabel, msgTone, mobileProblem, OPT_HOW, OPT_LABEL, optTone, showNumber, waStatusText } from '../lib/waConnection'
import { useWaCall } from '../lib/useWaCall'
import { waTime } from './WhatsApp'
import { Badge, Btn, Field, Modal, Section } from './ui'
import { t, tf } from '../lib/i18n'
import { cx } from '../lib/util'

/* WhatsApp PR 1 (22 Dec), the server version: the popups to record an opt-in or an opt-out and to send a test message,
   a message's status with its Check status, and the WhatsApp line on the customer's panel.
   - Each button shows only when it is the valid next step for this person, and goes once the step is done.
   - A refusal is shown in the popup in plain words (the server's own reason), not only as a passing message. */

export const WaError = ({ err, testid = 'wa-error' }: { err: string; testid?: string }) => err ? <p className="small bad-text" role="alert" data-testid={testid}>{t(err)}</p> : null

/** A message's status: Sent, Delivered or Read (with "(test)" on the test connection), or Failed with the reason. */
export function WaMsgBadge({ m, testid }: { m: Pick<SWaMessage, 'status' | 'test'>; testid?: string }) {
  return <span data-testid={testid}><Badge tone={msgTone(m.status)}>{waStatusText(msgLabel(m))}</Badge></span>
}

/** Record an opt-in (a mobile number, how they agreed, a note) or an opt-out (how they asked, a note). With no customer
 *  given, the popup asks which customer first. */
export function WaOptPopup({ mode, customerId, customerName, customers, suggested, onClose, onDone }: { mode: 'in' | 'out'; customerId?: string; customerName?: string
  customers?: { id: string; name: string; phone?: string }[]; suggested?: string; onClose: () => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const [cid, setCid] = useState(customerId ?? '')
  const [number, setNumber] = useState(suggested ?? '')
  const [how, setHow] = useState('')
  const [note, setNote] = useState('')
  const name = customerName ?? customers?.find(c => c.id === cid)?.name ?? ''
  // the customer's own phone is offered when it is a mobile and nothing else has been typed
  const lastOffer = useRef(suggested ?? '')
  const pickCustomer = (id: string) => {
    setCid(id)
    const ph = customers?.find(c => c.id === id)?.phone ?? ''
    if (mode === 'in' && (!number.trim() || number === lastOffer.current)) { const offer = ph && !mobileProblem(ph) ? showNumber(ph) : ''; lastOffer.current = offer; setNumber(offer) }
  }
  const bad = mode === 'in' && number.trim() ? mobileProblem(number) : ''
  const ready = !!cid && !!how && (mode === 'out' || (!!number.trim() && !bad))
  const save = () => void run<unknown>(() => mode === 'in' ? waOptInOnServer(cid, { number, how, note }) : waOptOutOnServer(cid, { how, note }),
    mode === 'in' ? tf('{name} is opted in to WhatsApp on {number}.', { name, number: showNumber(number) }) : tf('{name} is opted out of WhatsApp. Nothing more is sent to them.', { name }))
    .then(r => { if (r) { onDone(); onClose() } })
  return <Modal title={mode === 'in' ? 'Record an opt-in' : 'Record an opt-out'} onClose={onClose} testid={`wa-opt-${mode}-popup`}
    actions={<><Btn variant="primary" disabled={!ready || busy} onClick={save} data-testid="wa-opt-save">{mode === 'in' ? 'Record the opt-in' : 'Record the opt-out'}</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <p className="small muted">{t(mode === 'in'
      ? 'Meta allows business messages only to customers who have agreed to them. Record who agreed, on which mobile number, and how.'
      : 'From now on nothing is sent to this customer on WhatsApp, until they agree again.')}</p>
    <div className="form-grid">
      {!customerId && <Field label="Customer" required><select value={cid} onChange={e => pickCustomer(e.target.value)} data-testid="wa-opt-customer">
        <option value="">{t('Choose…')}</option>{(customers ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
      {customerId && name && <Field label="Customer"><input value={name} readOnly tabIndex={-1} /></Field>}
      {mode === 'in' && <Field label="Mobile number for WhatsApp" required hint={bad ? <span className="bad-text" data-testid="wa-opt-number-bad">{t(bad)}</span> : undefined}>
        <input value={number} onChange={e => setNumber(e.target.value)} inputMode="tel" placeholder="+971 50 123 4567" data-testid="wa-opt-number" /></Field>}
      <Field label={mode === 'in' ? 'How they agreed' : 'How they asked to stop'} required><select value={how} onChange={e => setHow(e.target.value)} data-testid="wa-opt-how">
        <option value="">{t('Choose…')}</option>{OPT_HOW.map(h => <option key={h} value={h}>{t(h)}</option>)}</select></Field>
      <Field label="Note" wide><input value={note} onChange={e => setNote(e.target.value)} maxLength={300} data-testid="wa-opt-note" /></Field>
    </div>
    <WaError err={err} />
  </Modal>
}

/** Send a test message: an approved template to one opted-in customer, through the test connection. Afterwards the popup
 *  shows the message and its status, with Check status while it can still change. */
export function WaTestSendPopup({ customers, customerId, templates, onClose, onDone }: { customers?: { id: string; name: string; blocked: string }[]; customerId?: string
  templates: { id: string; name: string; language: 'en' | 'ar'; kindLabel: string }[]; onClose: () => void; onDone: () => void }) {
  const { busy, err, run } = useWaCall()
  const [cid, setCid] = useState(customerId ?? (customers?.length === 1 ? customers[0]!.id : ''))
  const [tid, setTid] = useState(templates.length === 1 ? templates[0]!.id : '')
  const [sent, setSent] = useState<SWaMessage | null>(null)
  const blocked = customers?.find(c => c.id === cid)?.blocked ?? ''
  const send = () => void run(() => waTestMessageOnServer(cid, tid)).then(m => { if (m) { setSent(m); onDone() } })
  const check = () => void run(() => waCheckMessageOnServer(sent!.id)).then(m => { if (m) { setSent(m); onDone() } })
  return <Modal title="Send a test message" onClose={onClose} testid="wa-test-popup"
    actions={sent ? <>{sent.canCheck && <Btn icon={<RefreshCw size={15} />} disabled={busy} onClick={check} data-testid="wa-test-check">Check status</Btn>}<Btn variant="primary" onClick={onClose} data-testid="wa-test-done">Done</Btn></>
      : <><Btn variant="primary" icon={<Send size={15} />} disabled={!cid || !tid || !!blocked || busy} onClick={send} data-testid="wa-test-send">Send the test message</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    {!sent ? <>
      <p className="small muted"><FlaskConical size={13} aria-hidden /> {t('It goes through the test connection: nothing leaves PROfix, and the log marks it as a test. Sample figures fill the template.')}</p>
      <div className="form-grid">
        {!customerId && <Field label="Customer" required hint={blocked ? <span className="bad-text" data-testid="wa-test-blocked">{t(blocked)}</span> : undefined}>
          <select value={cid} onChange={e => setCid(e.target.value)} data-testid="wa-test-customer"><option value="">{t('Choose…')}</option>
            {(customers ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Approved template" required><select value={tid} onChange={e => setTid(e.target.value)} data-testid="wa-test-template"><option value="">{t('Choose…')}</option>
          {templates.map(x => <option key={x.id} value={x.id}>{x.name} · {x.language === 'ar' ? 'العربية' : 'English'} · {t(x.kindLabel)}</option>)}</select></Field>
      </div>
      <WaError err={err} testid="wa-test-error" />
    </> : <div className="wa-done" data-testid="wa-test-sent">
      <div className={cx('wa-bubble', sent.language === 'ar' && 'rtl')} dir={sent.language === 'ar' ? 'rtl' : undefined}><pre>{sent.body}</pre></div>
      <p><WaMsgBadge m={sent} testid="wa-test-status" /> <span className="small">{tf('to {number}', { number: sent.toShown })} · {waTime(sent.at)}</span></p>
      {sent.error && <p className="small bad-text" role="alert" data-testid="wa-test-failed">{sent.error}</p>}
      {sent.providerRef && <p className="small muted">{t('Reference')} <code>{sent.providerRef}</code></p>}
      <WaError err={err} testid="wa-test-error" />
    </div>}
  </Modal>
}

/** The WhatsApp line on a customer's panel: where they stand, and the one or two steps this person may take next. */
export function WaCustomerLine({ id }: { id: string }) {
  const { server, can, idx } = useApp()
  const allowed = server && (can('crm', 'view') || can('finance', 'view') || can('settings', 'view'))
  const [d, setD] = useState<SWaCustomer | null>(null)
  const [pop, setPop] = useState<'' | 'in' | 'out' | 'send'>('')
  const [hist, setHist] = useState(false)
  const { busy, err, run } = useWaCall()
  const load = useCallback(() => { waCustomerOnServer(id).then(setD, () => setD(null)) }, [id])
  useEffect(() => { if (allowed) load() }, [allowed, load, idx.data])
  if (!allowed || !d) return null
  const check = (m: SWaMessage) => void run(() => waCheckMessageOnServer(m.id), r => tf('Status: {status}.', { status: waStatusText(msgLabel(r)) })).then(r => { if (r) load() })
  return <Section title={<><MessageCircle size={16} aria-hidden /> {t('WhatsApp')}</>} className="wa-line">
    <div data-testid="wa-customer">
      <p className="small">
        <span data-testid="wa-customer-state"><Badge tone={optTone(d.state)}>{t(OPT_LABEL[d.state])}</Badge></span>
        {d.contact && <> {d.contact.state === 'in' && d.contact.numberShown && <> · <bdi data-testid="wa-customer-number">{d.contact.numberShown}</bdi></>}
          {' · '}{t(d.contact.how)}{d.contact.by ? ` · ${tf('recorded by {name}', { name: d.contact.by })}` : ` · ${t('by the customer')}`} · {waTime(d.contact.at)}</>}
      </p>
      {d.state === 'none' && <p className="small muted">{t('Nothing is sent to a customer on WhatsApp until they agree to it. Record their opt-in when they do.')}</p>}
      {d.can.send && d.state === 'in' && d.blocked && <p className="small muted" data-testid="wa-customer-blocked">{tf('Not ready to send: {reason}', { reason: t(d.blocked) })}</p>}
      <div className="row gap wa-row wa-line-acts">
        {d.can.optIn && <Btn icon={<UserCheck size={15} />} onClick={() => setPop('in')} data-testid="wa-customer-optin">Record an opt-in</Btn>}
        {d.can.optOut && <Btn icon={<UserX size={15} />} onClick={() => setPop('out')} data-testid="wa-customer-optout">Record an opt-out</Btn>}
        {d.can.send && !d.blocked && d.templates.length > 0 && <Btn icon={<Send size={15} />} onClick={() => setPop('send')} data-testid="wa-customer-send">Send a test message</Btn>}
        {d.history.length > 0 && !hist && <Btn size="sm" icon={<History size={13} />} onClick={() => setHist(true)} data-testid="wa-customer-history-btn">Opt-in history</Btn>}
      </div>
      {hist && <ul className="small wa-history" data-testid="wa-customer-history">{d.history.map((h, i) => <li key={i}>{waTime(h.at)} · <b>{t(h.action === 'opt-in' ? 'Opted in' : 'Opted out')}</b>{h.numberShown ? <> · <bdi>{h.numberShown}</bdi></> : ''} · {t(h.how)} · {h.by ?? t('by the customer')}{h.note ? ` · ${h.note}` : ''}</li>)}</ul>}
      {d.messages.length > 0 && <table className="dt dt-stack wa-line-log" data-testid="wa-customer-messages"><thead><tr><th>{t('When')}</th><th>{t('Template')}</th><th>{t('Status')}</th><th></th></tr></thead>
        <tbody>{d.messages.slice(0, 5).map((m, i) => <tr key={m.id}><td>{waTime(m.at)}</td><td>{m.templateName}</td><td><WaMsgBadge m={m} testid={`wa-customer-msg-${i}`} />{m.error ? <span className="small bad-text"> {m.error}</span> : null}</td>
          <td>{m.canCheck && <Btn size="sm" icon={<RefreshCw size={13} />} disabled={busy} onClick={() => check(m)} data-testid={`wa-customer-check-${i}`}>Check status</Btn>}</td></tr>)}</tbody></table>}
      <WaError err={err} />
    </div>
    {(pop === 'in' || pop === 'out') && <WaOptPopup mode={pop} customerId={id} customerName={d.customer} suggested={d.suggested} onClose={() => setPop('')} onDone={load} />}
    {pop === 'send' && <WaTestSendPopup customerId={id} templates={d.templates} onClose={() => setPop('')} onDone={load} />}
  </Section>
}
