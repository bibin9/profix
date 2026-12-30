import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Send, ShieldCheck, Undo2, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { useOnRefresh } from '../lib/useOnRefresh'
import { t as tx, tf } from '../lib/i18n'
import { decideApprovalOnServer, masterActOnServer, masterChangeOnServer, withdrawApprovalOnServer, type MasterChange, type MasterKind } from '../lib/process'
import { Btn, Field, Modal } from './ui'

const HEAD: Record<MasterChange['status'], string> = { pending: 'Waiting for approval.', approved: 'Approved.', rejected: 'Rejected.', sent_back: 'Sent back for revision.', not_sent: 'Not sent for approval.' }

/**
 * What waits for approval on a customer, supplier or item: a new record, or a change beside the values in use, with the step that is
 * next for this user. Nothing is shown where nothing waits, which is always so in a company without a rule for them.
 */
export function MasterApproval({ kind, id }: { kind: MasterKind; id: string }) {
  const { serverAct, busy } = useApp()
  const [c, setC] = useState<MasterChange | null>(null)
  const [ask, setAsk] = useState<'reject' | 'send-back' | 'drop' | null>(null)
  const [reason, setReason] = useState('')
  // someone who may not see it is shown nothing, the same as when nothing waits
  const load = useCallback(() => { void masterChangeOnServer(kind, id).then(setC, () => setC(null)) }, [kind, id])
  useEffect(() => { load() }, [load])
  useOnRefresh(load)
  if (!c || c.kind !== kind) return null
  const can = (a: string) => c.actions.includes(a), change = c.action === 'change', no = c.docNo
  const done = (r: unknown) => { if (r) { setAsk(null); setReason(''); load() } }
  const act = (what: 'send' | 'use' | 'drop') => void serverAct(() => masterActOnServer(kind, id, what), r => tx(r.message)).then(done)
  const decide = (what: 'approve' | 'reject' | 'send-back') => void serverAct(() => decideApprovalOnServer(c.requestId!, what, reason.trim()), r => {
    if (what !== 'approve') return tf(what === 'reject' ? '{no} rejected. {who} has been told why.' : '{no} sent back to {who} for revision.', { no, who: c.by })
    if (r.status === 'approved') return `${tf('{no} approved.', { no })} ${tx(r.next ?? '')}`
    return r.waitingFor ? tf('{no} approved by you. It still waits for {left}.', { no, left: r.waitingFor }) : tf('{no} approved at your level. It now waits for the next level.', { no })
  }).then(done)
  return (
    <div className="banner warn proc-box" data-testid="master-approval" data-status={c.status}>
      <div><ShieldCheck size={16} aria-hidden /> <b>{tx(HEAD[c.status])}</b> <span data-testid="ma-message">{tx(c.message)}</span></div>
      <div className="small muted">{tx(change ? 'The values in use stay until the change is approved.' : 'It can be chosen on a document now. The document can go on once this is approved.')}</div>
      {change && c.lines.length > 0 && <table className="dt ma-lines" data-testid="ma-lines">
        <thead><tr><th>{tx('Field')}</th><th>{tx('Now')}</th><th>{tx('New')}</th></tr></thead>
        <tbody>{c.lines.map(l => <tr key={l.label}><td>{tx(l.label)}</td><td>{l.from || '–'}</td><td><b>{l.to || '–'}</b></td></tr>)}</tbody></table>}
      {c.actions.length > 0 && <div className="inline-form">
        {can('approve') && <Btn variant="primary" icon={<Check size={15} />} disabled={busy} onClick={() => decide('approve')} data-testid="ma-approve">Approve</Btn>}
        {can('send_back') && <Btn icon={<Undo2 size={15} />} disabled={busy} onClick={() => { setReason(''); setAsk('send-back') }} data-testid="ma-back">Send back</Btn>}
        {can('reject') && <Btn variant="danger" icon={<X size={15} />} disabled={busy} onClick={() => { setReason(''); setAsk('reject') }} data-testid="ma-reject">Reject</Btn>}
        {can('use') && <Btn variant="primary" icon={<Check size={15} />} disabled={busy} onClick={() => act('use')} data-testid="ma-use">{tx('Put it to use')}</Btn>}
        {can('send') && <Btn variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => act('send')} data-testid="ma-send">{tx(c.status === 'not_sent' ? 'Send for approval' : 'Send for approval again')}</Btn>}
        {can('withdraw') && <Btn icon={<Undo2 size={15} />} disabled={busy} data-testid="ma-withdraw"
          onClick={() => void serverAct(() => withdrawApprovalOnServer(c.requestId!), tf('{no} is no longer waiting for approval. You can change it or send it again.', { no })).then(done)}>{tx('Withdraw from approval')}</Btn>}
        {can('drop') && <Btn icon={<X size={15} />} disabled={busy} onClick={() => setAsk('drop')} data-testid="ma-drop">{tx('Drop the change')}</Btn>}
      </div>}
      {ask === 'drop' && <Modal ask title={tx('Drop this change?')} onClose={() => setAsk(null)} actions={<>
        <Btn variant="danger" disabled={busy} onClick={() => act('drop')} data-testid="ma-drop-yes">{tx('Drop the change')}</Btn><Btn onClick={() => setAsk(null)}>Cancel</Btn></>}>
        <p className="small">{tx('What was entered is removed. The values in use stay as they are.')}</p></Modal>}
      {(ask === 'reject' || ask === 'send-back') && <Modal title={tf(ask === 'reject' ? 'Reject {no}' : 'Send {no} back for revision', { no })} onClose={() => setAsk(null)} actions={<>
        <Btn variant={ask === 'reject' ? 'danger' : 'primary'} disabled={busy || reason.trim().length < 3} onClick={() => decide(ask)} data-testid="ma-reason-save">{ask === 'reject' ? 'Reject' : 'Send back'}</Btn><Btn onClick={() => setAsk(null)}>Cancel</Btn></>}>
        <Field label={ask === 'reject' ? 'Why is it rejected?' : 'What should be revised?'} required wide><textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} data-testid="ma-reason" /></Field></Modal>}
    </div>
  )
}

/**
 * On the edit form of a record: what somebody entered and did not get approved is put back in the fields, so nothing is typed twice;
 * while it still waits, the form says so before anything is typed.
 */
export function KeptChange({ kind, id, fill }: { kind: MasterKind; id: string; fill: (row: Record<string, unknown>) => void }) {
  const [c, setC] = useState<MasterChange | null>(null)
  const put = useRef(fill)
  useEffect(() => {
    let live = true
    void masterChangeOnServer(kind, id).then(r => { if (!live) return; setC(r); if (r?.proposed) put.current(r.proposed) }, () => {})
    return () => { live = false }
  }, [kind, id])
  if (!c || c.kind !== kind || c.action !== 'change') return null
  if (c.status === 'pending') return <div className="banner warn" data-testid="kept-waiting">{tx('A change waits for approval. It can be changed again once that is decided or taken back.')}</div>
  return c.proposed ? <div className="banner info" data-testid="kept-change"><b>{tx(HEAD[c.status])}</b> {tx('These are the values that were entered. Correct them and save to send them again.')}{c.status !== 'not_sent' && <div className="small">{tx(c.message)}</div>}</div> : null
}
