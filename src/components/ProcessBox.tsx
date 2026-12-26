import { t as tx, tf, tAttr } from '../lib/i18n'
import { companyWhen } from '../lib/when'
import { useEffect, useState } from 'react'
import { Check, Clock, Send, Undo2, X, ShieldCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { Btn, Modal, Field } from './ui'
import { decideApprovalOnServer, withdrawApprovalOnServer, sendForApprovalOnServer, setFieldAsker, FIELD_LABEL, type FieldAsk, type ProcDocType, type ProcState } from '../lib/process'


const TONE: Record<string, string> = { required: 'warn', pending: 'warn', rejected: 'warn', sent_back: 'warn', approved: 'info' }
const HEAD: Record<string, string> = { required: 'Approval needed.', pending: 'Waiting for approval.', rejected: 'Rejected.', sent_back: 'Sent back for revision.', approved: 'Approved.' }

/**
 * The approval state of a document and the one step that is next for this user: Send for approval for its maker,
 * Approve / Reject / Send back for whoever it waits for, and nothing for everyone else but the reason it is waiting.
 * Shown only where the company's Process Setup holds this document; a company on the default setup never sees it.
 */
export function ProcessBox({ docType, id, no, proc, next }: { docType: ProcDocType; id: string; no: string; proc?: ProcState
  /** The held step itself, offered once it is approved, for screens that have no button of their own for it. */
  next?: { label: string; run: () => Promise<unknown>; done: string } }) {
  const { serverAct, busy } = useApp()
  const [ask, setAsk] = useState<'reject' | 'send-back' | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  if (!proc) return null
  const a = proc.approval
  const can = (x: string) => proc.actions.includes(x)
  const decide = (what: 'approve' | 'reject' | 'send-back') => void serverAct(() => decideApprovalOnServer(a.requestId!, what, reason),
    r => what === 'approve' ? (r.status === 'approved' ? `${no} approved. ${r.next ? tx(r.next) : 'Its maker has been told.'}` : r.waitingFor ? `${no} approved by you. It still waits for ${r.waitingFor}.` : `${no} approved at your level. It now waits for the next level.`) : what === 'reject' ? `${no} rejected. Its maker has been told why.` : `${no} sent back for revision.`)
    .then(r => { if (r) { setAsk(null); setReason('') } })
  return (
    <div className={`banner ${TONE[a.status] ?? 'info'} proc-box`} data-testid="proc-box" data-status={a.status}>
      <div><ShieldCheck size={16} aria-hidden /> <b>{HEAD[a.status]}</b> <span data-testid="proc-message">{a.message}</span></div>
      {a.status === 'pending' && a.levels && a.levels > 1 && <div className="small muted">Level {a.level} of {a.levels} · rule: {a.rule}</div>}
      {a.status === 'pending' && a.dueAt && !a.sides && <div className="small muted" data-testid="proc-due">{tf('To be decided by {date}', { date: companyWhen(a.dueAt, { year: false }) })}</div>}
      {a.status === 'pending' && a.sides && <ul className="proc-sides" aria-label={tAttr('Asked at the same time')} data-testid="proc-sides">{a.sides.map(s => <li key={s.level} className={s.done ? 'done' : ''} data-testid={`proc-side-${s.level}`}>
        {s.done ? <Check size={14} aria-hidden /> : <Clock size={14} aria-hidden />} <span dir="auto">{s.who}</span> <span className="muted">{s.done ? `${tx('approved')}${s.by && !s.who.includes(s.by) ? ` (${s.by})` : ''}` : s.escalated ? tx('late') : s.dueAt ? tf('waiting, decide by {date}', { date: companyWhen(s.dueAt, { year: false }) }) : tx('waiting')}</span></li>)}</ul>}
      {can('submit_approval') && <div className="inline-form">
        <input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Note for the approver (optional)')} aria-label={tAttr('Note for the approver')} maxLength={300} style={{ minWidth: 260 }} data-testid="proc-note" />
        <Btn variant="primary" icon={<Send size={15} />} disabled={busy} data-testid="proc-submit" onClick={() => void serverAct(() => sendForApprovalOnServer(docType, id, note.trim()), `${no} sent for approval.`).then(r => { if (r) setNote('') })}>{a.status === 'required' ? 'Send for approval' : 'Send for approval again'}</Btn>
      </div>}
      {can('approve') && a.requestId && <div className="inline-form">
        <Btn variant="primary" icon={<Check size={15} />} disabled={busy} data-testid="proc-approve" onClick={() => decide('approve')}>Approve</Btn>
        <Btn icon={<Undo2 size={15} />} disabled={busy} data-testid="proc-send-back" onClick={() => { setReason(''); setAsk('send-back') }}>Send back for revision</Btn>
        <Btn variant="danger" icon={<X size={15} />} disabled={busy} data-testid="proc-reject" onClick={() => { setReason(''); setAsk('reject') }}>Reject</Btn>
      </div>}
      {can('withdraw') && a.requestId && <div className="inline-form"><Btn icon={<Undo2 size={15} />} disabled={busy} data-testid="proc-withdraw" onClick={() => void serverAct(() => withdrawApprovalOnServer(a.requestId!), `${no} is no longer waiting for approval. You can change it or send it again.`)}>Withdraw from approval</Btn></div>}
      {next && a.status === 'approved' && <div className="inline-form"><Btn variant="primary" icon={<Check size={15} />} disabled={busy} data-testid="proc-next" onClick={() => void serverAct(next.run, next.done)}>{next.label}</Btn></div>}
      {ask && <Modal title={ask === 'reject' ? `Reject ${no}` : `Send ${no} back for revision`} onClose={() => setAsk(null)} actions={<>
        <Btn variant={ask === 'reject' ? 'danger' : 'primary'} disabled={busy || reason.trim().length < 3} data-testid="proc-reason-save" onClick={() => decide(ask)}>{ask === 'reject' ? 'Reject' : 'Send back'}</Btn>
        <Btn onClick={() => setAsk(null)}>Cancel</Btn></>}>
        <Field label={ask === 'reject' ? 'Why is it rejected?' : 'What should be revised?'} required wide hint="The maker sees this on the document and in their notifications.">
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} data-testid="proc-reason" />
        </Field>
      </Modal>}
    </div>
  )
}

/**
 * Mandatory fields of Process Setup that the form in front of the user does not have: asked for in a popup over the
 * same screen, and the save goes on with them. Mounted once for the whole app.
 */
export function ProcessFieldAsk() {
  const [ask, setAsk] = useState<FieldAsk | null>(null)
  const [v, setV] = useState<Record<string, string>>({})
  useEffect(() => { setFieldAsker(a => { setV({}); setAsk(a) }); return () => setFieldAsker(null) }, [])
  if (!ask) return null
  const done = (out: Record<string, string> | null) => { ask.resolve(out); setAsk(null) }
  const ok = ask.ids.every(f => (v[f] ?? '').trim() !== '')
  return (
    <Modal title="One more detail is needed" onClose={() => done(null)} actions={<>
      {/* a plain button: the save that asked is still under way, which makes the app's primary buttons wait */}
      <button type="button" className="btn btn-primary" disabled={!ok} onClick={() => done(Object.fromEntries(ask.ids.map(f => [f, v[f]!.trim()])))} data-testid="proc-fields-save">{tx('Save and continue')}</button>
      <Btn onClick={() => done(null)} data-testid="proc-fields-cancel">Cancel</Btn></>}>
      <p className="small" data-testid="proc-fields-message">{ask.message}</p>
      {ask.ids.map((f, i) => <Field key={f} label={FIELD_LABEL[f]?.label ?? f} required>
        <input className="input" type={FIELD_LABEL[f]?.type ?? 'text'} maxLength={f === 'notes' ? 500 : 60} autoFocus={i === 0} value={v[f] ?? ''} onChange={e => setV(x => ({ ...x, [f]: e.target.value }))} data-testid={`proc-field-${f}`} />
      </Field>)}
    </Modal>
  )
}
