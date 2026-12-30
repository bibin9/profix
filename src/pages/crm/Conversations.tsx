/* CRM › Conversations (CRM stage 3b): the latest message with each customer, lead or unknown number, those waiting for an answer
   first, and the whole conversation beside it. */
import { richFormat, toPlain } from '../../lib/richText'
import { useEffect, useState } from 'react'
import { Check, ExternalLink, NotebookPen, Send } from 'lucide-react'
import { useApp } from '../../lib/store'
import { askedConversation, conversationsOnServer, handledOnServer, linkNumberOnServer, messagesChanged, numberThreadOnServer, threadOnServer, useAskedConversation, useServerRead, type ConvRow } from '../../lib/crmMessages'
import { t as tr, tf } from '../../lib/i18n'
import { cx, fmtDate, today } from '../../lib/util'
import { leads } from '../../lib/crm'
import { MessageList } from '../../components/Conversation'
import { MasterSelect, WrapSelect } from '../../components/MasterSelect'
import { Badge, Btn, EmptyState, Field, Modal, PageHeader } from '../../components/ui'

const at = (s: string) => (s.slice(0, 10) === today() ? s.slice(11, 16) : fmtDate(s.slice(0, 10)))
export function ConversationsPage() {
  const { server, openDrawer, serverAct, busy } = useApp()
  const [q, setQ] = useState(''), [asked, setAsked] = useState(''), [show, setShow] = useState<'waiting' | 'all'>('all'), [sel, setSel] = useState<string | null>(() => askedConversation()), [link, setLink] = useState<ConvRow | null>(null)
  useAskedConversation(setSel)
  useEffect(() => { const t = setTimeout(() => setAsked(q.trim()), 300); return () => clearTimeout(t) }, [q])
  const list = useServerRead(server ? () => conversationsOnServer(asked, show) : null, `convs:${asked}:${show}`), rows = list.data?.rows ?? []
  // what customers write arrives by itself
  const { reload } = list
  useEffect(() => { const t = setInterval(() => messagesChanged(), 30_000); return () => clearInterval(t) }, [reload])
  const row = rows.find(r => r.key === sel), key = sel, kind = key?.slice(0, key.indexOf(':')), id = key?.slice(key.indexOf(':') + 1) ?? ''
  const thread = useServerRead(server && key ? () => (kind === 'number' ? numberThreadOnServer(id) : threadOnServer({ kind: kind as 'customer' | 'lead', id })) : null, `conv:${key}`), th = thread.data
  if (!server) return <div><PageHeader title="Conversations" /><EmptyState title="Conversations need the online system">{tr('The offline demo sends and receives nothing.')}</EmptyState></div>
  const about = kind === 'customer' || kind === 'lead' ? { kind, id } as const : null
  const waiting = row?.waiting ?? 0
  return <div data-testid="conv-page">
    <PageHeader title="Conversations" subtitle={<span className="muted">{tr('Emails and WhatsApp messages with your customers and leads. The ones waiting for an answer come first.')}</span>} />
    <div className="toolbar slim">
      <div className="seg" role="tablist">{(['all', 'waiting'] as const).map(k => <button key={k} role="tab" aria-selected={show === k} className={show === k ? 'on' : ''} onClick={() => setShow(k)} data-testid={`conv-${k}`}>{tr(k === 'all' ? 'All' : 'Waiting for an answer')}</button>)}</div>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder={tr('Search a name, number or words')} aria-label={tr('Search conversations')} data-testid="conv-search" />
    </div>
    {list.error && <p className="neg" role="alert">{list.error}</p>}
    <div className={cx('conv', key && 'conv-open')}>
      <div className="card conv-list" data-testid="conv-list">{!rows.length ? <EmptyState title={list.data ? (show === 'waiting' ? 'Nobody is waiting' : 'No conversations yet') : 'Loading…'}>{list.data && show === 'all' ? tr('Write the first message from a lead, a deal or a customer.') : null}</EmptyState> : <ul>{rows.map(r => <li key={r.key}><button type="button" className={cx('conv-row', r.key === sel && 'on')} aria-current={r.key === sel || undefined} onClick={() => setSel(r.key)} data-testid="conv-row">
        <span className="conv-name"><b>{r.name || `+${r.address}`}</b><span className="small muted">{at(r.at)}</span></span>
        <span className="small conv-last">{tr(r.channel)} · {r.direction === 'out' ? `${tr('You')}: ` : ''}{r.subject || toPlain(r.body, richFormat(r.channel))}</span>
        {r.waiting > 0 && <Badge tone="amber">{tf('{n} waiting', { n: r.waiting })}</Badge>}{!r.partyId && !r.leadId && <Badge>{tr('Unknown number')}</Badge>}</button></li>)}</ul>}</div>
      <div className="card conv-thread" data-testid="conv-thread">{!key ? <EmptyState title="Choose a conversation" /> : !th ? <p className="small muted">{thread.error || tr('Loading…')}</p> : <>
        <div className="card-head"><button type="button" className="link small conv-back" onClick={() => setSel(null)}>{tr('Back to the list')}</button><h3>{th.name}</h3>
          <span className="row-btns">
            {th.canWrite && about && <Btn size="sm" variant="primary" icon={<Send size={14} />} onClick={() => openDrawer({ kind: 'message-new', about })} data-testid="conv-write">Write a message</Btn>}
            {th.canWrite && about && <Btn size="sm" icon={<NotebookPen size={14} />} onClick={() => openDrawer({ kind: 'message-new', about, note: true })} data-testid="conv-note">Note one</Btn>}
            {th.canWrite && !about && row && <Btn size="sm" variant="primary" onClick={() => setLink(row)} data-testid="conv-link">Who is this?</Btn>}
            {th.canWrite && waiting > 0 && <Btn size="sm" icon={<Check size={14} />} disabled={busy} onClick={() => void serverAct(() => handledOnServer(key), 'Marked as answered.').then(() => messagesChanged())} data-testid="conv-handled">No answer needed</Btn>}
            {about && <Btn size="sm" icon={<ExternalLink size={14} />} onClick={() => openDrawer(about.kind === 'lead' ? { kind: 'lead', id } : { kind: 'party', type: 'customers', id })} data-testid="conv-open">{about.kind === 'lead' ? tr('Open lead') : tr('Open customer')}</Btn>}</span></div>
        <MessageList rows={th.rows} canWrite={th.canWrite} all /></>}</div>
    </div>
    {link && <WhoIs row={link} onClose={() => setLink(null)} onDone={k => { setLink(null); setSel(k); messagesChanged() }} />}
  </div>
}
function WhoIs({ row, onClose, onDone }: { row: ConvRow; onClose: () => void; onDone: (key: string) => void }) {
  const { idx: { data: d }, serverAct, busy } = useApp(), [kind, setKind] = useState<'customer' | 'lead'>('customer'), [id, setId] = useState('')
  const save = async () => { if (await serverAct(() => linkNumberOnServer(row.address, { kind, id }), 'The messages are on its record now.')) onDone(`${kind}:${id}`) }
  return <Modal title={tf('Who is {number}?', { number: `+${row.address}` })} onClose={onClose} testid="conv-who" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !id} onClick={() => void save()} data-testid="conv-who-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="They are"><select value={kind} onChange={e => { setKind(e.target.value as 'customer' | 'lead'); setId('') }} data-testid="conv-who-kind"><option value="customer">{tr('A customer')}</option><option value="lead">{tr('A lead')}</option></select></Field>
      {kind === 'customer' ? <Field label="Customer"><MasterSelect kind="customer" newOnServer allowNew noOpen value={id} onChange={setId} testid="conv-who-id"><option value="">{tr('Choose…')}</option>{d.customers.filter(c => !c.internal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
        : <Field label="Lead"><WrapSelect value={id} onChange={e => setId(e.target.value)} data-testid="conv-who-id"><option value="">{tr('Choose…')}</option>{leads(d).filter(l => l.status !== 'Converted').map(l => <option key={l.id} value={l.id}>{l.no} · {l.name}{l.company ? `, ${l.company}` : ''}</option>)}</WrapSelect></Field>}
    </div>
  </Modal>
}
