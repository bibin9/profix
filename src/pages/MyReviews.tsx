/* My Tasks: the signed-in person's own appraisal. They score their goals here, without needing access to HR, and read the
   finished review here (acceptance test 25 Dec, QAF-103). Shows only when there is a review to do, or one finished in an open cycle. */
import { useEffect, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { SERVER, mySelfReviewOnServer, myReviewsOnServer, type SMyReview } from '../lib/server'
import { Badge, Btn, Field, Modal } from '../components/ui'
import { t as tx, tf } from '../lib/i18n'

const MARKS: [number, string][] = [[5, 'Outstanding work'], [4, 'Exceeds expectations'], [3, 'Meets expectations'], [2, 'Needs improvement'], [1, 'Unsatisfactory']]
export function MyReviews() {
  const { idx, busy, serverAct } = useApp()
  const [rows, setRows] = useState<SMyReview[]>([])
  const [at, setAt] = useState<SMyReview | null>(null), [scores, setScores] = useState<(number | null)[]>([]), [note, setNote] = useState('')
  const load = () => { if (SERVER) myReviewsOnServer().then(setRows, () => setRows([])) }
  useEffect(load, [idx.data])
  const shown = rows.filter(r => r.open)
  if (!shown.length) return null
  const show = (r: SMyReview) => { setAt(r); setScores(r.goals.map(() => null)); setNote('') }
  const todo = at?.status === 'Goals set', ready = scores.every(s => s !== null)
  return <>
    {shown.map(r => <div key={r.id} className="banner info" data-testid="my-review"><ClipboardCheck size={16} aria-hidden />
      <span><b>{tf(r.status === 'Goals set' ? 'Your self review is waiting: {name}' : r.status === 'Completed' ? 'Your review is complete: {name}' : 'You sent your self review: {name}', { name: r.cycle })}</b>
        <span className="small"> {tf(r.status === 'Completed' ? 'Reviewed by {who}.' : '{who} reviews it after you.', { who: r.reviewer })}</span></span>
      <Btn size="sm" variant={r.status === 'Goals set' ? 'primary' : undefined} onClick={() => show(r)} data-testid="my-review-open">{r.status === 'Goals set' ? 'Score my goals' : 'View'}</Btn></div>)}
    {at && <Modal title={tf('My review: {name}', { name: at.cycle })} onClose={() => setAt(null)} actions={todo ? <><Btn variant="primary" disabled={busy || !ready} data-testid="my-review-send"
      onClick={() => void serverAct(() => mySelfReviewOnServer(at.id, scores as number[], note.trim()), tf('Self review sent to {who}.', { who: at.reviewer })).then(r => { if (r) { setAt(null); load() } })}>Submit self review</Btn><Btn onClick={() => setAt(null)}>Cancel</Btn></> : <Btn onClick={() => setAt(null)}>Close</Btn>}>
      <div data-testid="my-review-form">
        {todo && <p className="small muted">{tx('Give every goal a score. After you submit, it goes to your reviewer and you cannot change it.')}</p>}
        <div className="table-wrap pa-stack"><table className="dt dt-stack"><thead><tr><th>{tx('Goal')}</th><th className="num">{tx('Weight %')}</th><th>{tx('My score')}</th>{at.status === 'Completed' && <th>{tx('Reviewer')}</th>}</tr></thead>
          <tbody>{at.goals.map((g, i) => <tr key={i}><td dir="auto" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{g.title}</td><td className="num" data-stack-label={tx('Weight %')}>{g.weight}</td>
            <td data-stack-label={tx('My score')}>{todo ? <select value={scores[i] ?? ''} onChange={e => setScores(scores.map((s, k) => k === i ? Number(e.target.value) || null : s))} aria-label={`${tx('My score')} ${i + 1}`} data-testid={`my-review-score-${i}`}><option value="">{tx('Choose…')}</option>{MARKS.map(([n, w]) => <option key={n} value={n}>{n} · {tx(w)}</option>)}</select> : g.self ?? '—'}</td>
            {at.status === 'Completed' && <td data-stack-label={tx('Reviewer')}>{g.manager ?? '—'}</td>}</tr>)}</tbody></table></div>
        {todo ? <Field label="My comments" wide hint={tx('Optional')}><textarea rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} data-testid="my-review-note" /></Field>
          : <>{at.selfNote && <p className="small" dir="auto"><b>{tx('My comments')}:</b> {at.selfNote}</p>}
            {at.status === 'Completed' ? <><p data-testid="my-review-result"><b>{tf('{score} of 5', { score: Number(at.score).toFixed(2) })}</b> <Badge tone="green">{tx(at.rating === 'Outstanding' ? 'Outstanding work' : at.rating ?? '')}</Badge></p>{at.managerNote && <p className="small" dir="auto"><b>{at.reviewer}:</b> {at.managerNote}</p>}</>
              : <p className="small muted">{tf('{who} has not finished the review yet.', { who: at.reviewer })}</p>}</>}
      </div>
    </Modal>}
  </>
}
