import { useState } from 'react'
import { CheckCircle2, X, ShieldCheck, History as HistoryIcon } from 'lucide-react'
import { useApp } from '../lib/store'
import { canDecide, decide, historyOf, rulesOf, userName } from '../lib/approvals'
import { Btn, Section, StatusBadge } from './ui'
import { fmtAED, fmtDate } from '../lib/util'

/** The approval request on a document, with Approve / Reject for someone allowed to decide. */
export function ApprovalBox({ approvalId }: { approvalId?: string }) {
  const { idx, act, user, busy } = useApp()
  const [note, setNote] = useState('')
  const a = idx.data.approvals.find(x => x.id === approvalId)
  if (!a) return null
  const mine = canDecide(idx.data, a, user)
  const who = rulesOf(idx.data).approverRoles.map(r => idx.data.roles.find(x => x.id === r)?.name ?? r).join(' or ')
  return (
    <div className={`approval-box ${a.status.toLowerCase()}`} data-testid="approval-box">
      <div className="ab-head"><ShieldCheck size={17} aria-hidden /><b>{a.no} · approval {a.status === 'Pending' ? 'needed' : a.status.toLowerCase()}</b><StatusBadge status={a.status} /></div>
      <ul className="ab-reasons">{a.reasons.map(r => <li key={r}>{r}</li>)}</ul>
      <p className="small muted">Requested by <b>{userName(idx.data, a.requestedBy)}</b> on {fmtDate(a.requestedOn)} · {fmtAED(a.amount)}{a.note ? <> · “{a.note}”</> : null}</p>
      {a.status !== 'Pending' && <p className="small">{a.status} by <b>{userName(idx.data, a.decidedBy)}</b> on {fmtDate(a.decidedOn!)}{a.decisionNote ? <> · “{a.decisionNote}”</> : null}</p>}
      {a.status === 'Pending' && (mine
        ? <div className="ab-actions"><input value={note} onChange={e => setNote(e.target.value)} placeholder="Note (needed to reject)" aria-label="Approval note" data-testid="approval-note" />
            <Btn variant="primary" icon={<CheckCircle2 size={15} />} disabled={busy} onClick={() => act(d => decide(d, a.id, user, true, note), `${a.docNo} approved.`)} data-testid="approval-approve">Approve</Btn>
            <Btn variant="ghost" icon={<X size={15} />} disabled={busy} onClick={() => act(d => decide(d, a.id, user, false, note), `${a.docNo} rejected and returned.`)} data-testid="approval-reject">Reject</Btn></div>
        : <p className="small muted">{a.requestedBy === user.id ? `Waiting for the ${who}. You cannot approve your own request.` : `Waiting for the ${who}.`}</p>)}
    </div>
  )
}

/** Who did what, when, on one document. */
export function History({ docId }: { docId: string }) {
  const { idx } = useApp()
  const rows = historyOf(idx.data, docId)
  if (!rows.length) return null
  return (
    <Section title={<><HistoryIcon size={15} aria-hidden /> History</>}>
      <ul className="history" data-testid="history">{rows.map(r => <li key={r.id}><span className="h-when">{new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        <span><b>{r.action}</b>{r.detail ? <span className="muted"> · {r.detail}</span> : null}</span><span className="h-who">{userName(idx.data, r.userId)} <span className="muted">({idx.data.roles.find(x => x.id === r.roleId)?.name})</span></span></li>)}</ul>
    </Section>
  )
}
