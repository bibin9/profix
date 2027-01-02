import { useCallback, useEffect, useState } from 'react'
import { Check, FileText } from 'lucide-react'
import { useApp } from '../lib/store'
import { Badge, Btn, EmptyState, Field, Modal } from '../components/ui'
import { fmtDate } from '../lib/util'
import { companyWhen } from '../lib/when'
import { t as tx, tf } from '../lib/i18n'
import { usePages } from '../components/PagedRows'
import { opensWaiting } from '../lib/openDoc'
import { finishTodoOnServer, todosOnServer, type TodoRow } from '../lib/process'

/** My Tasks, To do (Workflow Studio, Phase 3 step 4): what PROfixs asked this person to do. The document or its prepared draft opens from
 *  the row; a task closes by itself when the document moves on, or when someone it is for says it is done. */
export function TodoList({ words, late, onOpen }: { words: string[]; late: boolean; /** how many are open, for the tab */ onOpen: (n: number) => void }) {
  const { idx, serverAct, busy, openDrawer, toast } = useApp()
  const [closed, setClosed] = useState(false)
  const [got, setGot] = useState<{ closed: boolean; rows: TodoRow[] } | null>(null)
  const [ask, setAsk] = useState<TodoRow | null>(null)
  const [note, setNote] = useState('')
  const load = useCallback(() => { todosOnServer(closed ? 'closed' : 'open').then(r => { setGot({ closed, rows: r.rows }); onOpen(r.open) }, e => { setGot({ closed, rows: [] }); toast('err', (e as Error).message) }) }, [closed, onOpen, toast])
  useEffect(() => { load() }, [load, idx.data])
  const rows = got?.closed === closed ? got.rows : null
  const shown = (rows ?? []).filter(r => (!late || r.overdue) && (h => words.every(w => h.includes(w)))([r.title, r.why, tx(r.why), r.docNo, r.party, r.branchName, r.who, r.note ?? '', r.dueOn ? fmtDate(r.dueOn) : ''].join(' ').toLowerCase()))
  const pages = usePages(shown, 'To do', [closed, words.join(' '), late].join('|'))
  const docOf = (r: TodoRow) => r.opens ? opensWaiting(idx.data, { type: r.docKind, id: r.docId }) : null
  return <>
    <div className="seg pa-todo-seg" role="group" aria-label={tx('To do')}>
      <button aria-pressed={!closed} className={closed ? '' : 'on'} onClick={() => setClosed(false)} data-testid="todo-open">{tx('Open')}</button><button aria-pressed={closed} className={closed ? 'on' : ''} onClick={() => setClosed(true)} data-testid="todo-closed">{tx('Done lately')}</button></div>
    <div className="card table-card pa-stack" data-testid="todo-list">
      {!rows ? <p className="small muted" style={{ padding: 14 }}>{tx('Loading…')}</p>
        : !rows.length ? <EmptyState title={closed ? 'Nothing here' : 'Nothing to do'}>{tx(closed ? 'Tasks that were done, or closed by themselves, appear here.' : 'What PROfixs asks you to do appears here, and in the bell at the top.')}</EmptyState>
        : !shown.length ? <EmptyState title="Nothing matches these filters">{tx('Change the search or the filters to see more.')}</EmptyState>
        : <table className="dt dt-stack" data-testid="todo-table"><thead><tr><th>{tx('Task')}</th><th>{tx('Document')}</th><th>{tx('Branch')}</th><th>{tx('For')}</th><th>{tx(closed ? 'Status' : 'Due')}</th><th className="sticky-r" /></tr></thead>
          <tbody>{pages.rows.map(r => { const doc = docOf(r); return <tr key={r.id} data-testid={`todo-row-${r.docNo}`}>
            <td><div><b dir="auto">{r.title}</b><div className="small muted">{tx(r.why)}</div>{r.draftNote && !closed && <div className="small muted" data-testid={`todo-note-${r.docNo}`}>{r.draftNote}</div>}{closed && r.note && <div className="small" dir="auto">{r.note}</div>}</div></td>
            <td data-stack-label={tx('Document')}><div>{doc ? <button className="link" onClick={() => openDrawer(doc)} data-testid={`todo-doc-${r.docNo}`}>{r.docNo}</button> : <b>{r.docNo}</b>}<div className="small muted" dir="auto">{r.party}</div></div></td>
            <td data-stack-label={tx('Branch')}>{r.branchName}</td><td data-stack-label={tx('For')}>{r.who}</td>
            <td data-stack-label={tx(closed ? 'Status' : 'Due')}><div>{closed ? <><Badge tone={r.status === 'done' ? 'green' : 'neutral'}>{tx(r.status === 'done' ? 'Done' : 'Closed by itself')}</Badge><div className="small muted">{[r.closedBy, r.closedAt ? companyWhen(r.closedAt, { year: false }) : ''].filter(Boolean).join(' · ')}</div></>
              : <>{r.dueOn ? fmtDate(r.dueOn) : '–'}{r.overdue && <> <Badge tone="red">{tx('Overdue')}</Badge></>}</>}</div></td>
            <td className="num sticky-r"><div className="pa-acts">{!closed && <>
              {r.draftId ? <Btn size="sm" variant="primary" icon={<FileText size={14} />} onClick={() => openDrawer({ kind: 'posting-draft', id: r.draftId! })} data-testid={`todo-draft-${r.docNo}`}>{tx('Open draft')}</Btn>
                : doc && <Btn size="sm" variant="primary" icon={<FileText size={14} />} onClick={() => openDrawer(doc)} data-testid={`todo-go-${r.docNo}`}>{tx('Open')}</Btn>}
              <Btn size="sm" icon={<Check size={14} />} disabled={busy} onClick={() => { setNote(''); setAsk(r) }} data-testid={`todo-done-${r.docNo}`}>{tx('Mark done')}</Btn></>}</div></td>
          </tr> })}</tbody></table>}
      {pages.pager}
    </div>
    {ask && <Modal title={ask.title} onClose={() => setAsk(null)} actions={<><Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => finishTodoOnServer(ask.id, note.trim()), tf('Done: {name}.', { name: ask.title })).then(r => { if (r) { setAsk(null); load() } })} data-testid="todo-save">{tx('Mark done')}</Btn><Btn onClick={() => setAsk(null)}>Cancel</Btn></>}>
      <p className="small muted">{tf('{no} stays as it is. The task leaves the list of everyone it was for.', { no: ask.docNo })}</p>
      <Field label="Note" wide hint={tx('Optional: what was done or agreed')}><textarea rows={3} maxLength={500} value={note} onChange={e => setNote(e.target.value)} data-testid="todo-note" /></Field>
    </Modal>}
  </>
}
