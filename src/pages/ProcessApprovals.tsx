import { useOnRefresh } from '../lib/useOnRefresh'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { Check, Eye, Pencil, Undo2, X, UserCheck, UserPlus, Plus } from 'lucide-react'
import { useApp, type DrawerSpec, type Route } from '../lib/store'
import { Btn, Section, Badge, Field, KV, Modal, EmptyState } from '../components/ui'
import { fmtAED, fmtDate, today } from '../lib/util'
import { companyWhen } from '../lib/when'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { whoName } from '../lib/setupWords'
import { decideClaimOnServer, decideLeaveOnServer, decideMrOnServer, estimateStepOnServer, musterStepOnServer, payrollStepOnServer } from '../lib/server'
import { com } from '../lib/commission'
import { usePages } from '../components/PagedRows'
import { SidePanel } from './ProcessSetup'
import { TodoList } from './TodoList'
import { MyReviews } from './MyReviews'
import { approveManyOnServer, takeTodoNext, todosOnServer, TODO_EVENT, tasksOnServer, taskDetailOnServer, decideApprovalOnServer, withdrawApprovalOnServer, reassignApprovalOnServer, delegatesOnServer, addDelegateOnServer, endDelegateOnServer, isMaster, type Delegate, type ManyResult, type MasterKind, type ModuleTask, type TaskBox, type TaskDetail, type TaskRow } from '../lib/process'

const DRAWER: Partial<Record<TaskRow['docType'], (id: string) => DrawerSpec>> = { quotation: id => ({ kind: 'quote', id }), sales_order: id => ({ kind: 'so', id }), purchase_order: id => ({ kind: 'po', id }), transfer: id => ({ kind: 'transfer', id }),
  sales_return: id => ({ kind: 'retreq', id }), purchase_return: id => ({ kind: 'retreq', id }), transfer_request: id => ({ kind: 'transfer', id }), expense_claim: id => ({ kind: 'claim', id }) }
/** Asked for by staff and held by a rule: a purchase request opens itself, a claim and a leave request are still drafts. */
const ownPanel = (r: TaskRow): DrawerSpec | undefined => r.source === 'workflow' && r.docType === 'material_request' ? { kind: 'mr', id: r.docId } : r.source === 'workflow' && r.docType === 'expense_claim' ? undefined : DRAWER[r.docType]?.(r.docId)
const TONE: Record<string, 'amber' | 'green' | 'red' | 'blue' | 'neutral'> = { pending: 'amber', approved: 'green', rejected: 'red', sent_back: 'blue', cancelled: 'neutral' }
const WORD: Record<string, string> = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', sent_back: 'Sent back', cancelled: 'Cancelled' }
const when = (at: string) => !at ? '' : at.length === 10 ? fmtDate(at) : companyWhen(at, { year: false })
type Tab = TaskBox | 'todo'
const TABS: [Tab, string][] = [['mine', 'To approve'], ['todo', 'To do'], ['sent', 'Sent by me'], ['returned', 'Returned to me'], ['done', 'Done'], ['all', 'All']]
const EMPTY: Record<TaskBox, [string, string]> = {
  mine: ['Nothing is waiting for you', 'Documents that need your approval appear here, and in the bell at the top.'],
  sent: ['Nothing here', 'Documents you sent for approval appear here until they are decided and after.'],
  returned: ['Nothing was returned to you', 'Documents sent back or rejected appear here until you change them and send them again.'],
  done: ['Nothing here', 'Documents you approved, rejected or sent back appear here.'],
  all: ['Nothing here', 'Approval requests appear here once a document is sent for approval.'],
}
/** Payroll and commission are decided after a look at their figures, and a transfer request in its own panel, where part of it can be approved. */
const reviewFirst = (r: TaskRow) => r.docType === 'payroll' || r.docType === 'commission' || r.docType === 'transfer_request' || isMaster(r.docType)

type Decision = 'approve' | 'reject' | 'send-back'
/** The decision goes to whoever owns the document: the approval rules, or the module's own approval step. */
async function decideTask(r: TaskRow, what: Decision, why: string): Promise<{ status: string; waitingFor?: string; next?: string }> {
  if (r.source === 'workflow') return decideApprovalOnServer(r.id, what, why)
  const yes = what === 'approve'
  switch (r.docType) {
    case 'material_request': await decideMrOnServer(r.docId, yes ? 'approve' : 'reject', why); break
    case 'expense_claim': await decideClaimOnServer(r.docId, yes, why); break
    case 'leave': await decideLeaveOnServer(r.docId, yes ? 'approve' : 'reject', why); break
    case 'payroll': await payrollStepOnServer(r.docId, 'approve'); break
    case 'commission': await com.sheetStep(r.docId, yes ? 'approve' : 'reject', why); break
    case 'muster': await musterStepOnServer(r.docId, 'approve'); break
    case 'estimate': await estimateStepOnServer(r.docId, 'approve'); break
    default: throw new Error(tf('{no} is decided on its own screen.', { no: r.docNo }))
  }
  return { status: yes ? 'approved' : 'rejected' }
}

/**
 * My Tasks (server): every approval in one list, the ones the company's rules ask for and the ones material requests,
 * transfer requests, claims, leave, payroll, commission, musters and estimates carry themselves. Decided from this one screen; what I
 * sent, what came back to me, what I decided; and who decides for me while I am away.
 */
export function ServerApprovals() {
  const { idx, serverAct, busy, openDrawer, toast, navigate } = useApp()
  const [at, setTab] = useState<Tab>(() => takeTodoNext() ? 'todo' : 'mine')
  // To do is a list of its own; the approvals behind it stay read for their counts
  const todo = at === 'todo', tab: TaskBox = at === 'todo' ? 'mine' : at
  const [todos, setTodos] = useState(0)
  const [got, setGot] = useState<{ tab: TaskBox; rows: TaskRow[] } | null>(null)
  const [counts, setCounts] = useState({ mine: 0, returned: 0 })
  const [ask, setAsk] = useState<{ row: TaskRow; what: 'reject' | 'send-back' } | null>(null)
  const [reason, setReason] = useState('')
  const [move, setMove] = useState<TaskRow | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [review, setReview] = useState<TaskRow | null>(null)
  // approving many at once: only rows whose rule allows it have a box; a row that is gone or filtered out is not counted
  const [picked, setPicked] = useState<string[]>([])
  const [many, setMany] = useState<{ rows: TaskRow[]; done: ManyResult | null } | null>(null)
  const [find, setFind] = useState('')
  const [doc, setDoc] = useState('')
  const [branch, setBranch] = useState('')
  const [late, setLate] = useState(false)
  const load = useCallback(() => { tasksOnServer(tab).then(r => { setGot({ tab, rows: r.rows }); setCounts(r.counts) }, e => { setGot({ tab, rows: [] }); toast('err', (e as Error).message) }) }, [tab, toast])
  // read again whenever the books reload (a decision here or on a document)
  useEffect(() => { load() }, [load, idx.data])
  useEffect(() => { if (!todo) todosOnServer('open').then(r => setTodos(r.open), () => undefined) }, [idx.data, todo])
  useEffect(() => { const h = () => { if (takeTodoNext()) setTab('todo') }; window.addEventListener(TODO_EVENT, h); return () => window.removeEventListener(TODO_EVENT, h) }, [])
  // an answer for the tab just left is not shown under the new one
  const rows = got?.tab === tab ? got.rows : null
  const docs = [...new Set((rows ?? []).map(r => r.doc))].sort(), branches = [...new Map((rows ?? []).filter(r => r.branchId).map(r => [r.branchId, r.branchName]))]
  // a choice the rows of this tab do not have stays off, so a filter never hides everything without showing why
  const docOn = docs.includes(doc) ? doc : '', branchOn = branches.some(([id]) => id === branch) ? branch : ''
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = (rows ?? []).filter(r => (!docOn || r.doc === docOn) && (!branchOn || r.branchId === branchOn) && (!late || r.overdue)
    && (!words.length || (hay => words.every(w => hay.includes(w)))([r.docNo, r.doc, tx(r.doc), r.party, r.branchName, tx(r.branchName), r.requestedBy, r.rule ?? '', r.note, r.waitingFor ?? '', tx(WORD[r.status] ?? r.status), when(r.requestedAt), ...(r.amount == null ? [] : [r.amount, fmtAED(Number(r.amount)), Number(r.amount).toFixed(2)]), ...r.reasons].join(' ').toLowerCase())))
  const pages = usePages(shown, 'My Tasks', [tab, words.join(' '), docOn, branchOn, late].join('|'))
  const together = tab === 'mine' ? shown.filter(r => r.bulk) : [], chosen = together.filter(r => picked.includes(r.id)).slice(0, 50)
  const pick = (r: TaskRow) => setPicked(picked.includes(r.id) ? picked.filter(x => x !== r.id) : [...picked, r.id])
  const approveMany = (rows: TaskRow[]) => void serverAct(() => approveManyOnServer(rows.map(r => r.id))).then(done => { if (done) { setMany({ rows, done }); setPicked([]) } })
  const filtered = !!(words.length || docOn || branchOn || late)
  const clear = () => { setFind(''); setDoc(''); setBranch(''); setLate(false) }
  const said = (row: TaskRow, what: Decision, status: string, left?: string, next?: string) => {
    const v = { no: row.docNo, who: row.requestedBy || tx('its maker') }
    if (row.source === 'module') return what === 'approve' ? tf('{no} approved.', v) : tf('{no} rejected.', v)
    return what === 'approve' ? (status === 'approved' ? next ? `${tf('{no} approved.', v)} ${tx(next)}` : tf('{no} approved. {who} has been told.', v) : left ? tf('{no} approved by you. It still waits for {left}.', { no: row.docNo, left }) : tf('{no} approved at your level. It now waits for the next level.', v))
      : what === 'reject' ? tf('{no} rejected. {who} has been told why.', v) : tf('{no} sent back to {who} for revision.', v)
  }
  const decide = (row: TaskRow, what: Decision, why = '') => void serverAct(() => decideTask(row, what, why.trim()), r => said(row, what, r.status, r.waitingFor, r.next))
    .then(r => { if (r) { setAsk(null); setReason(''); setReview(null) } })
  const askWhy = (row: TaskRow, what: 'reject' | 'send-back') => { setReason(''); setAsk({ row, what }) }
  // a document held before it is posted is still a draft: its draft opens
  const record = (r: TaskRow): DrawerSpec | undefined => { if (r.docType === 'item') return { kind: 'item', sku: r.docNo }
    const type = r.docType === 'customer' ? 'customers' as const : 'suppliers' as const, x = [...idx.data[type], ...((type === 'customers' ? idx.data.inactiveCustomers : idx.data.inactiveSuppliers) ?? [])].find(p => p.code === r.docNo); return x && { kind: 'party', type, id: x.id } }
  const show = (r: TaskRow) => { if (isMaster(r.docType)) { const at = tab === 'returned' ? record(r) : undefined; if (at) openDrawer(at); else setReview(r); return }
     const d = ownPanel(r); if (d) openDrawer(d); else if (r.docType === 'commission') { if (tab === 'returned') navigate({ module: 'sales', page: 'commission-approvals' } as Route); else setReview(r) } else if (r.docType === 'payroll') { if (tab === 'returned') navigate({ module: 'hr', page: 'payroll' } as Route); else setReview(r) } else if (r.source === 'workflow') openDrawer({ kind: 'posting-draft', id: r.docId }); else setReview(r) }
  return (
    <div data-testid="proc-approvals">
      <MyReviews />
      <div className="toolbar slim pa-bar">
        <div className="seg" role="tablist" aria-label={tx('My Tasks')}>{TABS.map(([id, label]) => { const n = id === 'mine' ? counts.mine : id === 'todo' ? todos : id === 'returned' ? counts.returned : 0
          return <button key={id} role="tab" aria-selected={at === id} className={at === id ? 'on' : ''} onClick={() => { if (id === at) { load(); return } setOpen(null); setTab(id) }} data-testid={`pa-tab-${id}`}>{tx(label)}{n > 0 && <span data-testid={`pa-count-${id}`}> ({n})</span>}</button> })}</div>
        <input type="search" className="pa-find" value={find} onChange={e => setFind(e.target.value)} placeholder={tx('Search number, name or reason')} aria-label={tx('Search number, name or reason')} data-testid="pa-find" />
        {!todo && <><select value={docOn} onChange={e => setDoc(e.target.value)} aria-label={tx('Document')} data-testid="pa-doc"><option value="">{tx('All documents')}</option>{docs.map(d => <option key={d} value={d}>{tx(d)}</option>)}</select>
        <select value={branchOn} onChange={e => setBranch(e.target.value)} aria-label={tx('Branch')} data-testid="pa-branch"><option value="">{tx('All branches')}</option>{branches.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></>}
        <label className="ps-check"><input type="checkbox" checked={late} onChange={e => setLate(e.target.checked)} data-testid="pa-late" /> {tx('Overdue only')}</label>
      </div>
      {todo && <TodoList words={words} late={late} onOpen={setTodos} />}
      {!todo && together.length > 1 && <div className="pa-many" data-testid="pa-many">
        <label className="ps-check"><input type="checkbox" checked={chosen.length === Math.min(together.length, 50)} onChange={e => setPicked(e.target.checked ? together.slice(0, 50).map(r => r.id) : [])} data-testid="pa-many-all" /> {tf('Choose all that can be approved together ({n})', { n: Math.min(together.length, 50) })}</label>
        {chosen.length > 0 && <Btn variant="primary" icon={<Check size={15} />} disabled={busy} onClick={() => setMany({ rows: chosen, done: null })} data-testid="pa-many-open">{tf('Approve {n} together…', { n: chosen.length })}</Btn>}</div>}
      {!todo && <div className="card table-card pa-stack">
        {!rows ? <p className="small muted" style={{ padding: 14 }}>{tx('Loading…')}</p>
          : !rows.length ? <EmptyState title={EMPTY[tab][0]}>{tx(EMPTY[tab][1])}</EmptyState>
          : !shown.length && filtered ? <EmptyState title="Nothing matches these filters" action={<Btn onClick={clear} data-testid="pa-clear">Clear filters</Btn>}>{tx('Change the search or the filters to see more.')}</EmptyState> : (
          <table className="dt dt-stack" data-testid="pa-table"><thead><tr><th>{tx('Document')}</th><th>{tx('For')}</th><th className="num">{tx('Value')}</th><th>{tx('Why it needs approval')}</th><th>{tx('Sent by')}</th><th>{tx('Status')}</th><th className="sticky-r" /></tr></thead>
            <tbody>{pages.rows.map(r => <Fragment key={`${r.source}-${r.id}`}>
              <tr data-testid={`pa-row-${r.docNo}`}>
                <td>{together.length > 1 && r.bulk && <input type="checkbox" className="pa-pick" checked={chosen.some(x => x.id === r.id)} onChange={() => pick(r)} aria-label={tf('Choose {no}', { no: r.docNo })} data-testid={`pa-pick-${r.docNo}`} />}<button className="link" onClick={() => show(r)} data-testid={`pa-open-${r.docNo}`}><b>{r.docNo}</b></button><div className="small muted">{tx(r.doc)} · {tx(r.branchName)}</div></td>
                <td data-stack-label={tx('For')}>{r.party || '–'}</td><td className="num" data-stack-label={tx('Value')}>{r.amount == null ? '–' : fmtAED(Number(r.amount))}</td>
                <td data-stack-label={tx('Why it needs approval')}><div>{r.reasons.join('; ')}{(r.rule || r.note) && <div className="small muted">{r.rule ? tf('Rule: {rule}', { rule: r.rule }) : ''}{r.levels > 1 ? ` · ${tf('level {level} of {levels}', { level: r.level, levels: r.levels })}` : ''}{r.note ? ` · ${tf('note: {note}', { note: r.note })}` : ''}</div>}</div></td>
                <td data-stack-label={tx('Sent by')}><div>{r.requestedBy || '–'}<div className="small muted">{when(r.requestedAt)}</div></div></td>
                <td data-stack-label={tx('Status')}><div><Badge tone={TONE[r.status] ?? 'blue'}>{tx(WORD[r.status] ?? r.status)}</Badge>{r.overdue && <> <Badge tone="red">{tx('Overdue')}</Badge></>}{r.status === 'pending' && r.waitingFor && <div className="small muted">{tf('for {who}', { who: whoName(r.waitingFor) })}{r.escalated ? ` · ${tx('escalated')}` : ''}</div>}{r.status === 'pending' && r.dueAt && <div className="small muted" data-testid={`pa-due-${r.docNo}`}>{tf('decide by {date}', { date: when(r.dueAt) })}</div>}{r.status === 'pending' && r.sides?.some(s => s.done) && <div className="small muted" data-testid={`pa-given-${r.docNo}`}>{tf('already approved: {who}', { who: r.sides.filter(s => s.done).map(s => s.who).join(', ') })}</div>}{r.actingFor && <div className="small muted">{tf('you decide for {who}', { who: r.actingFor })}</div>}
                  {r.status !== 'pending' && r.steps.length > 0 && <div className="small muted">{r.steps.at(-1)!.by}{r.steps.at(-1)!.reason ? `: ${r.steps.at(-1)!.reason}` : ''}</div>}</div></td>
                <td className="num sticky-r"><div className="pa-acts">
                  {r.actions.includes('approve') && reviewFirst(r) && <Btn size="sm" variant="primary" icon={<Eye size={14} />} disabled={busy} onClick={() => show(r)} data-testid={`pa-review-${r.docNo}`}>Review</Btn>}
                  {r.actions.includes('approve') && !reviewFirst(r) && <Btn size="sm" variant="primary" icon={<Check size={14} />} disabled={busy} onClick={() => decide(r, 'approve')} data-testid={`pa-approve-${r.docNo}`}>Approve</Btn>}
                  {r.actions.includes('send_back') && !reviewFirst(r) && <Btn size="sm" icon={<Undo2 size={14} />} disabled={busy} onClick={() => askWhy(r, 'send-back')} data-testid={`pa-back-${r.docNo}`}>Send back</Btn>}
                  {r.actions.includes('reject') && !reviewFirst(r) && <Btn size="sm" variant="danger" icon={<X size={14} />} disabled={busy} onClick={() => askWhy(r, 'reject')} data-testid={`pa-reject-${r.docNo}`}>Reject</Btn>}
                  {tab === 'returned' && <Btn size="sm" variant="primary" icon={<Pencil size={14} />} onClick={() => show(r)} data-testid={`pa-fix-${r.docNo}`}>Open and change</Btn>}
                  {r.actions.includes('withdraw') && <Btn size="sm" icon={<Undo2 size={14} />} disabled={busy} onClick={() => void serverAct(() => withdrawApprovalOnServer(r.id), tf('{no} is no longer waiting for approval. You can change it or send it again.', { no: r.docNo }))} data-testid={`pa-withdraw-${r.docNo}`}>Withdraw</Btn>}
                  {r.actions.includes('reassign') && <Btn size="sm" icon={<UserPlus size={14} />} disabled={busy} onClick={() => setMove(r)} data-testid={`pa-reassign-${r.docNo}`}>Reassign</Btn>}
                  {r.steps.length > 0 && <button className="link small" onClick={() => setOpen(open === r.id ? null : r.id)} data-testid={`pa-trail-${r.docNo}`}>{tx(open === r.id ? 'Hide trail' : 'Trail')}</button>}
                </div></td>
              </tr>
              {open === r.id && <tr><td colSpan={7}><ul className="history" data-testid="pa-steps">{r.steps.map((s, i) => <li key={i}><span className="h-when">{when(s.at)}</span><span><b>{r.source === 'workflow' ? `${tf('Level {n}', { n: s.level })}${s.side ? `, ${s.side}` : ''}: ` : ''}{tx(WORD[s.decision] ?? s.decision)}</b>{s.reason ? <span className="muted"> · {s.reason}</span> : null}</span><span className="h-who">{s.by}{s.actingFor ? <span className="muted"> ({tf('for {who}', { who: s.actingFor })})</span> : null}</span></li>)}</ul></td></tr>}
            </Fragment>)}</tbody></table>)}
        {pages.pager}
      </div>}
      {!todo && <Delegates />}
      {many && <Many rows={many.rows} done={many.done} busy={busy} onClose={() => setMany(null)} onApprove={() => approveMany(many.rows)} />}
      {review && <Review row={review} busy={busy} onClose={() => setReview(null)} onApprove={() => decide(review, 'approve')} onReject={() => askWhy(review, 'reject')} onBack={() => askWhy(review, 'send-back')} />}
      {move && <Reassign row={move} onClose={() => setMove(null)} />}
      {ask && <Modal title={tf(ask.what === 'reject' ? 'Reject {no}' : 'Send {no} back for revision', { no: ask.row.docNo })} onClose={() => setAsk(null)} actions={<>
        <Btn variant={ask.what === 'reject' ? 'danger' : 'primary'} disabled={busy || reason.trim().length < 3} onClick={() => decide(ask.row, ask.what, reason)} data-testid="pa-reason-save">{ask.what === 'reject' ? 'Reject' : 'Send back'}</Btn>
        <Btn onClick={() => setAsk(null)}>Cancel</Btn></>}>
        <Field label={ask.what === 'reject' ? 'Why is it rejected?' : 'What should be revised?'} required wide hint={ask.row.source === 'workflow' ? tf('{who} sees this on the document and in their notifications.', { who: ask.row.requestedBy }) : tx('Kept on the document for whoever sent it.')}>
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={ask.row.source === 'workflow' ? 500 : 300} data-testid="pa-reason" />
        </Field>
      </Modal>}
    </div>
  )
}

/** What is about to be approved together, and after that what happened to each document. */
function Many({ rows, done, busy, onClose, onApprove }: { rows: TaskRow[]; done: ManyResult | null; busy: boolean; onClose: () => void; onApprove: () => void }) {
  const of = (r: TaskRow) => done?.results.find(x => x.id === r.id)
  const total = rows.every(r => r.amount != null) ? rows.reduce((n, r) => n + Number(r.amount), 0) : null
  return <Modal title={done ? tf('{n} of {all} approved', { n: done.approved, all: rows.length }) : tf('Approve {n} documents together?', { n: rows.length })} onClose={onClose} actions={done ? <Btn variant="primary" onClick={onClose} data-testid="pa-many-close">Close</Btn>
    : <><Btn variant="primary" disabled={busy} onClick={onApprove} data-testid="pa-many-save">{tf('Approve {n}', { n: rows.length })}</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <div data-testid="pa-many-pop">
      {!done && <p className="small muted">{tx('Each document is checked again on its own. To reject or send one back, use its own buttons.')}</p>}
      <ul className="ps-list pa-many-list">{rows.map(r => { const x = of(r); return <li key={r.id} data-testid={`pa-many-${r.docNo}`}><div><b>{r.docNo}</b> <span className="small muted">{tx(r.doc)} · {tx(r.branchName)}</span><div className="small">{r.party}{r.reasons.length > 0 ? ` · ${r.reasons.join('; ')}` : ''}</div>
        {x && (x.ok ? <div className="small">{x.status === 'approved' ? x.next ? tx(x.next) : tx('Approved. The person who sent it has been told.') : x.waitingFor ? tf('Approved by you. It still waits for {left}.', { left: x.waitingFor }) : tx('Approved at your level. It now waits for the next level.')}</div> : <div className="small ps-problems">{tx(x.problem ?? '')}</div>)}</div>
        <span className="pa-many-v">{r.amount == null ? '–' : fmtAED(Number(r.amount))}{x && <Badge tone={x.ok ? 'green' : 'red'}>{tx(x.ok ? 'Approved' : 'Not approved')}</Badge>}</span></li> })}</ul>
      {!done && total != null && <p className="pa-many-total"><b>{tx('Total')}</b> <b>{fmtAED(total)}</b></p>}
    </div></Modal>
}

/** A document without a panel of its own (leave, payroll, material request, muster, estimate): its facts and lines, and the decision. */
function Review({ row, busy, onClose, onApprove, onReject, onBack }: { onBack: () => void; row: TaskRow; busy: boolean; onClose: () => void; onApprove: () => void; onReject: () => void }) {
  const [d, setD] = useState<TaskDetail | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { let live = true; taskDetailOnServer(row.docType as ModuleTask | MasterKind, row.docId).then(r => { if (live) setD(r) }, e => { if (live) setErr((e as Error).message) }); return () => { live = false } }, [row])
  const val = (f: TaskDetail['facts'][number]) => f.kind === 'date' ? fmtDate(f.value) : f.kind === 'money' ? fmtAED(Number(f.value)) : tx(f.value)
  const cell = (key: string, v: string | null) => v === null || v === '' ? '–' : ['gross', 'ded', 'net', 'amount', 'vat'].includes(key) ? fmtAED(Number(v)) : key === 'mark' ? tx(v) : v
  // the row is read again with the detail, so a document someone else has just decided offers no button here
  const can = (a: string) => !!d?.row.actions.includes(a)
  return <SidePanel title={`${tx(row.doc)} ${row.docNo}`} onClose={onClose} testid="pa-review">
    {err ? <p className="ps-problems">{err}</p> : !d ? <p className="small muted">{tx('Loading…')}</p> : <>
      <p><Badge tone={TONE[d.row.status] ?? 'blue'}>{tx(WORD[d.row.status] ?? d.row.status)}</Badge>{d.row.overdue && <> <Badge tone="red">{tx('Overdue')}</Badge></>} <span className="small muted">{tf('Sent by {who} on {date}', { who: d.row.requestedBy || '–', date: when(d.row.requestedAt) })}</span></p>
      {d.row.status !== 'pending' && <p className="small" data-testid="pa-review-outcome">{d.row.message}</p>}
      <KV items={d.facts.map(f => [f.label, val(f)] as [string, string])} />
      {d.lines.length > 0 && <div className="card table-card pa-stack" style={{ marginTop: 12 }}><table className="dt dt-stack" data-testid="pa-review-lines"><thead><tr>{d.cols.map(c => <th key={c.key} className={c.num ? 'num' : ''}>{tx(c.label)}</th>)}</tr></thead>
        <tbody>{d.lines.map((l, i) => <tr key={i}>{d.cols.map(c => <td key={c.key} data-stack-label={tx(c.label)} className={c.num ? 'num' : ''}>{cell(c.key, l[c.key] ?? null)}</td>)}</tr>)}</tbody></table></div>}
      {row.docType === 'payroll' && d.lines.length === 0 && <p className="small muted" style={{ marginTop: 12 }} data-testid="pa-review-totals">{tx('What each person earns is shown only to those who may open Payroll.')}</p>}
      {row.docType === 'payroll' && can('approve') && row.source === 'workflow' && <p className="small muted" style={{ marginTop: 12 }}>{tx('After your approval it goes to Finance, who approves and pays it as always.')}</p>}
      {row.docType === 'payroll' && can('approve') && row.source === 'module' && <p className="small muted" style={{ marginTop: 12 }}>{tx('Approving books the salaries in each branch. Paying them is a separate step on the Payroll screen.')}</p>}
      {isMaster(row.docType) && can('approve') && <p className="small muted" style={{ marginTop: 12 }} data-testid="pa-review-next">{tx(d.cols.length > 2 ? 'Until you approve, the values under Now stay in use.' : 'Documents can use it once you approve.')}</p>}
      {(can('approve') || can('reject')) && <div className="pa-review-acts">
        {can('approve') && <Btn variant="primary" icon={<Check size={15} />} disabled={busy} onClick={onApprove} data-testid="pa-review-approve">Approve</Btn>}
        {can('send_back') && <Btn icon={<Undo2 size={15} />} disabled={busy} onClick={onBack} data-testid="pa-review-back">Send back</Btn>}
        {can('reject') && <Btn variant="danger" icon={<X size={15} />} disabled={busy} onClick={onReject} data-testid="pa-review-reject">Reject</Btn>}
      </div>}
    </>}
  </SidePanel>
}

/** An administrator moves a waiting approval to one person, with a reason (the approver is away or has left). */
function Reassign({ row, onClose }: { row: TaskRow; onClose: () => void }) {
  const { serverAct, busy, toast } = useApp()
  const [users, setUsers] = useState<{ id: string; name: string }[]>([])
  const [to, setTo] = useState('')
  const [why, setWhy] = useState('')
  // asked at the same time: which of them moves (only those still waiting)
  const sides = row.sides?.filter(s => !s.done) ?? []
  const [side, setSide] = useState(sides.length === 1 ? String(sides[0]!.level) : '')
  const from = sides.find(s => String(s.level) === side)
  useEffect(() => { delegatesOnServer().then(d => setUsers(d.users), e => toast('err', (e as Error).message)) }, [toast])
  return (
    <Modal title={tf('Reassign {no}', { no: row.docNo })} onClose={onClose} actions={<>
      <Btn variant="primary" disabled={busy || !to || (sides.length > 0 && !from) || why.trim().length < 3} onClick={() => void serverAct(() => reassignApprovalOnServer(row.id, to, why.trim(), from?.level), r => tf('{no} now waits for {who}. They have been told.', { no: row.docNo, who: r.waitingFor ?? '' })).then(r => { if (r) onClose() })} data-testid="pa-reassign-save">Reassign</Btn>
      <Btn onClick={onClose}>Cancel</Btn></>}>
      <p className="small muted">{tf(sides.length ? 'It waits for {who} now. The person you choose decides that approval alone; the next levels stay as they are set up.' : 'It waits for {who} now. The person you choose decides this level alone; the next levels stay as they are set up.', { who: row.waitingFor ? whoName(row.waitingFor) : tx('an approver') })}</p>
      {sides.length > 1 && <Field label="Which approval is moved" required wide hint="The other stays with the people who have it now"><select value={side} onChange={e => setSide(e.target.value)} data-testid="pa-reassign-side"><option value="">{tx('Choose an approval')}</option>{sides.map(s => <option key={s.level} value={s.level}>{s.who}</option>)}</select></Field>}
      <Field label="Who should decide it" required wide><select value={to} onChange={e => setTo(e.target.value)} data-testid="pa-reassign-to"><option value="">{tx('Choose a person')}</option>{users.filter(u => u.name !== row.requestedBy).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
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
    <Section title={<><UserCheck size={15} aria-hidden /> {tx('Out of office: who decides for me')}</>} actions={<Btn size="sm" icon={<Plus size={14} />} onClick={() => setAdd(true)} data-testid="pa-delegate-new">Add delegate</Btn>}>
      {!live.length ? <p className="small muted" data-testid="pa-delegates-empty">{tx('No delegate is set. When you are away, add one so approvals do not wait for you.')}</p> : (
        <table className="dt" data-testid="pa-delegates"><thead><tr><th>{tx('Approver')}</th><th>{tx('Decides for them')}</th><th>{tx('From')}</th><th>{tx('To')}</th><th>{tx('Note')}</th><th /></tr></thead>
          <tbody>{live.map((r: Delegate) => <tr key={r.id}><td>{r.userName}</td><td><b>{r.delegateName}</b></td><td>{fmtDate(r.from)}</td><td>{fmtDate(r.to)}</td><td>{r.note}{r.inForce ? <> <Badge tone="green">In force today</Badge></> : null}</td>
            <td className="num">{(d.canSetForOthers || r.userId === d.me) && <Btn size="sm" disabled={busy} onClick={() => void serverAct(() => endDelegateOnServer(r.id), 'Delegate ended.').then(x => { if (x) load() })} data-testid={`pa-delegate-end-${r.delegateName}`}>End</Btn>}</td></tr>)}</tbody></table>)}
      {add && <Modal help="reports:approvals#Let someone decide while you are away" title="Add a delegate" onClose={() => setAdd(false)} actions={<>
        <Btn variant="primary" disabled={busy || !f.delegateId || !f.from || !f.to || f.to < f.from} onClick={save} data-testid="pa-delegate-save">Save delegate</Btn>
        <Btn onClick={() => setAdd(false)}>Cancel</Btn></>}>
        <div className="form-grid">
          {d.canSetForOthers && <Field label="Approver who is away"><select value={who} onChange={e => setF({ ...f, userId: e.target.value })} data-testid="pa-delegate-user">{d.users.map(u => <option key={u.id} value={u.id}>{u.name}{u.id === d.me ? ` (${tx('me')})` : ''}</option>)}</select></Field>}
          <Field label="Who decides for them" required><select value={f.delegateId} onChange={e => setF({ ...f, delegateId: e.target.value })} data-testid="pa-delegate-to"><option value="">{tx('Choose a person')}</option>{d.users.filter(u => u.id !== who).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
          <Field label="First day" required><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} data-testid="pa-delegate-from" /></Field>
          <Field label="Last day" required><input type="date" value={f.to} min={f.from} onChange={e => setF({ ...f, to: e.target.value })} data-testid="pa-delegate-until" /></Field>
          <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={tAttr('e.g. Annual leave')} maxLength={200} data-testid="pa-delegate-note" /></Field>
        </div>
      </Modal>}
    </Section>
  )
}
