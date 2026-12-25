import { useEffect, useState } from 'react'
import { Send, RefreshCw, KeyRound, PlugZap, History, FlaskConical } from 'lucide-react'
import { useApp } from '../lib/store'
import { eInvSendOnServer, eInvStatusOnServer, eInvAttemptsOnServer, eInvConnectionOnServer, eInvKeyOnServer, eInvRemoveKeyOnServer, eInvTestOnServer, eInvStatusesOnServer,
  type SEInvSend, type SEInvConnection } from '../lib/server'
import { Btn, Badge, Field } from './ui'
import { fmtDate } from '../lib/util'
import { t, tf } from '../lib/i18n'

/* Report step 3B (21 Dec, e-invoicing design PR 2): each document's e-invoice status and its one valid next step, the
   connection in Setup, and the status column the invoice and credit note lists show once sending is used.
   - Send shows only for a ready document that has not been sent; Send again only after a rejection, once the document has
     changed; Check status only while the ASP has not answered. Each goes once its step is done.
   - Accepted comes only from the ASP's answer. On the test connection nothing leaves PROfix, and every status says (test).
   - The key is typed once and never shown again: only its last four characters. */

const TONE: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'neutral'> = { accepted: 'green', sent: 'blue', queued: 'amber', rejected: 'red' }
const RESULT: Record<string, string> = { queued: 'Queued', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', failed: 'No answer' }
export const einvTone = (status: string | null | undefined) => (status && TONE[status]) || 'neutral'

/** The status of one invoice or credit note with the ASP, and its next step. */
export function EInvSendBox({ kind, docId, no: docNo, send, blocked, onDone }: { kind: 'invoice' | 'credit-note'; docId: string; no?: string; send: SEInvSend; blocked: string; onDone?: () => void }) {
  const { busy, serverAct, can } = useApp()
  const no = docNo || t(kind === 'invoice' ? 'The invoice' : 'The credit note')
  const [attempts, setAttempts] = useState<Awaited<ReturnType<typeof eInvAttemptsOnServer>> | null>(null)
  const act = (fn: () => Promise<{ result: string; error?: string }>) => void serverAct(fn, r => r.error ? tf('The ASP did not answer: {error} It stays Queued; check its status later.', { error: r.error })
    : r.result === 'accepted' ? tf('{no} was accepted.', { no }) : r.result === 'rejected' ? tf('{no} was rejected. The reason is below.', { no }) : r.result === 'sent' ? tf('{no} was handed to the ASP. Check its status for the answer.', { no }) : `${no}: ${r.result}.`)
    .then(() => { setAttempts(null); onDone?.() })
  const showAttempts = () => void eInvAttemptsOnServer(kind, docId).then(setAttempts, () => setAttempts([]))
  const s = send
  return (
    <div className="einv-send" data-testid="einv-send">
      <p className="small">
        <span>{t('E-invoice status')} </span><span data-testid="einv-send-status"><Badge tone={einvTone(s.status)}>{t(s.label)}</Badge></span>
        {s.aspRef && <> · {t('reference')} <code data-testid="einv-send-ref">{s.aspRef}</code></>}
        {s.sentAt && <> · {tf('sent {date}', { date: fmtDate(s.sentAt.slice(0, 10)) })}</>}
        {s.attempts > 1 && <> · {tf('{n} sends', { n: s.attempts })}</>}
      </p>
      {s.test && <p className="small muted" data-testid="einv-send-test"><FlaskConical size={13} aria-hidden /> {t('Sent to the test connection only. Nothing reached an ASP, Peppol or the FTA.')}</p>}
      {s.status === 'rejected' && s.reason && <div className="einv-issues" role="alert" data-testid="einv-send-reason"><b>{t('Why it was rejected:')}</b> {s.reason}
        <div className="small muted">{t(s.changedSinceRejection ? 'The document has changed since, so it can be sent again.' : 'Fix the reason (often on the customer), then Send again shows here.')}</div></div>}
      {s.status === 'sent' && <p className="small muted">{t('The ASP has taken it. It is not accepted until the ASP answers: press Check status.')}</p>}
      {s.status === 'queued' && <p className="small muted">{t('It is being handed to the ASP, or the ASP did not answer. Check status asks the ASP for it.')}</p>}
      {!s.status && blocked && can('finance', 'post') && <p className="small muted" data-testid="einv-send-blocked">{tf('Not sent: {reason}', { reason: t(blocked) })}</p>}
      <div className="row gap">
        {s.canSend && <Btn variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => act(() => eInvSendOnServer(kind, docId))} data-testid="einv-send-btn">{t('Send')}</Btn>}
        {s.canSendAgain && <Btn variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => act(() => eInvSendOnServer(kind, docId))} data-testid="einv-send-again">{t('Send again')}</Btn>}
        {s.canCheck && <Btn icon={<RefreshCw size={15} />} disabled={busy} onClick={() => act(() => eInvStatusOnServer(kind, docId))} data-testid="einv-send-check">{t('Check status')}</Btn>}
        {s.status && !attempts && <Btn size="sm" icon={<History size={13} />} onClick={showAttempts} data-testid="einv-send-history">{t('Every attempt')}</Btn>}
      </div>
      {attempts && <ul className="small einv-attempts" data-testid="einv-send-attempts">{attempts.map((a, i) => <li key={i}>{fmtDate(a.at.slice(0, 10))} {a.at.slice(11, 16)} UTC · {a.by} · {t(a.action === 'send' ? 'Send' : 'Status check')}: <b>{t(RESULT[a.result] ?? a.result)}</b>{a.aspRef ? ` · ${a.aspRef}` : ''}{a.message ? ` · ${a.message}` : ''}</li>)}</ul>}
    </div>
  )
}

/** Setup › Connection: the key, the test, and the switch that turns sending on or off for the whole company. */
export function EInvConnectionSetup({ c, canEdit }: { c: SEInvConnection; canEdit: boolean }) {
  const { busy, serverAct } = useApp()
  const [key, setKey] = useState('')
  const save = () => void serverAct(() => eInvKeyOnServer(key), t(c.keyHint ? 'New key saved. Test it before sending.' : 'Key saved. Test it before sending.')).then(r => { if (r) setKey('') })
  return (
    <div className="einv-connection" data-testid="einv-connection">
      <h4><PlugZap size={15} aria-hidden /> {t('Connection')}</h4>
      <p className="small muted">{t('Only the test connection is available until your ASP is chosen and its sandbox key arrives. It never leaves PROfix: it checks each document as an ASP would, and every status it gives is marked as a test. Documents go out only when someone presses Send.')}</p>
      <p className="small" data-testid="einv-connection-state">
        <span data-testid="einv-sending"><Badge tone={c.sending ? 'green' : 'neutral'}>{t(c.sending ? 'Sending is on' : 'Sending is off')}</Badge></span> · {t(c.providerName)}
        {c.keyHint ? <> · {t('key')} <code data-testid="einv-key-hint">{c.keyHint}</code>{c.keySetBy ? ` ${tf('saved by {name}', { name: c.keySetBy })}` : ''}{c.keySetAt ? ` ${tf('on {date}', { date: fmtDate(c.keySetAt.slice(0, 10)) })}` : ''}</> : ` · ${t('no key saved')}`}
        {c.testedAt && <> · {t('last test')} <span data-testid="einv-test-result"><Badge tone={c.testOk ? 'green' : 'red'}>{t(c.testOk ? 'Passed' : 'Failed')}</Badge></span></>}
      </p>
      {c.testNote && <p className="small muted" data-testid="einv-test-note">{t(c.testNote)}</p>}
      {canEdit && <>
        <div className="form-grid">
          <Field label="Connection key" hint={t('Typed once and kept sealed on the server. Only its last four characters are shown again.')}>
            <input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={c.keyHint ? tf('Replace {hint}', { hint: c.keyHint }) : t('Paste the key')} data-testid="einv-key" />
          </Field>
        </div>
        <div className="row gap">
          {key.trim() && <Btn icon={<KeyRound size={15} />} disabled={busy} onClick={save} data-testid="einv-key-save">{t(c.keyHint ? 'Replace key' : 'Save key')}</Btn>}
          {c.keyHint && !key.trim() && <Btn disabled={busy} onClick={() => void serverAct(() => eInvTestOnServer(), r => r.ok ? tf('Test passed: {message}', { message: t(r.message) }) : tf('Test failed: {message}', { message: t(r.message) }))} data-testid="einv-test">{t('Test the connection')}</Btn>}
          {c.keyHint && !c.sending && c.testOk && <Btn variant="primary" disabled={busy || !!c.blocked && c.blocked !== 'Sending is switched off.'} onClick={() => void serverAct(() => eInvConnectionOnServer(true), t('Sending is on. Send now shows on ready documents.'))} data-testid="einv-sending-on">{t('Switch sending on')}</Btn>}
          {c.sending && <Btn variant="danger" disabled={busy} onClick={() => void serverAct(() => eInvConnectionOnServer(false), t('Sending is off. Nothing more is sent until it is switched on.'))} data-testid="einv-sending-off">{t('Switch sending off')}</Btn>}
          {c.keyHint && !key.trim() && <Btn variant="ghost" disabled={busy} onClick={() => void serverAct(() => eInvRemoveKeyOnServer(), t('Key removed. Sending is off.'))} data-testid="einv-key-remove">{t('Remove key')}</Btn>}
        </div>
        {c.blocked && c.blocked !== 'Sending is switched off.' && c.blocked !== 'Save the connection key first.' && <p className="small muted" data-testid="einv-connection-blocked">{t(c.blocked)}</p>}
      </>}
      {!canEdit && <p className="small muted">{t('Only Finance can change the connection.')}</p>}
    </div>
  )
}

/** The e-invoice status of each sent document, for the invoice and credit note lists; nothing until sending is used. */
export function useEInvStatuses(kind: 'invoice' | 'credit-note') {
  const { server, can, idx } = useApp()
  const [map, setMap] = useState<Map<string, { status: string; label: string }> | null>(null)
  const allowed = server && can('finance', 'view')
  useEffect(() => {
    if (!allowed) { setMap(null); return }
    let live = true
    eInvStatusesOnServer().then(r => { if (live) setMap(r.used ? new Map(r.docs.filter(d => d.kind === kind).map(d => [d.id, d])) : null) }, () => { if (live) setMap(null) })
    return () => { live = false }
  }, [allowed, kind, idx.data])
  return map
}
