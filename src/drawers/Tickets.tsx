/* CRM stage 3c: one complaint with its next step, and the form for a new one. */
import { NameInput } from '../components/NameInput'
import { ItemFacts } from '../components/ItemFacts'
import { useEffect, useState } from 'react'
import { Ban, Hourglass, MessageSquare, Pencil, Play, RotateCcw, Star, Wrench } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tr, tCount, tf } from '../lib/i18n'
import { companyWhen } from '../lib/when'
import { fmtAED, fmtDate, cx } from '../lib/util'
import { messagesChanged, useServerRead } from '../lib/crmMessages'
import { contacts } from '../lib/crm'
import { categoryName, inTime, isLate, isOpenTicket, priorityTone, saveTicketOnServer, statusWord, ticketAboutOnServer, ticketCategories, ticketOnServer, ticketStepOnServer, ticketTone, tickets, timeLeft, TICKET_PRIORITIES, TICKET_RESULTS,
  type TicketForm, type TicketFull, type TicketPriority, type TicketStep } from '../lib/tickets'
import { useNow } from '../pages/crm/Complaints'
import { CategoryPop } from '../pages/crm/ComplaintSettings'
import { NEW_TEAM, TeamPop } from '../pages/crm/TeamPop'
import { BranchField, OwnerField, type BranchPick, type OwnerPick } from '../components/CrmFields'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { ItemOptions } from '../components/LazyOptions'
import { Attachments } from '../components/Attachments'
import { History } from '../components/Approvals'
import { Badge, Btn, Drawer, Field, KV, Modal, Section } from '../components/ui'
import { RichText, RichView } from '../components/RichText'
import { toPlain } from '../lib/richText'
import { Actions } from './common'

/** What each step asks for, in one popup. */
const ASK: Partial<Record<TicketStep, { title: string; label: string; field: 'note' | 'resolution' | 'feedback' | 'reason'; save: string; done: string; hint?: string }>> = {
  wait: { title: 'Wait for the customer', label: 'What do you wait for?', field: 'note', save: 'Pause the time', done: 'The time is paused until you continue.', hint: 'The time to resolve does not run while you wait.' },
  resolve: { title: 'Resolve the complaint', label: 'What was done for the customer', field: 'resolution', save: 'Mark resolved', done: 'Marked as resolved.' },
  close: { title: 'Close with the customer\'s answer', label: 'What the customer said', field: 'feedback', save: 'Close complaint', done: 'Complaint closed.', hint: 'Ask the customer if they are happy now. Leave it empty if you could not reach them.' },
  reopen: { title: 'Open it again', label: 'Why is it opened again?', field: 'reason', save: 'Open again', done: 'Opened again.', hint: 'It gets its full time to resolve once more.' },
  cancel: { title: 'Cancel the complaint', label: 'Why is it cancelled?', field: 'reason', save: 'Cancel complaint', done: 'Complaint cancelled.', hint: 'For one entered twice or by mistake. It stays in the list as cancelled.' },
}
function StepPop({ t, step, onClose }: { t: TicketFull; step: TicketStep; onClose: () => void }) {
  const { serverAct, busy } = useApp(), a = ASK[step]!, [text, setText] = useState(''), [result, setResult] = useState(''), [rating, setRating] = useState<number | null>(null)
  const ready = step === 'close' || (!!text.trim() && (step !== 'resolve' || !!result))
  const save = async () => { if (await serverAct(() => ticketStepOnServer(t.id, step, { [a.field]: text.trim(), ...(step === 'resolve' ? { result } : {}), ...(step === 'close' ? { rating } : {}) }), a.done) !== undefined) { messagesChanged(); onClose() } }
  return <Modal title={a.title} onClose={onClose} testid="tk-pop" actions={<><Btn onClick={onClose}>{step === 'cancel' ? 'Keep it' : 'Cancel'}</Btn><Btn variant={step === 'cancel' ? 'danger' : 'primary'} disabled={busy || !ready} onClick={() => void save()} data-testid="tk-pop-save">{a.save}</Btn></>}>
    {a.hint && <p className="small muted">{tr(a.hint)}</p>}
    {step === 'resolve' && <Field label="Result *"><select value={result} onChange={e => setResult(e.target.value)} data-testid="tk-result"><option value="">{tr('Choose…')}</option>{TICKET_RESULTS.map(r => <option key={r} value={r}>{tr(r)}</option>)}</select></Field>}
    {step === 'close' && <Field label="Customer rating"><div className="stars" role="radiogroup" aria-label={tr('Customer rating')}>{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={tf('{n} of 5', { n })} className={cx('star', rating !== null && n <= rating && 'on')} onClick={() => setRating(rating === n ? null : n)} data-testid={`tk-star-${n}`}><Star size={22} /></button>)}</div></Field>}
    <Field label={step === 'close' ? a.label : `${tr(a.label)} *`}><textarea rows={3} maxLength={step === 'close' ? 1000 : 2000} value={text} onChange={e => setText(e.target.value)} data-testid="tk-text" /></Field>
  </Modal>
}
const Stars = ({ n }: { n: number }) => <span className="stars small-stars" role="img" aria-label={tf('{n} of 5', { n })}>{[1, 2, 3, 4, 5].map(k => <Star key={k} size={14} className={cx('star', k <= n && 'on')} />)}</span>

export function TicketView({ id }: { id: string }) {
  const { idx, openDrawer, serverAct, busy, can } = useApp(), d = idx.data, now = useNow()
  // read again whenever the books are, so that it shows what a colleague did
  const seen = tickets(d).find(x => x.id === id), read = useServerRead(() => ticketOnServer(id), `ticket:${id}:${seen?.version ?? 0}`), [last, setLast] = useState<TicketFull | null>(null)
  if (read.data && read.data !== last) setLast(read.data)
  const t = read.data ?? last, [pop, setPop] = useState<TicketStep | null>(null), [note, setNote] = useState('')
  if (!t) return <Drawer title="Complaint">{read.error ? <p className="neg" role="alert">{read.error}</p> : <p className="muted">{tr('Loading…')}</p>}</Drawer>
  const has = (s: TicketStep) => t.actions.includes(s), late = isLate(t, now), met = inTime(t)
  const go = async (s: TicketStep, msg: string) => { if (await serverAct(() => ticketStepOnServer(t.id, s), msg) !== undefined) messagesChanged() }
  const addNote = async () => { if (await serverAct(() => ticketStepOnServer(t.id, 'notes', { body: note.trim() }), 'Note added.') !== undefined) { setNote(''); messagesChanged() } }
  const main: TicketStep | null = has('start') ? 'start' : has('resume') ? 'resume' : has('resolve') ? 'resolve' : has('close') ? 'close' : null
  const opens = (kind: 'invoice' | 'so' | 'service', docId: string, no: string | null, may: boolean) => (may ? <button type="button" className="link" onClick={() => openDrawer({ kind, id: docId })} data-testid={`tk-open-${kind}`}>{no}</button> : no)
  return <Drawer wide title={<>{t.no} <Badge tone={ticketTone(t.status)}>{tr(statusWord(t.status))}</Badge> <Badge tone={priorityTone(t.priority)}>{tr(t.priority)}</Badge></>} subtitle={<>{t.customerName} · {t.subject}</>}
    del={{ type: 'ticket', id: t.id }} edit={t.canEdit && <Btn icon={<Pencil size={15} />} onClick={() => openDrawer({ kind: 'ticket-new', id: t.id })} data-testid="tk-edit">Edit</Btn>}
    footer={t.actions.length > 0 ? <Actions>
      {main === 'start' && <Btn variant="primary" icon={<Play size={15} />} disabled={busy} onClick={() => void go('start', 'Started.')} data-testid="tk-start">Start on it</Btn>}
      {main === 'resume' && <Btn variant="primary" icon={<Play size={15} />} disabled={busy} onClick={() => void go('resume', 'The time runs again.')} data-testid="tk-resume">Continue</Btn>}
      {has('resolve') && <Btn variant={main === 'resolve' ? 'primary' : 'default'} disabled={busy} onClick={() => setPop('resolve')} data-testid="tk-resolve">Resolve</Btn>}
      {has('close') && <Btn variant="primary" disabled={busy} onClick={() => setPop('close')} data-testid="tk-close">Close with feedback</Btn>}
      {has('wait') && <Btn icon={<Hourglass size={15} />} disabled={busy} onClick={() => setPop('wait')} data-testid="tk-wait">Wait for customer</Btn>}
      {has('visit') && <Btn icon={<Wrench size={15} />} disabled={busy} onClick={() => void go('visit', 'Service call made.')} title={tr('Makes a service call in Projects, where the visit is booked')} data-testid="tk-visit">Send a technician</Btn>}
      {has('reopen') && <Btn icon={<RotateCcw size={15} />} disabled={busy} onClick={() => setPop('reopen')} data-testid="tk-reopen">Open again</Btn>}
      {has('cancel') && <Btn variant="ghost" icon={<Ban size={15} />} disabled={busy} onClick={() => setPop('cancel')} data-testid="tk-cancel">Cancel complaint</Btn>}</Actions> : undefined}>
    {isOpenTicket(t) && <p className={cx('banner small', late ? 'warn' : 'info')} data-testid="tk-time">{t.status === 'Waiting' ? tf('Waiting for the customer since {when}. The time does not run.', { when: companyWhen(t.waitingSince!) }) : <><b>{timeLeft(t, now)}</b> · {tf('resolve by {when}', { when: companyWhen(t.dueAt) })}</>}{t.escalatedAt && <> · {tr('The manager was told')}</>}</p>}
    <KV items={[['Category', tr(categoryName(d, t.category))], ['Handled by', t.owner ? `${t.owner}${t.team ? ` · ${t.team}` : ''}` : t.team ?? tr('Nobody yet')], ['Opened', `${companyWhen(t.openedAt)}${t.reopened ? ` · ${tCount(t.reopened, 'time opened again', 'times opened again')}` : ''}`],
      ...(t.contact ? [['Contact', t.contact] as [string, string]] : []), ...(t.sku ? [['Item', <>{t.sku} · {idx.items.get(t.sku)?.name ?? ''}<ItemFacts sku={t.sku} /></>] as [string, React.ReactNode]] : []),
      ...(t.serial ? [['Serial number', `${t.serial} · ${t.warrantyNote}`] as [string, string]] : [])]} />
    {(t.invoiceId || t.orderId || t.serviceCallId) && <p className="small" data-testid="tk-links">{tr('About')}: {[t.invoiceId && <span key="i">{tr('Invoice')} {opens('invoice', t.invoiceId, t.invoiceNo, can('sales', 'view') || can('finance', 'view'))}</span>, t.orderId && <span key="o">{tr('Sales order')} {opens('so', t.orderId, t.orderNo, can('sales', 'view'))}</span>,
      t.serviceCallId && <span key="s">{tr('Service call')} {opens('service', t.serviceCallId, t.serviceCallNo, can('projects', 'view'))}</span>].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))}</p>}
    {t.details && <Section title="Details"><RichView text={t.details} /></Section>}
    {(t.resolution || t.rating || t.feedback) && <Section title={t.status === 'Cancelled' ? 'Why it was cancelled' : isOpenTicket(t) ? 'What was done before' : 'How it ended'}><div data-testid="tk-outcome">
      {t.result && <p><b>{tr(t.result)}</b>{t.resolvedAt && <span className="muted small"> · {companyWhen(t.resolvedAt)} · {tr(met ? 'in time' : 'after its time')}</span>}</p>}<p className="pre-wrap">{t.resolution}</p>
      {(t.rating || t.feedback) && <p>{t.rating && <Stars n={t.rating} />} {t.feedback && <q>{t.feedback}</q>}</p>}</div></Section>}
    <Section title="Notes" actions={can('crm', 'create') ? <Btn size="sm" icon={<MessageSquare size={14} />} onClick={() => openDrawer({ kind: 'message-new', about: { kind: 'customer', id: t.customerId } })} data-testid="tk-message">Write to the customer</Btn> : undefined}>
      {t.canNote && <div className="note-add"><RichText rows={2} maxLength={2000} value={note} onChange={setNote} placeholder={tr('What happened, for your colleagues')} aria-label={tr('New note')} data-testid="tk-note" />{toPlain(note).trim() && <Btn size="sm" variant="primary" disabled={busy} onClick={() => void addNote()} data-testid="tk-note-save">Add note</Btn>}</div>}
      {t.notes.length ? <ul className="plain note-list" data-testid="tk-notes">{t.notes.map(n => <li key={n.id}><RichView text={n.body} /><div className="muted small">{n.by} · {companyWhen(n.at)}</div></li>)}</ul> : !t.canNote && <p className="muted small">{tr('No notes.')}</p>}
    </Section>
    <Attachments docType="ticket" docId={t.id} canAdd={can('crm', 'create')} />
    <History key={t.version} docId={t.id} kind="ticket" />
    {pop && <StepPop t={t} step={pop} onClose={() => setPop(null)} />}
  </Drawer>
}

export interface TicketPreset { customerId?: string; invoiceId?: string; orderId?: string }
export function TicketNew({ id, preset }: { id?: string; preset?: TicketPreset }) {
  const { server } = useApp(), read = useServerRead(server && id ? () => ticketOnServer(id) : null, `ticket-edit:${id ?? ''}`), [first, setFirst] = useState<TicketFull | null>(null)
  // what is being changed is kept as it was opened: a refresh does not take away what was typed
  if (read.data && !first) setFirst(read.data)
  if (id && !first) return <Drawer title="Complaint">{read.error ? <p className="neg" role="alert">{read.error}</p> : <p className="muted">{tr('Loading…')}</p>}</Drawer>
  return <Form t={first} preset={preset} />
}
function Form({ t, preset }: { t: TicketFull | null; preset?: TicketPreset }) {
  const { idx, busy, serverAct, openDrawer, closeDrawer } = useApp(), d = idx.data, cats = ticketCategories(d).filter(c => c.active || c.id === t?.category), teams = d.crmSetup?.ticketTeams ?? [], manager = !!d.crmSetup?.canEdit, [adding, setAdding] = useState<'category' | 'team' | null>(null)
  const [f, setF] = useState(() => ({ customerId: t?.customerId ?? preset?.customerId ?? '', contact: t?.contact ?? '', subject: t?.subject ?? '', details: t?.details ?? '', category: t?.category ?? '', priority: (t?.priority ?? 'Medium') as TicketPriority, own: { owner: t?.owner ?? '', ownerId: t?.ownerId ?? undefined } as OwnerPick,
    teamId: t ? t.teamId ?? '' : undefined as string | undefined, branchId: (t ? t.branchId : undefined) as BranchPick, sku: t?.sku ?? '', serial: t?.serial ?? '', invoiceId: t?.invoiceId ?? preset?.invoiceId ?? '', orderId: t?.orderId ?? preset?.orderId ?? '' }))
  const set = (p: Partial<typeof f>) => setF(x => ({ ...x, ...p }))
  const [serial, setSerial] = useState(f.serial.trim())
  useEffect(() => { const i = setTimeout(() => setSerial(f.serial.trim()), 350); return () => clearTimeout(i) }, [f.serial])
  const about = useServerRead(f.customerId ? () => ticketAboutOnServer(f.customerId, serial) : null, `about:${f.customerId}:${serial}`), a = about.data, w = serial && serial === f.serial.trim() ? a?.warranty : null
  const [docs, setDocs] = useState<{ customer: string; invoices: NonNullable<typeof a>['invoices']; orders: NonNullable<typeof a>['orders'] } | null>(null)
  // the customer's papers stay in the lists while a serial number is looked up
  if (a && (docs?.customer !== f.customerId || docs.invoices !== a.invoices)) setDocs({ customer: f.customerId, invoices: a.invoices, orders: a.orders })
  const mine = docs?.customer === f.customerId ? docs : null, people = contacts(d).filter(c => c.partyType === 'customer' && c.partyId === f.customerId), cat = cats.find(c => c.id === f.category), team = f.teamId ?? cat?.teamId ?? ''
  // an item of the invoice or order chosen comes first in the list
  const chosen = [...(mine?.invoices ?? []).filter(x => x.id === f.invoiceId), ...(mine?.orders ?? []).filter(x => x.id === f.orderId)].flatMap(x => x.skus), hours = d.crmSetup?.tickets?.hours
  const ready = !!f.customerId && !!f.subject.trim() && !!f.category
  const save = async () => {
    const b: TicketForm = { customerId: f.customerId, contact: f.contact.trim(), subject: f.subject.trim(), details: f.details.trim(), category: f.category, priority: f.priority, ownerId: f.own.ownerId ?? null, ...(f.teamId !== undefined ? { teamId: f.teamId || null } : {}), ...(f.branchId !== undefined ? { branchId: f.branchId } : {}),
      sku: f.sku || null, serial: f.serial.trim() || null, invoiceId: f.invoiceId || null, orderId: f.orderId || null, ...(t ? { version: t.version } : {}) }
    const r = await serverAct(() => saveTicketOnServer(b, t?.id), x => (t ? 'Saved.' : tf('Complaint {no} recorded.', { no: x.no })))
    if (!r) return
    messagesChanged()
    if (t) closeDrawer(); else openDrawer({ kind: 'ticket', id: r.id }, true)
  }
  const doc = (list: { id: string; no: string; date: string; total: string }[] | undefined, id: string, was: string | null | undefined, no: string | null | undefined) => [<option key="" value="">{tr(!f.customerId ? 'Choose the customer first' : list && !list.length ? 'None' : 'Not about one')}</option>,
    ...(id && id === was && !list?.some(x => x.id === id) ? [<option key={id} value={id}>{no}</option>] : []), ...(list ?? []).map(x => <option key={x.id} value={x.id}>{x.no} · {fmtDate(x.date)} · {fmtAED(Number(x.total))}</option>)]
  return <Drawer title={t ? tf('Edit {no}', { no: t.no }) : 'New complaint'} subtitle="What the customer complained about, who handles it and how soon."
    footer={<Actions><Btn perm={['crm', 'create']} variant="primary" disabled={busy || !ready} onClick={() => void save()} data-testid="tk-save">{t ? 'Save' : 'Save complaint'}</Btn></Actions>}>
    <div className="form-grid">
      <Field label="Customer *"><MasterSelect kind="customer" newOnServer allowNew noOpen value={f.customerId} onChange={v => set({ customerId: v, contact: '', invoiceId: '', orderId: '' })} testid="tk-customer"><option value="">{tr('Choose…')}</option>{d.customers.filter(c => !c.internal && (!c.inactive || c.id === f.customerId)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
      <Field label="Contact"><NameInput list="tk-people" value={f.contact} maxLength={160} onChange={e => set({ contact: e.target.value })} placeholder={tr('Who complained')} data-testid="tk-contact" /><datalist id="tk-people">{people.map(c => <option key={c.id} value={[c.name, c.phone].filter(Boolean).join(' · ')} />)}</datalist></Field>
      <Field label="Subject *" wide><input value={f.subject} maxLength={200} onChange={e => set({ subject: e.target.value })} placeholder={tr('e.g. Two LED panels flicker')} data-testid="tk-subject" /></Field>
      <Field label="Category *"><WrapSelect value={f.category} onChange={e => (e.target.value === '__new__' ? setAdding('category') : set({ category: e.target.value }))} data-testid="tk-category"><option value="">{tr('Choose…')}</option>{manager && <option value="__new__">{tr('+ New category')}</option>}{cats.map(c => <option key={c.id} value={c.id}>{tr(c.label)}</option>)}</WrapSelect></Field>
      <Field label="Priority *" hint={hours ? tf('To be resolved within {time}', { time: hours[f.priority] >= 48 ? tCount(Math.round(hours[f.priority] / 24), 'day', 'days') : tCount(hours[f.priority], 'hour', 'hours') }) : undefined}><select value={f.priority} onChange={e => set({ priority: e.target.value as TicketPriority })} data-testid="tk-priority">{TICKET_PRIORITIES.map(p => <option key={p} value={p}>{tr(p)}</option>)}</select></Field>
      <Field label="Details" wide><RichText rows={3} maxLength={4000} value={f.details} onChange={details => set({ details })} data-testid="tk-details" /></Field>
      <Field label="Invoice"><WrapSelect value={f.invoiceId} disabled={!f.customerId} onChange={e => set({ invoiceId: e.target.value })} data-testid="tk-invoice">{doc(mine?.invoices, f.invoiceId, t?.invoiceId, t?.invoiceNo)}</WrapSelect></Field>
      <Field label="Sales order"><WrapSelect value={f.orderId} disabled={!f.customerId} onChange={e => set({ orderId: e.target.value })} data-testid="tk-order">{doc(mine?.orders, f.orderId, t?.orderId, t?.orderNo)}</WrapSelect></Field>
      <Field label="Serial number" hint={w ? <span className={w.covered ? 'ok-text' : 'warn-text'} data-testid="tk-warranty">{tr(w.note)}</span> : tr('Checks the warranty')}><input value={f.serial} maxLength={60} onChange={e => set({ serial: e.target.value })} data-testid="tk-serial" /></Field>
      <Field label="Item"><MasterSelect kind="item" newOnServer noOpen value={f.sku || w?.sku || ''} onChange={v => set({ sku: v })} testid="tk-item"><option value="">—</option>{[...new Set(chosen)].map(s => <option key={`c-${s}`} value={s}>{s} · {idx.items.get(s)?.name ?? ''}</option>)}<ItemOptions items={d.items.filter(i => !chosen.includes(i.sku))} value={f.sku} /></MasterSelect></Field>
      <OwnerField value={f.own} onChange={own => set({ own })} testid="tk-owner" label="Handled by" />
      {(teams.length > 0 || !!t?.teamId || manager) && <Field label="Team" hint={f.teamId === undefined && cat?.teamId ? tr('Set by the category') : undefined}><WrapSelect value={team} onChange={e => (e.target.value === '__new__' ? setAdding('team') : set({ teamId: e.target.value }))} data-testid="tk-team"><option value="">{tr('No team')}</option>{manager && <option value="__new__">{tr('+ New team')}</option>}{t?.teamId && !teams.some(x => x.id === t.teamId) && <option value={t.teamId}>{t.team}</option>}{teams.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</WrapSelect></Field>}
      <BranchField value={f.branchId} onChange={branchId => set({ branchId })} testid="tk-branch" />
    </div>
    {adding === 'category' && <CategoryPop onClose={() => setAdding(null)} onSaved={category => set({ category })} />}
    {adding === 'team' && <TeamPop team={NEW_TEAM} onClose={() => setAdding(null)} onSaved={teamId => set({ teamId })} />}
  </Drawer>
}

/** On a customer: their complaints, newest first. */
export function CustomerTickets({ id }: { id: string }) {
  const { idx, openDrawer, server, screenOpen, can } = useApp(), now = useNow(), rows = tickets(idx.data).filter(t => t.customerId === id).sort((a, b) => b.openedAt.localeCompare(a.openedAt)), [all, setAll] = useState(false)
  if (!server || !can('crm', 'view') || !screenOpen('crm', 'complaints')) return null
  return <Section title={`${tr('Complaints')} (${rows.length})`} actions={<Btn size="sm" perm={['crm', 'create']} onClick={() => openDrawer({ kind: 'ticket-new', preset: { customerId: id } })} data-testid="party-new-ticket">New complaint</Btn>}>
    {rows.length ? <><ul className="plain" data-testid="party-tickets">{rows.slice(0, all ? undefined : 5).map(t => <li key={t.id}><button type="button" className="link" onClick={() => openDrawer({ kind: 'ticket', id: t.id })}>{t.no} · {t.subject}</button> <Badge tone={ticketTone(t.status)}>{tr(statusWord(t.status))}</Badge>
      <span className="muted small"> {fmtDate(t.opened)}{isLate(t, now) ? <span className="neg"> · {timeLeft(t, now)}</span> : null}{t.rating ? <> · <Stars n={t.rating} /></> : null}</span></li>)}</ul>{rows.length > 5 && !all && <button type="button" className="link small" onClick={() => setAll(true)}>{tf('Show all {n}', { n: rows.length })}</button>}</> : <p className="muted small">{tr('No complaints.')}</p>}
  </Section>
}
