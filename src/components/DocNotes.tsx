import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, MessageSquare } from 'lucide-react'
import { useApp } from '../lib/store'
import { api, ApiError } from '../lib/server'
import { useOnRefresh } from '../lib/useOnRefresh'
import { companyWhen } from '../lib/when'
import { t, tf, tAttr } from '../lib/i18n'
import { atWord, noteLabel, noteParts, notesWaiting, takeNotesFocus, toldIn, type NoteKind, type NotePerson } from '../lib/docNotes'
import { Btn, Modal } from './ui'

interface DocNote { id: string; body: string | null; at: string; by: string; removedAt: string | null; removedBy: string | null; told: string[]; canRemove: boolean }
/** What each user typed and has not added yet, by document: closing the panel or the section does not lose it. */
const typed = new Map<string, string>()
const url = (kind: NoteKind, id: string) => `/doc-notes/${kind}/${encodeURIComponent(id)}`

/**
 * Notes under a saved document or master (client request, 28 Dec 2026): what colleagues wrote about it, newest first, with who
 * and when, and a box for a new one. Closed until it is opened, as the ledger entries and history are; the title says how many
 * there are. Whoever may open the document reads and adds, posted or not. Notes are never printed or sent.
 */
export function DocNotes({ kind, id, popup, onCount }: { kind: NoteKind; id: string; /** in a popup of its own: no title to open */ popup?: boolean; onCount?: (n: number) => void }) {
  const { server, user, toast } = useApp()
  const key = `${user.id}|${kind}|${id}`
  const [notes, setNotes] = useState<DocNote[] | null>(null)
  const [people, setPeople] = useState<NotePerson[]>([])
  const [failed, setFailed] = useState<'' | 'closed' | 'error'>('')
  const [text, setText] = useState(typed.get(key) ?? '')
  const [caret, setCaret] = useState(0)
  const [on, setOn] = useState(0)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState('')
  const [open, setOpen] = useState(() => takeNotesFocus(kind, id))
  const arrived = useRef(open)
  const box = useRef<HTMLTextAreaElement>(null), all = useRef<HTMLDetailsElement>(null)
  const show = useCallback((rows: DocNote[]) => { setNotes(rows); onCount?.(rows.filter(n => !n.removedAt).length) }, [onCount])
  const load = useCallback(() => api<{ notes: DocNote[]; people: NotePerson[] }>('GET', url(kind, id)).then(r => { show(r.notes); setPeople(r.people); setFailed('') },
    // a role that sees the document only inside another one has no notes on it
    e => setFailed(e instanceof ApiError && (e.status === 403 || e.status === 404) ? 'closed' : 'error')), [kind, id, show])
  useEffect(() => { if (server) void load() }, [server, load])
  useOnRefresh(() => { if (server) void load() })
  // opened from the bell: the notes come into view, and stay there while the sections above them are still being read
  const read = !!notes
  useEffect(() => {
    const el = all.current
    if (!arrived.current || !read || !el?.parentElement) return
    arrived.current = false
    const see = () => el.scrollIntoView({ block: 'center' }), watch = new ResizeObserver(see)
    const stop = () => { watch.disconnect(); clearTimeout(late); for (const e of ['wheel', 'pointerdown', 'keydown'] as const) window.removeEventListener(e, stop) }
    const late = setTimeout(stop, 4000)
    for (const e of ['wheel', 'pointerdown', 'keydown'] as const) window.addEventListener(e, stop, { passive: true })
    see(); for (const x of el.parentElement.children) watch.observe(x)
    // the foot of the panel grows once it knows what can be deleted, which leaves less room above it
    for (let x: HTMLElement | null = el.parentElement; x && x !== document.body; x = x.parentElement) watch.observe(x)
    return stop
  }, [read])
  if (!server || failed === 'closed') return null

  const change = (v: string) => { setText(v); if (v) typed.set(key, v); else typed.delete(key) }
  const word = atWord(text, caret)
  const found = word === null ? [] : people.filter(p => p.name.toLowerCase().split(/\s+/).some((_, i, a) => a.slice(i).join(' ').startsWith(word.toLowerCase()))).slice(0, 6)
  const pick = (p: NotePerson) => {
    const from = caret - (word ?? '').length, next = `${text.slice(0, from)}${p.name} ${text.slice(caret)}`, at = from + p.name.length + 1
    change(next); setCaret(at); setOn(0)
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(at, at) })
  }
  const keys = (e: KeyboardEvent) => {
    if (!found.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOn(i => (i + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length) }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(found[Math.min(on, found.length - 1)]!) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setCaret(-1) }
  }
  const send = async (work: () => Promise<{ notes: DocNote[]; notTold?: string[] }>) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await work()
      show(r.notes); setAsking('')
      if (r.notTold?.length) toast('info', tf('{names} cannot open this document, so they were not told.', { names: r.notTold.join(', ') }))
    } catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  const add = () => void send(async () => { const r = await api<{ notes: DocNote[]; notTold: string[] }>('POST', url(kind, id), { body: text, tell: toldIn(text, people) }); change(''); return r })
  const n = notes?.filter(x => !x.removedAt).length ?? 0

  const body = <div className="doc-notes-body">
    <div className="note-add">
      <textarea ref={box} rows={2} maxLength={2000} value={text} placeholder={tAttr('Write a note for your team. Type @ to tell a colleague.')} aria-label={tAttr('New note')} data-testid="doc-note-text"
        onChange={e => { change(e.target.value); setCaret(e.target.selectionStart); setOn(0) }} onSelect={e => setCaret(e.currentTarget.selectionStart)} onKeyDown={keys} />
      {found.length > 0 && <div className="note-people" role="listbox" aria-label={tAttr('Colleagues')} data-testid="doc-note-people">{found.map((p, i) =>
        <button key={p.id} type="button" role="option" aria-selected={i === on} className={i === on ? 'on' : ''} onMouseDown={e => e.preventDefault()} onClick={() => pick(p)}>{p.name}</button>)}</div>}
      {text.trim() && <Btn size="sm" variant="primary" disabled={busy} onClick={add} data-testid="doc-note-add">Add note</Btn>}
    </div>
    {failed === 'error' && !notes ? <p className="small" role="alert">{t('The notes could not be read.')} <button type="button" className="link" onClick={() => void load()}>{t('Try again')}</button></p>
      : !notes ? <p className="muted small">{t('Loading…')}</p>
      : !notes.length ? <p className="muted small" data-testid="doc-notes-none">{t('No notes yet.')}</p>
      : <ul className="doc-note-list" aria-live="polite" data-testid="doc-notes-list">{notes.map(x => <li key={x.id} data-testid="doc-note">
        <div className="doc-note-head"><b data-testid="doc-note-by">{x.by}</b><span className="muted small" data-testid="doc-note-at">{companyWhen(x.at)}</span>
          {x.canRemove && asking !== x.id && <button type="button" className="link small" disabled={busy} onClick={() => setAsking(x.id)} data-testid="doc-note-remove">{t('Remove')}</button>}</div>
        {x.removedAt ? <p className="muted small">{tf('Removed by {name}, {when}', { name: x.removedBy ?? '', when: companyWhen(x.removedAt) })}</p>
          : <p className="doc-note-text" dir="auto">{noteParts(x.body ?? '', x.told).map((s, i) => s.at ? <b key={i} className="note-at">{s.text}</b> : <span key={i}>{s.text}</span>)}</p>}
        {asking === x.id && <div className="inline-form doc-note-ask"><span className="small">{t('Remove this note?')}</span><Btn size="sm" onClick={() => setAsking('')}>Keep it</Btn>
          <Btn size="sm" variant="danger" disabled={busy} onClick={() => void send(() => api('POST', `${url(kind, id)}/${x.id}/remove`, {}))} data-testid="doc-note-remove-yes">Remove</Btn></div>}
      </li>)}</ul>}
  </div>
  if (popup) return body
  return <details ref={all} className="record-details doc-notes" open={open} onToggle={e => setOpen(e.currentTarget.open)} data-testid="doc-notes">
    <summary data-testid="doc-notes-toggle"><ChevronRight size={15} aria-hidden className="rd-chev" /> <span data-testid="doc-notes-title">{noteLabel(n)}</span>
      <span className="muted small">{t('For your team only, never printed')}</span></summary>
    {open && <div className="record-details-body">{body}</div>}
  </details>
}

/** For a document that is a row of a list, with no panel of its own (a letter of credit, a set-off): its notes in a popup. */
export function NotesButton({ kind, id, no, count = 0 }: { kind: NoteKind; id: string; no: string; count?: number }) {
  const { server } = useApp()
  const [open, setOpen] = useState(() => takeNotesFocus(kind, id))
  const [n, setN] = useState<number | null>(null)
  useEffect(() => { const h = () => { if (takeNotesFocus(kind, id)) setOpen(true) }; window.addEventListener('profix-notes', h); return () => window.removeEventListener('profix-notes', h) }, [kind, id])
  if (!server) return null
  return <><Btn size="sm" icon={<MessageSquare size={13} />} onClick={() => setOpen(true)} data-testid={`notes-${no}`}>{noteLabel(n ?? count)}</Btn>
    {open && <Modal title={tf('Notes on {no}', { no })} testid="notes-popup" onClose={() => setOpen(false)} actions={<Btn onClick={() => setOpen(false)}>Close</Btn>}>
      <DocNotes kind={kind} id={id} popup onCount={setN} /></Modal>}</>
}

/** For a screen that shows its documents in popups (commission): the document whose note was opened from the bell opens, also when the screen was open already. */
export function useNotesWaiting(kind: NoteKind, show: (id: string) => void) {
  const open = useRef(show); open.current = show
  useEffect(() => {
    const h = () => { const id = notesWaiting(kind); if (id) open.current(id) }
    h(); window.addEventListener('profix-notes', h); return () => window.removeEventListener('profix-notes', h)
  }, [kind])
}

/** How many notes each document of a list has, for its Notes buttons. */
export function useNoteCounts(kind: NoteKind, ids: string[]): Record<string, number> {
  const { server } = useApp()
  const [counts, setCounts] = useState<Record<string, number>>({})
  const list = ids.join(',')
  useEffect(() => {
    if (!server || !list) return
    let live = true
    api<{ counts: Record<string, number> }>('GET', `/doc-notes/${kind}?ids=${encodeURIComponent(list)}`).then(r => { if (live) setCounts(r.counts) }, () => undefined)
    return () => { live = false }
  }, [server, kind, list])
  return counts
}
