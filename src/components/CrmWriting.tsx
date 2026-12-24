/* CRM stage 4: Claude sums up a customer, a deal or a lead before a meeting, and writes the first draft of a message. Both are off
   until an administrator switches them on; a draft only fills in the form, and a person sends it. */
import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { useApp } from '../lib/store'
import { aiStatusOnServer } from '../lib/assistServer'
import type { MsgAbout, MsgChannel } from '../lib/crmMessages'
import { getLang, t as tr, tCount, tf } from '../lib/i18n'
import { briefOnServer, draftOnServer, type Brief } from '../lib/suggestions'
import { Btn, Field, Modal } from './ui'

/** Has the company switched it on, and may this person use it? */
export function useCrmHelp(): boolean {
  const { server, can } = useApp(), may = server && can('crm', 'create'), [on, setOn] = useState(false)
  useEffect(() => { let live = true; if (may) aiStatusOnServer().then(s => { if (live) setOn(s.crmHelp) }, () => undefined); return () => { live = false } }, [may])
  return may && on
}
const USED: [string, string, string][] = [['invoices', 'invoice', 'invoices'], ['openQuotations', 'open quotation', 'open quotations'], ['openOrders', 'open order', 'open orders'], ['deals', 'deal', 'deals'], ['activities', 'activity', 'activities'], ['messages', 'message', 'messages'], ['complaints', 'complaint', 'complaints']]
const usedWords = (u: Record<string, number>) => USED.filter(([k]) => u[k]).map(([k, one, many]) => tCount(u[k]!, one, many)).join(', ')

export function CustomerSummary({ about }: { about: MsgAbout }) {
  const on = useCrmHelp(), [open, setOpen] = useState(false)
  if (!on) return null
  return <div className="inline-form brief-row"><Btn size="sm" icon={<Sparkles size={14} />} onClick={() => setOpen(true)} data-testid="brief-open">Summary before a meeting</Btn>{open && <BriefPop about={about} onClose={() => setOpen(false)} />}</div>
}
function BriefPop({ about, onClose }: { about: MsgAbout; onClose: () => void }) {
  const [b, setB] = useState<Brief | null>(null), [err, setErr] = useState(''), [go, setGo] = useState(0), { kind, id } = about
  // asked once for each opening: every answer costs the company tokens
  useEffect(() => { let live = true; const at = setTimeout(() => { briefOnServer({ kind, id }).then(r => { if (live) setB(r) }, e => { if (live) setErr((e as Error).message) }) }, 0); return () => { live = false; clearTimeout(at) } }, [kind, id, go])
  return <Modal title="Summary before a meeting" onClose={onClose} testid="brief" actions={<>{err && <Btn onClick={() => { setErr(''); setGo(g => g + 1) }} data-testid="brief-again">Try again</Btn>}<Btn variant="primary" onClick={onClose}>Close</Btn></>}>
    {err ? <p className="neg" role="alert" data-testid="brief-error">{err}</p> : !b ? <p className="muted" role="status">{tr('Reading the records…')}</p> : <div dir="auto" data-testid="brief-text">
      {b.headline && <p><b>{b.headline}</b></p>}
      {b.points.length > 0 && <ul>{b.points.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {b.ask.length > 0 && <><b>{tr('To ask or do')}</b><ul>{b.ask.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
      {!b.headline && !b.points.length && <p className="muted">{tr('There is too little on record to sum up.')}</p>}
      <p className="muted small" data-testid="brief-used">{tr('Written by Claude from what you may open.')}{usedWords(b.used) && ` ${tf('It read: {list}.', { list: usedWords(b.used) })}`}{b.dropped > 0 && ` ${tCount(b.dropped, 'point was left out: its figures are not in the records.', 'points were left out: their figures are not in the records.')}`}</p>
    </div>}
  </Modal>
}

const PURPOSES = ['Follow up on our quotation', 'Offer the items they buy again', 'Answer their last message', 'Remind them of overdue invoices', 'Ask for a meeting', 'Something else'] as const
/** In the message form: says what the message is for, and puts the draft in the form. */
export function DraftHelp({ about, channel, to, filled, onDraft }: { about: MsgAbout; channel: MsgChannel; to: string; /** something is written already */ filled: boolean; onDraft: (subject: string, body: string) => void }) {
  const on = useCrmHelp(), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [check, setCheck] = useState<string[] | null>(null)
  const [f, setF] = useState({ purpose: PURPOSES[0] as string, words: '', lang: (getLang() === 'ar' ? 'ar' : 'en') as 'en' | 'ar' }), other = f.purpose === 'Something else'
  if (!on) return null
  const write = async () => {
    setBusy(true); setErr('')
    try { const r = await draftOnServer(about, { words: [other ? '' : f.purpose, f.words.trim()].filter(Boolean).join('. '), to, channel, lang: f.lang }); onDraft(r.subject, r.body); setCheck(r.check); setOpen(false) }
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return <div className="field field-wide" data-testid="draft-help">
    {!open ? <div><Btn size="sm" icon={<Sparkles size={14} />} onClick={() => setOpen(true)} data-testid="draft-open">Write a draft for me</Btn></div>
      : <div className="card pad"><div className="form-grid">
        <Field label="What is it about?"><select value={f.purpose} onChange={e => setF({ ...f, purpose: e.target.value })} data-testid="draft-purpose">{PURPOSES.map(p => <option key={p} value={p}>{tr(p)}</option>)}</select></Field>
        <Field label="Language"><select value={f.lang} onChange={e => setF({ ...f, lang: e.target.value as 'en' | 'ar' })} data-testid="draft-lang"><option value="en">English</option><option value="ar">العربية</option></select></Field>
        <Field label="In your words" wide hint={other ? undefined : tr('Optional')}><input value={f.words} maxLength={500} dir="auto" onChange={e => setF({ ...f, words: e.target.value })} data-testid="draft-words" /></Field></div>
        {err && <p className="small neg" role="alert" data-testid="draft-error">{err}</p>}
        <div className="inline-form"><Btn size="sm" variant="primary" disabled={busy || (other && !f.words.trim())} onClick={() => void write()} data-testid="draft-write">{busy ? 'Writing…' : filled ? 'Write it, instead of mine' : 'Write it'}</Btn><Btn size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</Btn></div></div>}
    {check && !open && <p className="small muted" role="status" data-testid="draft-note">{tr('Written by Claude. Read it and change what you need before you send it.')}{check.length > 0 && <b className="neg"> {tf('Check these, they are not in the records: {list}.', { list: check.join(', ') })}</b>}</p>}
  </div>
}
