/* Messages with a customer or a lead (CRM stage 3b): what was written both ways by email and WhatsApp, on the lead, the deal, the
   customer and the Conversations screen, and the form to write the next one or note one that went outside PROfixs. */
import { useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, Mail, MessageCircle, NotebookPen, RotateCcw, Send } from 'lucide-react'
import { useApp } from '../lib/store'
import { messagesChanged, retryMessageOnServer, sendMessageOnServer, templatesOnServer, threadOnServer, useServerRead, whyFailed, type Msg, type MsgAbout, type MsgChannel, type Thread } from '../lib/crmMessages'
import { opensWaiting } from '../lib/openDoc'
import { t as tr, tf } from '../lib/i18n'
import { cx, fmtDate } from '../lib/util'
import { Badge, Btn, Drawer, Field, Section } from './ui'
import { convertRich, richFormat } from '../lib/richText'
import { RichText, RichView } from './RichText'
import { MasterSelect } from './MasterSelect'
import { DraftHelp } from './CrmWriting'
import { showNumber } from '../lib/whatsapp'
import { Actions } from '../drawers/common'

const STATUS: Record<string, [string, 'green' | 'teal' | 'blue' | 'amber' | 'red' | 'neutral']> = { queued: ['Waiting to go', 'amber'], sending: ['Being sent', 'amber'], sent: ['Sent', 'teal'], delivered: ['Delivered', 'green'], read: ['Read', 'green'], failed: ['Failed', 'red'], stopped: ['Not sent', 'neutral'], opened: ['Opened in WhatsApp', 'blue'], noted: ['Written down', 'neutral'], received: ['Received', 'blue'] }
// the server keeps UAE time, wherever the browser is
const nowUae = () => new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 16)
const at = (s: string) => `${fmtDate(s.slice(0, 10))} ${s.slice(11, 16)}`
const DOC: Record<string, string> = { quotation: 'quotation', invoice: 'invoice', sales_order: 'sales_order' }

export function MessageList({ rows, canWrite, all }: { rows: Msg[]; canWrite: boolean; all?: boolean }) {
  const { idx, openDrawer, serverAct, busy } = useApp(), [more, setMore] = useState(!!all), shown = more ? rows : rows.slice(0, 4)
  const again = async (id: string) => { await serverAct(() => retryMessageOnServer(id), r => (r.status === 'failed' || r.error ? tr('It was refused again.') : tr('Sent.'))); messagesChanged() }
  return <><ul className="msg-list" data-testid="msg-list">{shown.map(m => { const [label, tone] = STATUS[m.status] ?? [m.status, 'neutral' as const], about = m.docType && m.docId ? opensWaiting(idx.data, { type: DOC[m.docType] ?? m.docType, id: m.docId }) : m.quoteId ? opensWaiting(idx.data, { type: 'quotation', id: m.quoteId }) : null
    return <li key={m.id} className={cx('msg', m.direction === 'in' ? 'msg-in' : 'msg-out')} data-testid={`msg-${m.direction}`}>
      <div className="msg-top">{m.channel === 'Email' ? <Mail size={14} aria-label={tr('Email')} /> : <MessageCircle size={14} aria-label="WhatsApp" />}{m.direction === 'in' ? <ArrowDownLeft size={13} aria-hidden /> : <ArrowUpRight size={13} aria-hidden />}
        <b>{m.direction === 'in' ? tf('From {name}', { name: m.person || m.address }) : tf('To {name}', { name: m.person || m.address })}</b> <Badge tone={tone}>{tr(label)}</Badge><span className="muted small msg-at">{at(m.at)}{m.by ? ` · ${m.by}` : ''}</span></div>
      {m.subject && <div><b>{m.subject}</b></div>}
      {m.docType ? <div className="small">{tr('With the document')} {about ? <button type="button" className="link" onClick={() => openDrawer(about)}>{m.docNo}</button> : m.docNo}</div> : <RichView className="msg-body" text={m.body} format={richFormat(m.channel)} />}
      {(m.campaign || (m.quoteNo && !m.docType) || m.dealNo) && <div className="small muted">{[m.campaign && `${tr('Campaign')}: ${m.campaign}`, m.dealNo && `${tr('Deal')} ${m.dealNo}`].filter(Boolean).join(' · ')}{m.quoteNo && !m.docType && <>{m.campaign || m.dealNo ? ' · ' : ''}{about ? <button type="button" className="link small" onClick={() => openDrawer(about)}>{m.quoteNo}</button> : m.quoteNo}</>}</div>}
      {m.error && <div className="small neg" role="note">{whyFailed(m.error)} {canWrite && !m.docType && !m.marketing && (m.status === 'failed' || m.status === 'queued') && <button type="button" className="link small" disabled={busy} onClick={() => void again(m.id)} data-testid="msg-retry"><RotateCcw size={12} aria-hidden /> {tr('Try again')}</button>}</div>}
    </li> })}</ul>
    {!more && rows.length > shown.length && <button type="button" className="link small" onClick={() => setMore(true)} data-testid="msg-all">{tf('Show all {n}', { n: rows.length })}</button>}</>
}

/** On a lead, a deal or a customer. */
export function ConversationPanel({ about, closed }: { about: MsgAbout; closed?: boolean }) {
  const { openDrawer, server, can } = useApp(), on = server && can('crm', 'view')
  const { data, error } = useServerRead(on ? () => threadOnServer(about) : null, `thread:${on}:${about.kind}:${about.id}`)
  if (!on) return null
  return <Section title="Messages" actions={data?.canWrite && !closed ? <>
    <Btn size="sm" icon={<Send size={14} />} onClick={() => openDrawer({ kind: 'message-new', about })} data-testid="msg-write">Write a message</Btn>
    <Btn size="sm" icon={<NotebookPen size={14} />} onClick={() => openDrawer({ kind: 'message-new', about, note: true })} data-testid="msg-note">Note one</Btn></> : undefined}>
    <div data-testid={`msgs-${about.kind}`}>{error ? <p className="small neg">{error}</p> : !data ? <p className="small muted">{tr('Loading…')}</p> : data.rows.length ? <MessageList rows={data.rows} canWrite={data.canWrite} /> : <p className="muted small">{tr('No emails or WhatsApp messages yet.')}</p>}</div>
  </Section>
}

/** Write to someone, or note a message that was sent or received outside PROfixs. */
export function MessageForm({ about, note }: { about: MsgAbout; note?: boolean }) {
  const { idx, server, serverAct, busy, closeDrawer } = useApp()
  const { data: th, error, reload } = useServerRead(server ? () => threadOnServer(about) : null, `thread:${about.kind}:${about.id}`), tpl = useServerRead(server ? templatesOnServer : null, 'templates')
  if (!th) return <Drawer title={note ? 'Note a message' : 'Write a message'}><p className="small muted">{error || tr('Loading…')}</p></Drawer>
  return <Compose key={th.name} {...{ th, about, note, reload }} templates={tpl.data?.rows.filter(t => t.active && !t.kind) ?? []} quotes={about.kind === 'lead' ? [] : idx.data.quotations.filter(q => q.customerId === (about.kind === 'customer' ? about.id : idx.data.deals.find(d => d.id === about.id)?.customerId) && q.status !== 'Revised').slice(-50).reverse()} busy={busy} onSend={async b => { const r = await serverAct(() => sendMessageOnServer({ about, ...b }), x => tr(b.how !== 'send' ? 'Written down.' : x.status === 'failed' || x.error ? 'It was refused. See why under Messages.' : x.status === 'queued' || x.status === 'sending' ? 'It is on its way.' : 'Sent.')); if (r) { messagesChanged(); closeDrawer() } }} />
}
type Body = Omit<Parameters<typeof sendMessageOnServer>[0], 'about'>
function Compose({ th, about, note, reload, templates, quotes, busy, onSend }: { th: Thread; about: MsgAbout; note?: boolean; reload: () => Promise<void>; templates: { id: string; name: string; channel: MsgChannel; subject: string; body: string; waName: string }[]; quotes: { id: string; no: string }[]; busy: boolean; onSend: (b: Body) => Promise<void> }) {
  const { idx, user, closeDrawer } = useApp(), customerId = about.kind === 'customer' ? about.id : about.kind === 'deal' ? idx.data.deals.find(d => d.id === about.id)?.customerId : undefined
  // the person who wrote last is the one to answer
  const last = th.rows.find(m => m.direction === 'in'), first = th.people.find(p => p.name === last?.person) ?? th.people.find(p => p.email || p.whatsapp) ?? th.people[0]
  const [f, setF] = useState({ personId: first?.id ?? '', channel: (last?.channel ?? (first?.email ? 'Email' : 'WhatsApp')) as MsgChannel, subject: last?.channel === 'Email' && last.subject ? `Re: ${last.subject.replace(/^re:\s*/i, '')}` : '', body: '', templateId: '', quoteId: '', way: 'received' as 'received' | 'noted', on: nowUae() })
  const who = th.people.find(p => p.id === f.personId), wa = f.channel === 'WhatsApp', to = wa ? who?.whatsapp : who?.email
  const t = templates.find(x => x.id === f.templateId), list = templates.filter(x => x.channel === f.channel), approved = !!t?.waName
  // from PROfixs: email with a mail account; WhatsApp with the company's number, in own words only within a day of their last message
  const sends = wa ? th.whatsapp && !!who && (approved || who.open) : th.email
  const pick = (id: string) => { const x = templates.find(y => y.id === id); setF(o => ({ ...o, templateId: id, ...(x ? { body: x.body, ...(x.subject ? { subject: x.subject } : {}) } : {}) })) }
  const problem = !who ? tr('Choose who it goes to.') : !to ? tr(wa ? 'This person has no mobile number.' : 'This person has no email address.') : !f.body.trim() ? tr('Write the message.') : !note && !wa && !f.subject.trim() ? tr('Write the subject of the email.') : note && !f.on ? tr('Say when it was.') : ''
  const body = (how: Body['how']): Body => ({ personId: f.personId, channel: f.channel, subject: wa ? '' : f.subject, body: f.body, templateId: f.templateId || null, quoteId: f.quoteId || null, how, ...(note ? { on: f.on } : {}) })
  const words = () => f.body.replace(/\{contact\}/g, who?.name ?? '').replace(/\{party\}/g, th.name).replace(/\{company\}/g, idx.data.company.name).replace(/\{user\}/g, user.name)
  const mine = async () => { window.open(`https://wa.me/${to}?text=${encodeURIComponent(words())}`, '_blank', 'noopener'); await onSend({ ...body('opened'), body: words(), templateId: null }) }
  return <Drawer title={note ? 'Note a message' : 'Write a message'} subtitle={th.name} footer={<Actions>
      {note ? <Btn perm={['crm', 'create']} variant="primary" disabled={busy || !!problem} title={problem || undefined} onClick={() => void onSend(body(f.way))} data-testid="msg-save">Save</Btn> : <>
        {sends && <Btn perm={['crm', 'create']} variant="primary" icon={<Send size={15} />} disabled={busy || !!problem} title={problem || undefined} onClick={() => void onSend(body('send'))} data-testid="msg-send">Send</Btn>}
        {wa && !sends && <Btn perm={['crm', 'create']} variant="primary" icon={<MessageCircle size={15} />} disabled={busy || !!problem} title={problem || undefined} onClick={() => void mine()} data-testid="msg-open">Open in my WhatsApp</Btn>}</>}
      <Btn onClick={closeDrawer}>Cancel</Btn></Actions>}>
    <div className="form-grid" data-testid="msg-form">
      {note && <Field label="What happened" wide><span className="seg" role="radiogroup">{([['received', 'They wrote to us'], ['noted', 'We wrote to them']] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={f.way === k} className={cx('seg-btn', f.way === k && 'on')} onClick={() => setF({ ...f, way: k })} data-testid={`msg-way-${k}`}>{tr(l)}</button>)}</span></Field>}
      <Field label="Person">{customerId
        ? <MasterSelect kind="contact" partyId={customerId} value={f.personId} onChange={v => { setF(o => ({ ...o, personId: v })); if (!th.people.some(p => p.id === v)) void reload() }} testid="msg-person"><option value="">{tr('Choose…')}</option>{th.people.map(p => <option key={p.id} value={p.id}>{p.name}{p.role ? `, ${p.role}` : ''}</option>)}</MasterSelect>
        : <select value={f.personId} onChange={e => setF({ ...f, personId: e.target.value })} data-testid="msg-person">{th.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
      <Field label="Channel" hint={to ? (wa ? showNumber(to) : to) : undefined}><select value={f.channel} onChange={e => { const channel = e.target.value as MsgChannel; setF({ ...f, channel, templateId: '', body: convertRich(f.body, richFormat(f.channel), richFormat(channel)) }) }} data-testid="msg-channel"><option>Email</option><option>WhatsApp</option></select></Field>
      {note && <Field label="When"><input type="datetime-local" value={f.on} max={nowUae()} onChange={e => setF({ ...f, on: e.target.value })} data-testid="msg-on" /></Field>}
      {!note && list.length > 0 && <Field label="Message template"><select value={f.templateId} onChange={e => pick(e.target.value)} data-testid="msg-template"><option value="">{tr('None: I write it here')}</option>{list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      {quotes.length > 0 && <Field label="About the quotation"><select value={f.quoteId} onChange={e => setF({ ...f, quoteId: e.target.value })} data-testid="msg-quote"><option value="">{tr('None')}</option>{quotes.map(q => <option key={q.id} value={q.id}>{q.no}</option>)}</select></Field>}
      {!wa && <Field label="Subject" wide><input value={f.subject} maxLength={200} onChange={e => setF({ ...f, subject: e.target.value })} data-testid="msg-subject" /></Field>}
      {!note && !(wa && approved && sends) && <DraftHelp about={about} channel={f.channel} to={who?.name ?? ''} filled={!!f.body.trim()} onDraft={(subject, body) => setF(o => ({ ...o, body, templateId: '', ...(subject ? { subject } : {}) }))} />}
      <Field label="Message" wide hint={!note && t ? tr('The words in { } are filled in when it is sent.') : undefined}><RichText key={f.channel} rows={8} format={richFormat(f.channel)} value={f.body} readOnly={!note && wa && approved && sends} maxLength={4000} onChange={body => setF(o => ({ ...o, body }))} data-testid="msg-body" /></Field>
    </div>
    {!note && !sends && <p className="small muted" data-testid="msg-why">{tr(!wa ? 'Email sending is not set up yet. An administrator does it in Settings › Email Sending.' : th.whatsapp ? 'They have not written on WhatsApp in the last 24 hours, so WhatsApp takes only a template Meta has approved. Choose one, or open the message in your own WhatsApp.' : 'WhatsApp is not connected to PROfixs, so the message opens in your own WhatsApp and is kept here.')}</p>}
  </Drawer>
}
