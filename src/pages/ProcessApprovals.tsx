import { useOnRefresh } from '../lib/useOnRefresh'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { TransferRequestsWaiting } from '../drawers/TransferRequest'
import { Check, Undo2, X, UserCheck, UserPlus, Plus } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Btn, Section, Badge, Field, Modal, EmptyState } from '../components/ui'
import { fmtAED, fmtDate, today } from '../lib/util'
import { companyWhen } from '../lib/when'
import { approvalsOnServer, decideApprovalOnServer, withdrawApprovalOnServer, reassignApprovalOnServer, delegatesOnServer, addDelegateOnServer, endDelegateOnServer, type InboxRow, type Delegate, type ProcRecordType } from '../lib/process'

const DRAWER: Record<ProcRecordType, (id: string) => DrawerSpec> = { quotation: id => ({ kind: 'quote', id }), sales_order: id => ({ kind: 'so', id }), purchase_order: id => ({ kind: 'po', id }), transfer: id => ({ kind: 'transfer', id }),
  sales_return: id => ({ kind: 'retreq', id }), purchase_return: id => ({ kind: 'retreq', id }) }
/** A document held before it is posted is still a draft: its draft opens. */
const drawerOf = (r: InboxRow): DrawerSpec => (DRAWER[r.docType as ProcRecordType] ?? ((id: string) => ({ kind: 'posting-draft', id })))(r.docId)
const TONE: Record<string, 'amber' | 'green' | 'red' | 'blue'> = { pending: 'amber', approved: 'green', rejected: 'red', sent_back: 'blue' }
const WORD: Record<string, string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', sent_back: 'Sent back' }
const when = (iso: string) => companyWhen(iso, { year: false })
const TABS = [['mine', 'Waiting for me'], ['sent', 'Sent by me'], ['all', 'All']] as const

/**
 * Approvals from Process Setup (server): what waits for me, with Approve / Send back / Reject on the row so it is
 * decided from this one screen; what I sent; and who decides for me while I am away.
 */
export function ServerApprovals() {
  const { idx, serverAct, busy, openDrawer, toast } = useApp()
  const [tab, setTab] = useState<'mine' | 'sent' | 'all'>('mine')
  const [rows, setRows] = useState<InboxRow[] | null>(null)
  const [ask, setAsk] = useState<{ row: InboxRow; what: 'reject' | 'send-back' } | null>(null)
  const [reason, setReason] = useState('')
  const [move, setMove] = useState<InboxRow | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(() => { approvalsOnServer(tab).then(setRows, e => { setRows([]); toast('err', (e as Error).message) }) }, [tab, toast])
  // read again whenever the books reload (a decision here or on a document)
  useEffect(() => { load() }, [load, idx.data])
  const decide = (row: InboxRow, what: 'approve' | 'reject' | 'send-back', why = '') => void serverAct(() => decideApprovalOnServer(row.id, what, why),
    r => what === 'approve' ? (r.status === 'approved' ? `${row.docNo} approved. ${row.requestedBy} has been told.` : `${row.docNo} approved at your level. It now waits for the next level.`) : what === 'reject' ? `${row.docNo} rejected. ${row.requestedBy} has been told why.` : `${row.docNo} sent back to ${row.requestedBy} for revision.`)
    .then(r => { if (r) { setAsk(null); setReason('') } })
  return (
    <div data-testid="proc-approvals">
      {tab === 'mine' && <TransferRequestsWaiting />}
      <div className="toolbar slim"><div className="seg" role="tablist">{TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { if (id === tab) { load(); return } setRows(null); setTab(id) }} data-testid={`pa-tab-${id}`}>{label}</button>)}</div></div>
      <div className="card table-card">
        {!rows ? <p className="small muted" style={{ padding: 14 }}>Loading…</p> : !rows.length ? <EmptyState title={tab === 'mine' ? 'Nothing is waiting for you' : 'Nothing here'}>{tab === 'mine' ? 'Documents that need your approval appear here, and in the bell at the top.' : 'Approval requests appear here once a document is sent for approval.'}</EmptyState> : (
          <table className="dt" data-testid="pa-table"><thead><tr><th>Document</th><th>Customer / supplier</th><th className="num">Value</th><th>Why it needs approval</th><th>Sent by</th><th>Status</th><th /></tr></thead>
            <tbody>{rows.map(r => <Fragment key={r.id}>
              <tr data-testid={`pa-row-${r.docNo}`}>
                <td><button className="link" onClick={() => openDrawer(drawerOf(r))} data-testid={`pa-open-${r.docNo}`}><b>{r.docNo}</b></button><div className="small muted">{r.doc} · {r.branchName}</div></td>
                <td>{r.party}</td><td className="num">{r.amount == null ? '' : fmtAED(Number(r.amount))}</td>
                <td>{r.reasons.join('; ')}<div className="small muted">Rule: {r.rule}{r.levels > 1 ? ` · level ${r.level} of ${r.levels}` : ''}{r.note ? ` · note: ${r.note}` : ''}</div></td>
                <td>{r.requestedBy}<div className="small muted">{when(r.requestedAt)}</div></td>
                <td><Badge tone={TONE[r.status] ?? 'blue'}>{WORD[r.status] ?? r.status}</Badge>{r.status === 'pending' && r.waitingFor && <div className="small muted">for {r.waitingFor}{r.escalated ? ' · escalated' : ''}</div>}{r.actingFor && <div className="small muted">you decide for {r.actingFor}</div>}</td>
                <td className="num"><div className="pa-acts">
                  {r.actions.includes('approve') && <><Btn size="sm" variant="primary" icon={<Check size={14} />} disabled={busy} onClick={() => decide(r, 'approve')} data-testid={`pa-approve-${r.docNo}`}>Approve</Btn>{' '}
                    <Btn size="sm" icon={<Undo2 size={14} />} disabled={busy} onClick={() => { setReason(''); setAsk({ row: r, what: 'send-back' }) }} data-testid={`pa-back-${r.docNo}`}>Send back</Btn>{' '}
                    <Btn size="sm" variant="danger" icon={<X size={14} />} disabled={busy} onClick={() => { setReason(''); setAsk({ row: r, what: 'reject' }) }} data-testid={`pa-reject-${r.docNo}`}>Reject</Btn>{' '}</>}
                  {r.actions.includes('withdraw') && <><Btn size="sm" icon={<Undo2 size={14} />} disabled={busy} onClick={() => void serverAct(() => withdrawApprovalOnServer(r.id), `${r.docNo} is no longer waiting for approval. You can change it or send it again.`)} data-testid={`pa-withdraw-${r.docNo}`}>Withdraw</Btn>{' '}</>}
                  {r.actions.includes('reassign') && <><Btn size="sm" icon={<UserPlus size={14} />} disabled={busy} onClick={() => setMove(r)} data-testid={`pa-reassign-${r.docNo}`}>Reassign</Btn>{' '}</>}
                  {r.steps.length > 0 && <button className="link small" onClick={() => setOpen(open === r.id ? null : r.id)} data-testid={`pa-trail-${r.docNo}`}>{open === r.id ? 'Hide trail' : 'Trail'}</button>}
                </div></td>
              </tr>
              {open === r.id && <tr><td colSpan={7}><ul className="history" data-testid="pa-steps">{r.steps.map((s, i) => <li key={i}><span className="h-when">{when(s.at)}</span><span><b>Level {s.level}: {WORD[s.decision] ?? s.decision}</b>{s.reason ? <span className="muted"> · {s.reason}</span> : null}</span><span className="h-who">{s.by}{s.actingFor ? <span className="muted"> (for {s.actingFor})</span> : null}</span></li>)}</ul></td></tr>}
            </Fragment>)}</tbody></table>)}
      </div>
      <Delegates />
      {move && <Reassign row={move} onClose={() => setMove(null)} />}
      {ask && <Modal title={ask.what === 'reject' ? `Reject ${ask.row.docNo}` : `Send ${ask.row.docNo} back for revision`} onClose={() => setAsk(null)} actions={<>
        <Btn variant={ask.what === 'reject' ? 'danger' : 'primary'} disabled={busy || reason.trim().length < 3} onClick={() => decide(ask.row, ask.what, reason)} data-testid="pa-reason-save">{ask.what === 'reject' ? 'Reject' : 'Send back'}</Btn>
        <Btn onClick={() => setAsk(null)}>Cancel</Btn></>}>
        <Field label={ask.what === 'reject' ? 'Why is it rejected?' : 'What should be revised?'} required wide hint={`${ask.row.requestedBy} sees this on the document and in their notifications.`}>
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} data-testid="pa-reason" />
        </Field>
      </Modal>}
    </div>
  )
}

/** An administrator moves a waiting approval to one person, with a reason (the approver is away or has left). */
function Reassign({ row, onClose }: { row: InboxRow; onClose: () => void }) {
  const { serverAct, busy, toast } = useApp()
  const [users, setUsers] = useState<{ id: string; name: string }[]>([])
  const [to, setTo] = useState('')
  const [why, setWhy] = useState('')
  useEffect(() => { delegatesOnServer().then(d => setUsers(d.users), e => toast('err', (e as Error).message)) }, [toast])
  return (
    <Modal title={`Reassign ${row.docNo}`} onClose={onClose} actions={<>
      <Btn variant="primary" disabled={busy || !to || why.trim().length < 3} onClick={() => void serverAct(() => reassignApprovalOnServer(row.id, to, why.trim()), r => `${row.docNo} now waits for ${r.waitingFor}. They have been told.`).then(r => { if (r) onClose() })} data-testid="pa-reassign-save">Reassign</Btn>
      <Btn onClick={onClose}>Cancel</Btn></>}>
      <p className="small muted">It waits for {row.waitingFor ?? 'an approver'} now. The person you choose decides this level alone; the next levels stay as they are set up.</p>
      <Field label="Who should decide it" required wide><select value={to} onChange={e => setTo(e.target.value)} data-testid="pa-reassign-to"><option value="">Choose a person</option>{users.filter(u => u.name !== row.requestedBy).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="Why is it moved?" required wide hint="Kept in the audit log"><textarea rows={2} value={why} onChange={e => setWhy(e.target.value)} maxLength={300} data-testid="pa-reassign-why" /></Field>
    </Modal>
  )
}

/** Out of office: someone decides my approvals for a set of days. An administrator can set it for anyone. */
function Delegates() {
  const { serverAct, busy, toast } = useApp()
  const [d, setD] = useState<Awaited<ReturnType<typeof delegatesOnServer>> | null>(null)
  const [add, setAdd] = useState(false)
  const blank = () => ({ userId: '', delegateId: '', from: today(), to: today(), note: '' })
  const [f, setF] = useState(blank)
  const load = useCallback(() => { delegatesOnServer().then(setD, e => toast('err', (e as Error).message)) }, [toast])
  useEffect(() => { load() }, [load])
  useOnRefresh(load)
  if (!d) return null
  const who = f.userId || d.me
  const save = () => void serverAct(() => addDelegateOnServer({ ...(f.userId && f.userId !== d.me ? { userId: f.userId } : {}), delegateId: f.delegateId, from: f.from, to: f.to, note: f.note.trim() }), 'Delegate saved. They can decide in your place on those days.').then(r => { if (r) { setAdd(false); setF(blank()); load() } })
  const live = d.rows.filter(r => r.active)
  return (
    <Section title={<><UserCheck size={15} aria-hidden /> Out of office: who decides for me</>} actions={<Btn size="sm" icon={<Plus size={14} />} onClick={() => setAdd(true)} data-testid="pa-delegate-new">Add delegate</Btn>}>
      {!live.length ? <p className="small muted" data-testid="pa-delegates-empty">No delegate is set. When you are away, add one so approvals do not wait for you.</p> : (
        <table className="dt" data-testid="pa-delegates"><thead><tr><th>Approver</th><th>Decides for them</th><th>From</th><th>To</th><th>Note</th><th /></tr></thead>
          <tbody>{live.map((r: Delegate) => <tr key={r.id}><td>{r.userName}</td><td><b>{r.delegateName}</b></td><td>{fmtDate(r.from)}</td><td>{fmtDate(r.to)}</td><td>{r.note}{r.inForce ? <> <Badge tone="green">In force today</Badge></> : null}</td>
            <td className="num">{(d.canSetForOthers || r.userId === d.me) && <Btn size="sm" disabled={busy} onClick={() => void serverAct(() => endDelegateOnServer(r.id), 'Delegate ended.').then(x => { if (x) load() })} data-testid={`pa-delegate-end-${r.delegateName}`}>End</Btn>}</td></tr>)}</tbody></table>)}
      {add && <Modal title="Add a delegate" onClose={() => setAdd(false)} actions={<>
        <Btn variant="primary" disabled={busy || !f.delegateId || !f.from || !f.to || f.to < f.from} onClick={save} data-testid="pa-delegate-save">Save delegate</Btn>
        <Btn onClick={() => setAdd(false)}>Cancel</Btn></>}>
        <div className="form-grid">
          {d.canSetForOthers && <Field label="Approver who is away"><select value={who} onChange={e => setF({ ...f, userId: e.target.value })} data-testid="pa-delegate-user">{d.users.map(u => <option key={u.id} value={u.id}>{u.name}{u.id === d.me ? ' (me)' : ''}</option>)}</select></Field>}
          <Field label="Who decides for them" required><select value={f.delegateId} onChange={e => setF({ ...f, delegateId: e.target.value })} data-testid="pa-delegate-to"><option value="">Choose a person</option>{d.users.filter(u => u.id !== who).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          <Field label="First day" required><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} data-testid="pa-delegate-from" /></Field>
          <Field label="Last day" required><input type="date" value={f.to} min={f.from} onChange={e => setF({ ...f, to: e.target.value })} data-testid="pa-delegate-until" /></Field>
          <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="e.g. Annual leave" maxLength={200} data-testid="pa-delegate-note" /></Field>
        </div>
      </Modal>}
    </Section>
  )
}
