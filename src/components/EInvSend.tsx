import { useEffect, useState } from 'react'
import { Send, RefreshCw, KeyRound, PlugZap, History, FlaskConical, Inbox } from 'lucide-react'
import { useApp } from '../lib/store'
import { eInvSendOnServer, eInvStatusOnServer, eInvAttemptsOnServer, eInvConnectionOnServer, eInvKeyOnServer, eInvRemoveKeyOnServer, eInvTestOnServer, eInvStatusesOnServer, eInvRetryOnServer, eInvReceivingOnServer,
  type SEInvSend, type SEInvConnection } from '../lib/server'
import { Btn, Badge, Field } from './ui'
import { fmtDate } from '../lib/util'
import { t, tf } from '../lib/i18n'
import { EInvProvider } from './EInvProvider'

/* Report step 3B (21 Dec, e-invoicing design PR 2): each document's e-invoice status and its one valid next step, the
   connection in Setup, and the status column the invoice and credit note lists show once sending is used.
   - Send shows only for a ready document that has not been sent; Send again only after a rejection, once the document has
     changed; Check status only while the ASP has not answered. Each goes once its step is done.
   - Accepted comes only from the ASP's answer. On the test connection nothing leaves PROfixs, and every status says (test).
   - The key is typed once and never shown again: only its last four characters.
   25 Dec: a provider can be connected in place of the test connection (EInvProvider). A send that got no answer is tried again
   by the server, with Try again now for someone who does not want to wait, and suppliers' e-invoices can be received. */

const TONE: Record<string, 'green' | 'amber' | 'red' | 'blue' | 'neutral'> = { accepted: 'green', sent: 'blue', queued: 'amber', rejected: 'red' }
const RESULT: Record<string, string> = { queued: 'Queued', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', failed: 'No answer' }
/** Dubai time, as the documents are dated. */
const when = (iso: string) => new Date(Date.parse(iso) + 4 * 3600_000).toISOString()
export const einvTone = (status: string | null | undefined) => (status && TONE[status]) || 'neutral'

/** The status of one invoice or credit note with the ASP, and its next step. */
export function EInvSendBox({ kind, docId, no: docNo, send, blocked, sandbox, onDone }: { kind: 'invoice' | 'credit-note'; docId: string; no?: string; send: SEInvSend; blocked: string; /** the provider's own test system, not the built-in test connection */ sandbox?: boolean; onDone?: () => void }) {
  const { busy, serverAct, toast, can } = useApp()
  const no = docNo || t(kind === 'invoice' ? 'The invoice' : 'The credit note')
  const [attempts, setAttempts] = useState<Awaited<ReturnType<typeof eInvAttemptsOnServer>> | null>(null)
  // no answer and a rejection are not good news: they show as such, not with a tick
  const act = (fn: () => Promise<{ result: string; error?: string }>) => void serverAct(fn).then(r => {
    if (r) toast(r.error || r.result === 'rejected' ? 'err' : 'ok', r.error ? tf('No answer yet: {error} PROfixs tries again by itself.', { error: t(r.error) })
      : r.result === 'accepted' ? tf('{no} was accepted.', { no }) : r.result === 'rejected' ? tf('{no} was rejected. The reason is below.', { no }) : r.result === 'sent' ? tf('{no} was handed to the ASP. Check its status for the answer.', { no }) : `${no}: ${r.result}.`)
    setAttempts(null); onDone?.()
  })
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
      {s.test && <p className="small muted" data-testid="einv-send-test"><FlaskConical size={13} aria-hidden /> {t(sandbox ? 'Sent to the provider\'s test system (sandbox) only. It does not count as an e-invoice for Peppol or the FTA.' : 'Sent to the test connection only. Nothing reached an ASP, Peppol or the FTA.')}</p>}
      {s.status === 'rejected' && s.reason && <div className="einv-issues" role="alert" data-testid="einv-send-reason"><b>{t('Why it was rejected:')}</b> {s.reason}
        <div className="small muted">{t(s.changedSinceRejection ? 'The document has changed since, so it can be sent again.' : s.canSendAgain ? 'Fix the reason first. If it was outside PROfixs, such as a buyer not registered yet, the same document can be sent again.' : 'Fix the reason (often on the customer), then Send again shows here.')}</div></div>}
      {s.status === 'sent' && <p className="small muted">{t(s.test ? 'The ASP has taken it. It is not accepted until the ASP answers: press Check status.' : 'The ASP has taken it. PROfixs asks for its answer every few minutes; Check status asks now.')}</p>}
      {s.status === 'queued' && <p className="small muted" data-testid="einv-send-queued">{!s.fails ? t('It is being handed to the ASP, or the ASP did not answer. Check status asks the ASP for it.')
        : <>{tf('No answer yet: {error}', { error: t(s.lastError ?? '') })} {s.nextTryAt ? tf('PROfixs tries again by itself on {date} at {time}.', { date: fmtDate(when(s.nextTryAt).slice(0, 10)), time: when(s.nextTryAt).slice(11, 16) }) : blocked ? tf('Not sent: {reason}', { reason: t(blocked) }) : t('PROfixs has stopped trying. Press Try again now once the provider works again.')}</>}</p>}
      {!s.status && blocked && can('finance', 'post') && <p className="small muted" data-testid="einv-send-blocked">{tf('Not sent: {reason}', { reason: t(blocked) })}</p>}
      <div className="row gap">
        {s.canSend && <Btn variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => act(() => eInvSendOnServer(kind, docId))} data-testid="einv-send-btn">{t('Send')}</Btn>}
        {s.canSendAgain && <Btn variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => act(() => eInvSendOnServer(kind, docId))} data-testid="einv-send-again">{t('Send again')}</Btn>}
        {s.canRetry && <Btn variant="primary" icon={<RefreshCw size={15} />} disabled={busy} onClick={() => act(() => eInvRetryOnServer(kind, docId))} data-testid="einv-send-retry">{t('Try again now')}</Btn>}
        {s.canCheck && <Btn icon={<RefreshCw size={15} />} disabled={busy} onClick={() => act(() => eInvStatusOnServer(kind, docId))} data-testid="einv-send-check">{t('Check status')}</Btn>}
        {s.status && !attempts && <Btn size="sm" icon={<History size={13} />} onClick={showAttempts} data-testid="einv-send-history">{t('Every attempt')}</Btn>}
      </div>
      {attempts && <ul className="small einv-attempts" data-testid="einv-send-attempts">{attempts.map((a, i) => <li key={i}>{fmtDate(when(a.at).slice(0, 10))} {when(a.at).slice(11, 16)} · {a.by} · {t(a.action === 'send' ? 'Send' : 'Status check')}: <b>{t(RESULT[a.result] ?? a.result)}</b>{a.aspRef ? ` · ${a.aspRef}` : ''}{a.message ? ` · ${a.message}` : ''}</li>)}</ul>}
    </div>
  )
}

/** Setup › Connection: the key, the test, and the switch that turns sending on or off for the whole company. */
export function EInvConnectionSetup({ c, canEdit }: { c: SEInvConnection; canEdit: boolean }) {
  const { busy, serverAct, toast } = useApp()
  const [key, setKey] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const save = () => void serverAct(() => eInvKeyOnServer(key), t(c.keyHint ? 'New key saved. Test it before sending.' : 'Key saved. Test it before sending.')).then(r => { if (r) setKey('') })
  return (
    <div className="einv-connection" data-testid="einv-connection">
      <h4><PlugZap size={15} aria-hidden /> {t('Connection')}</h4>
      <p className="small muted">{t(c.provider === 'test' ? 'The test connection is used until you connect your provider. It never leaves PROfixs: it checks each document as an ASP would, and every status it gives is marked as a test. Documents go out only when someone presses Send.'
        : c.test ? 'Documents go to the provider\'s test system (sandbox) when someone presses Send. Every status is marked as a test, and nothing counts for Peppol or the FTA.' : 'Documents go to the provider for real when someone presses Send: it delivers them over Peppol and reports them to the FTA.')}</p>
      <EInvProvider c={c} canEdit={canEdit} />
      <p className="small" data-testid="einv-connection-state">
        <span data-testid="einv-sending"><Badge tone={c.sending ? 'green' : 'neutral'}>{t(c.sending ? 'Sending is on' : 'Sending is off')}</Badge></span> · <span data-testid="einv-receiving"><Badge tone={c.receiving ? 'green' : 'neutral'}>{t(c.receiving ? 'Receiving is on' : 'Receiving is off')}</Badge></span> · {t(c.providerName)}
        {c.keyHint ? <> · {t('key')} <code data-testid="einv-key-hint">{c.keyHint}</code>{c.keySetBy ? ` ${tf('saved by {name}', { name: c.keySetBy })}` : ''}{c.keySetAt ? ` ${tf('on {date}', { date: fmtDate(c.keySetAt.slice(0, 10)) })}` : ''}</> : ` · ${t('no key saved')}`}
        {c.testedAt && <> · {t('last test')} <span data-testid="einv-test-result"><Badge tone={c.testOk ? 'green' : 'red'}>{t(c.testOk ? 'Passed' : 'Failed')}</Badge></span></>}
      </p>
      {c.testNote && <p className="small muted" data-testid="einv-test-note">{t(c.testNote)}</p>}
      {canEdit && <>
        <div className="form-grid">
          <Field label="Connection key" hint={t(c.provider === 'http' && (c.config.auth === 'basic' || c.config.auth === 'oauth') ? 'The client ID and the secret with a colon between, as ID:secret. Kept sealed on the server; only the last four characters are shown again.' : 'Typed once and kept sealed on the server. Only its last four characters are shown again.')}>
            <input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={c.keyHint ? tf('Replace {hint}', { hint: c.keyHint }) : t('Paste the key')} data-testid="einv-key" />
          </Field>
        </div>
        <div className="row gap">
          {key.trim() && <Btn icon={<KeyRound size={15} />} disabled={busy} onClick={save} data-testid="einv-key-save">{t(c.keyHint ? 'Replace key' : 'Save key')}</Btn>}
          {c.keyHint && !key.trim() && <Btn disabled={busy} onClick={() => void serverAct(() => eInvTestOnServer()).then(r => { if (r) toast(r.ok ? 'ok' : 'err', r.ok ? tf('Test passed: {message}', { message: t(r.message) }) : tf('Test failed: {message}', { message: t(r.message) })) })} data-testid="einv-test">{t('Test the connection')}</Btn>}
          {c.keyHint && !c.sending && c.testOk && <Btn variant="primary" disabled={busy || !!c.blocked && c.blocked !== 'Sending is switched off.'} onClick={() => { if (c.test || confirmed) void serverAct(() => eInvConnectionOnServer(true), t('Sending is on. Send now shows on ready documents.')).then(() => setConfirmed(false)); else setConfirmed(true) }} data-testid="einv-sending-on">{t(confirmed ? 'Yes, send real e-invoices' : 'Switch sending on')}</Btn>}
          {c.sending && <Btn variant="danger" disabled={busy} onClick={() => void serverAct(() => eInvConnectionOnServer(false), t('Sending is off. Nothing more is sent until it is switched on.'))} data-testid="einv-sending-off">{t('Switch sending off')}</Btn>}
          {c.keyHint && !c.receiving && c.testOk && <Btn icon={<Inbox size={15} />} disabled={busy} onClick={() => void serverAct(() => eInvReceivingOnServer(true), t('Receiving is on. Supplier e-invoices are in the Received tab.'))} data-testid="einv-receiving-on">{t('Switch receiving on')}</Btn>}
          {c.receiving && <Btn variant="danger" disabled={busy} onClick={() => void serverAct(() => eInvReceivingOnServer(false), t('Receiving is off. What came before stays in the Received tab.'))} data-testid="einv-receiving-off">{t('Switch receiving off')}</Btn>}
          {c.keyHint && !key.trim() && <Btn variant="ghost" disabled={busy} onClick={() => void serverAct(() => eInvRemoveKeyOnServer(), t(c.receiving ? 'Key removed. Sending and receiving are off.' : 'Key removed. Sending is off.'))} data-testid="einv-key-remove">{t('Remove key')}</Btn>}
        </div>
        {confirmed && !c.sending && <p className="small warn-text" role="alert" data-testid="einv-live-warn">{t('This is the live system: every document sent from now on is a real tax document and cannot be taken back. Press again to switch it on.')}</p>}
        {c.receiveNote && <p className="small warn-text" role="alert" data-testid="einv-receive-note">{tf('The last check for supplier e-invoices did not work: {error}', { error: t(c.receiveNote) })}</p>}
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
