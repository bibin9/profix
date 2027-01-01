import { NameInput } from '../components/NameInput'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { CustomerSummary } from '../components/CrmWriting'
import { ConversationPanel } from '../components/Conversation'
import { t as tx, tf, tAttr } from '../lib/i18n'
/* CRM drawers: a lead (with conversion), a task / call / meeting, and the activity panel shown on leads, deals and customers. */
import { MasterSelect } from '../components/MasterSelect'
import { useMemo, useState } from 'react'
import { CheckCircle2, Mail, MapPin, Repeat as RepeatIcon, Phone, Users, UserCheck, ListTodo, Merge, XCircle, Pencil, Ban, RotateCcw } from 'lucide-react'
import { useApp } from '../lib/store'
import { useRun } from '../lib/useRun'
import { leadOnServer, leadStatusOnServer, convertLeadOnServer, activityOnServer, completeActivityOnServer, cancelActivityOnServer } from '../lib/server'
import {
  ACTIVITY_TYPES, REMINDERS, REPEATS, LEAD_INDUSTRIES, LEAD_RATINGS, LEAD_SOURCES, activities, activitiesFor, activityBucket, cancelActivity, campaigns, completeActivity, convertLead, leads,
  relatedLabel, saveActivity, saveLead, setLeadStatus, type Activity, type ActivityType, type Lead, type LeadStatus, type RelatedKind, type Repeat,
} from '../lib/crm'
import { openStages } from '../lib/stages'
import { BranchField, OwnerField, useBranchName, useMeAsOwner, type BranchPick } from '../components/CrmFields'
import { type DealStage } from '../lib/types'
import { leadScore, routing } from '../lib/crmplus'
import { leadOf } from '../lib/leadTools'
import { CampaignPick, LeadItems, LeadTwin } from './CrmLeads'
import { WhatCame, cameOf, cameReady, noCame } from './CrmActs'
import { outcomesOf } from '../lib/outcomes'
import { History } from '../components/Approvals'
import { ProfileLink } from '../components/ProfileLink'
import { Drawer, Field, KV, Modal, Section, Badge, Btn } from '../components/ui'
import { RichText, RichView } from '../components/RichText'
import { Actions } from './common'
import { addDays, fmtQty, fmtAED, fmtDate, today, cx } from '../lib/util'

export const gradeTone = (g: string) => (g === 'A' ? 'green' : g === 'B' ? 'teal' : g === 'C' ? 'amber' : 'neutral') as 'green' | 'teal' | 'amber' | 'neutral'
const ratingTone = (r: string) => (r === 'Hot' ? 'red' : r === 'Warm' ? 'amber' : 'blue') as 'red' | 'amber' | 'blue'
export const leadTone = (s: string) => (s === 'Converted' ? 'green' : s === 'Unqualified' ? 'neutral' : s === 'Qualified' ? 'teal' : s === 'Contacted' ? 'blue' : 'amber') as 'green' | 'neutral' | 'teal' | 'blue' | 'amber'
export const bucketTone = (b: string) => (b === 'Overdue' ? 'red' : b === 'Today' ? 'amber' : b === 'Done' ? 'green' : b === 'Cancelled' ? 'neutral' : 'blue') as 'red' | 'amber' | 'green' | 'neutral' | 'blue'
export const typeIcon = (t: ActivityType) => (t === 'Call' ? <Phone size={14} /> : t === 'Visit' ? <MapPin size={14} /> : t === 'Email' ? <Mail size={14} /> : t === 'Meeting' ? <Users size={14} /> : <ListTodo size={14} />)

/* ---------------- lead ---------------- */
export function LeadView({ id }: { id: string }) {
  const { idx, user, busy, openDrawer, can, prefs, server } = useApp()
  const branchName = useBranchName()
  const run = useRun()
  const d = idx.data
  // a lead merged into another opens the one it went into
  const l = leadOf(d, id)
  const [conv, setConv] = useState<null | { mode: 'new' | 'existing'; customerId: string; deal: boolean; title: string; amount: number; stage: DealStage; expectedClose: string; items: boolean }>(null)
  const [unq, setUnq] = useState<string | null>(null)
  if (!l) return <Drawer title="Lead not found"><p>This lead no longer exists.</p></Drawer>
  const camp = campaigns(d).find(c => c.id === l.campaignId)
  const closed = l.status === 'Converted'
  const status = (s: LeadStatus) => void run(x => setLeadStatus(x, l.id, s, user.id), () => leadStatusOnServer(l.id, s), `${l.no} marked ${s.toLowerCase()}.`)
  const convert = () => {
    if (!conv) return
    let cid = ''
    const o = { customerId: conv.mode === 'existing' ? conv.customerId : undefined, deal: conv.deal ? { title: conv.title, amount: conv.amount, stage: conv.stage, expectedClose: conv.expectedClose, wh: prefs.warehouse !== 'all' ? prefs.warehouse : server ? '' : 'WH-DXB-MAIN', items: conv.items } : undefined }
    void run(x => { cid = convertLead(x, l.id, o, user.id).customer.id }, async () => { cid = (await convertLeadOnServer(l.id, o)).customerId }, () => `${l.no} converted: customer, contact${conv.deal ? ' and deal' : ''} created.`)
      .then(done => { if (done) { setConv(null); openDrawer({ kind: 'party', type: 'customers', id: cid }) } })
  }
  const startConvert = () => setConv({ mode: d.customers.some(c => c.name.toLowerCase() === (l.company || l.name).toLowerCase()) ? 'existing' : 'new', customerId: d.customers.find(c => c.name.toLowerCase() === (l.company || l.name).toLowerCase())?.id ?? '', items: !!l.items?.length && l.items.every(i => { const it = idx.items.get(i.sku); return !!it && !it.inactive && it.price > 0 }), deal: l.estValue > 0 || !!l.items?.length, title: `${l.company || l.name}: ${l.industry ?? 'new business'}`, amount: l.estValue, stage: l.status === 'Qualified' && openStages(d).some(s => s.key === 'Qualified') ? 'Qualified' : openStages(d)[0].key, expectedClose: addDays(today(), 30) })
  return (
    <Drawer wide del={{ type: 'lead', id: l.id }} edit={!closed && <Btn perm={['crm', 'create']} icon={<Pencil size={16} />} onClick={() => openDrawer({ kind: 'lead-new', id: l.id })} data-testid="lead-edit">Edit</Btn>} title={<>{l.no} · {l.name} <Badge tone={leadTone(l.status)}>{l.status}</Badge> <Badge tone={ratingTone(l.rating)}>{l.rating}</Badge></>}
      subtitle={<>{l.designation ? `${l.designation}, ` : ''}{[l.company || (l.partyType === 'individual' ? 'Individual' : 'No company'), l.city, `owner ${l.owner}`].filter(Boolean).join(' · ')}</>}
      footer={<Actions>
        {!closed && !conv && l.status !== 'Unqualified' && <Btn perm={['crm', 'post']} variant="primary" icon={<UserCheck size={16} />} disabled={busy} onClick={startConvert} data-testid="lead-convert">Convert</Btn>}
        {!closed && l.status !== 'Unqualified' && <Btn perm={['crm', 'create']} variant="ghost" icon={<Ban size={16} />} onClick={() => setUnq('')} data-testid="lead-unqualify">Not qualified</Btn>}
        {!closed && leads(d).some(x => x.id !== l.id && x.status !== 'Converted') && <Btn perm={['crm', 'post']} variant="ghost" icon={<Merge size={16} />} onClick={() => openDrawer({ kind: 'lead-merge', id: l.id })} data-testid="lead-merge">Merge a double</Btn>}
        {l.status === 'Unqualified' && <Btn perm={['crm', 'create']} icon={<RotateCcw size={16} />} onClick={() => status('Contacted')} data-testid="lead-reopen">Reopen</Btn>}
        {/* BRD v1.2, BR-57: a converted lead goes on to its first quotation from here, until one is made for the customer */}
        {closed && l.customerId && !d.quotations.some(q => q.customerId === l.customerId && (!l.convertedOn || q.date >= l.convertedOn)) && <Btn perm={['sales', 'create']} variant="primary" onClick={() => openDrawer({ kind: 'quote-new', customerId: l.customerId!, keep: true })} data-testid="lead-quote">Create quotation</Btn>}
        {l.customerId && <Btn onClick={() => openDrawer({ kind: 'party', type: 'customers', id: l.customerId! })}>Open customer</Btn>}
        {l.dealId && <Btn onClick={() => openDrawer({ kind: 'deal', id: l.dealId! })}>Open deal</Btn>}
      </Actions>}>
      <KV items={[['Email', l.email || '—'], ['Phone', l.phone || '—'], ['Source', `${l.source}${camp ? ` · ${camp.name}` : ''}`], ['Industry', l.industry ?? '—'], ...(l.partyType === 'individual' ? [['Type', 'Individual'] as [string, string]] : []), ...(l.trn ? [['TRN', l.trn] as [string, string]] : []), ...(l.mergedFrom?.length ? [['Merged into this lead', l.mergedFrom.map(m => `${m.no} ${m.name}, ${fmtDate(m.on)}`).join('; ')] as [string, string]] : []), ['Estimated value', fmtAED(l.estValue)], ['Created', fmtDate(l.created)], ...(server ? [['Branch', branchName(l.branchId)] as [string, string]] : []),
        ...(l.optIn !== undefined ? [['Marketing', l.optIn ? `${tx('Agreed')}${l.consentOn ? ` · ${tx(l.consentHow ?? '')} ${fmtDate(l.consentOn)}` : ''}` : l.optedOut ? tx('Asked us to stop') : tx('Has not agreed')] as [string, string]] : []), ['Last activity', l.lastActivity ? fmtDate(l.lastActivity) : 'None yet'], ...(l.convertedOn ? [['Converted', fmtDate(l.convertedOn)] as [string, string]] : []), ...(l.disqualifyReason ? [['Not qualified because', l.disqualifyReason] as [string, string]] : [])]} />
      {(() => { const sc = leadScore(d, l); return <Section title={<>Lead score <Badge tone={gradeTone(sc.grade)}>{sc.score} / 100 · grade {sc.grade}</Badge></>}>
        <div data-testid="lead-score">
          <p className="small muted">How likely this lead is to buy, worked out from what you know and how recently you talked. A is 60 or more, B 40 to 59, C 20 to 39, D under 20. Work the A and B leads first.</p>
          <ul className="score-parts">{sc.parts.map(p => <li key={p.label}><span>{p.label}</span> <b className={p.points < 0 ? 'neg' : 'pos'}>{p.points > 0 ? '+' : ''}{p.points}</b></li>)}</ul>
          {l.assignedBy && <p className="small muted">Assigned to {l.owner} automatically: {l.assignedBy}.</p>}
        </div>
      </Section> })()}
      {!closed && l.status !== 'Unqualified' && <Section title="Status">
        <div className="stepper" role="group" aria-label={tAttr('Lead status')}>
          {(['New', 'Contacted', 'Qualified'] as const).map(s => <button key={s} disabled={busy || !can('crm', 'create')} className={cx(l.status === s && 'on')} aria-pressed={l.status === s} onClick={() => status(s)} data-testid={`lead-status-${s}`}>{s}</button>)}
          <button disabled className="">{tx('Converted')}</button>
        </div>
      </Section>}
      {unq !== null && <Section title="Why is this lead not qualified?">
        <div className="inline-form"><input value={unq} onChange={e => setUnq(e.target.value)} placeholder={tAttr('e.g. No budget this year, wrong contact, only buys abroad')} aria-label={tAttr('Reason')} data-testid="lead-unq-reason" style={{ minWidth: 320 }} />
          <Btn variant="primary" disabled={busy} onClick={() => void run(x => setLeadStatus(x, l.id, 'Unqualified', user.id, unq), () => leadStatusOnServer(l.id, 'Unqualified', unq), `${l.no} marked not qualified.`).then(done => { if (done) setUnq(null) })} data-testid="lead-unq-save">Save</Btn><Btn variant="ghost" onClick={() => setUnq(null)}>Cancel</Btn></div>
      </Section>}
      {conv && <Section title="Convert lead" className="card pad">
        <p className="small muted">Converting makes {l.company ? <b>{l.company}</b> : 'the lead'} a customer, adds <b>{l.name}</b> as its contact and, if you tick it, opens a deal in the pipeline. Open tasks and calls move with it.</p>
        <div className="form-grid" data-testid="lead-convert-form">
          <Field label="Customer"><select value={conv.mode} onChange={e => setConv({ ...conv, mode: e.target.value as 'new' | 'existing' })} data-testid="conv-mode"><option value="new">Create a new customer: {l.company || l.name}</option><option value="existing">Add to an existing customer</option></select></Field>
          {conv.mode === 'existing' && <Field label="Existing customer"><MasterSelect kind="customer" newOnServer value={conv.customerId} onChange={v => setConv({ ...conv, customerId: v })} testid="conv-customer"><option value="">{tx('Choose…')}</option>{d.customers.filter(c => !c.internal).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>}
          <Field label="Deal" wide><label className="check"><input type="checkbox" checked={conv.deal} onChange={e => setConv({ ...conv, deal: e.target.checked })} data-testid="conv-deal" /> Also create a deal in the pipeline</label></Field>
          {conv.deal && <>
            <Field label="Deal title" wide><input value={conv.title} onChange={e => setConv({ ...conv, title: e.target.value })} data-testid="conv-title" /></Field>
            {!!l.items?.length && <Field label="Products of interest" wide><label className="check"><input type="checkbox" checked={conv.items} onChange={e => setConv({ ...conv, items: e.target.checked })} data-testid="conv-items" /> Put the products of interest on the deal, at list price</label></Field>}
            {!(conv.items && l.items?.length) && <Field label="Amount (AED, before VAT)"><input type="number" min={0} step={500} value={conv.amount} onChange={e => setConv({ ...conv, amount: Number(e.target.value) })} data-testid="conv-amount" /></Field>}
            <Field label="Stage"><select value={conv.stage} onChange={e => setConv({ ...conv, stage: e.target.value })} data-testid="conv-stage">{openStages(d).map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
            <Field label="Expected close"><input type="date" value={conv.expectedClose} onChange={e => setConv({ ...conv, expectedClose: e.target.value })} /></Field>
          </>}
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={convert} data-testid="conv-save">Convert</Btn><Btn variant="ghost" onClick={() => setConv(null)}>Cancel</Btn></div>
      </Section>}
      {!!l.items?.length && <Section title="Products of interest"><div className="table-card"><table className="dt compact-table dt-stack" data-testid="lead-products"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Quantity')}</th><th>{tx('Note')}</th></tr></thead>
        <tbody>{l.items.map(i => <tr key={i.sku}><td><ProfileLink type="items" id={i.sku}>{idx.items.get(i.sku)?.name ?? i.sku}</ProfileLink> <span className="muted small">{i.sku}</span></td><ItemCols sku={i.sku} /><td data-stack-label={tx('Quantity')} className="num">{fmtQty(i.qty)}</td><td data-stack-label={tx('Note')}>{i.note}</td></tr>)}</tbody></table></div></Section>}
      {l.notes && <Section title="Notes"><RichView className="small" text={l.notes} /></Section>}
      {!closed && <CustomerSummary about={{ kind: 'lead', id: l.id }} />}
      <ActivityPanel kind="lead" id={l.id} closed={closed} />
      <ConversationPanel about={{ kind: 'lead', id: l.id }} closed={closed} />
      <History docId={l.id} kind="lead" />
    </Drawer>
  )
}

const blankLead = (owner: string): Omit<Lead, 'id' | 'no' | 'status' | 'created'> & { status?: LeadStatus } => ({ name: '', company: '', designation: '', email: '', phone: '', city: 'Dubai', industry: 'Contracting', source: 'Website', rating: 'Warm', owner, estValue: 0, notes: '' })
export function LeadForm({ id }: { id?: string }) {
  const { idx, user, openDrawer, busy, server } = useApp()
  const run = useRun()
  const d = idx.data
  const existing = id ? leads(d).find(x => x.id === id) : undefined
  const me = useMeAsOwner()
  const auto = routing(d).mode !== 'manual' || !!routing(d).rules?.length
  const [f, setF] = useState<Omit<Lead, 'id' | 'no' | 'status' | 'created' | 'branchId'> & { status?: LeadStatus; branchId?: BranchPick; followUp?: string }>(existing ? { ...existing, ...(server ? { branchId: existing.branchId ?? null } : {}) } : { ...blankLead(''), ...(auto && d.crmSetup?.scope !== 'own' ? { owner: '' } : me) })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(x => ({ ...x, [k]: v }))
  const save = () => {
    // a product row nothing was picked in is left out
    const g = { ...f, items: (f.items ?? []).filter(i => i.sku) }
    let lid = ''
    // a new lead left unassigned: the server applies the assignment rules and moves the turn on (full test, 9 Dec)
    const srv = async () => {
      lid = (await leadOnServer({ ...g, ...(!existing && (!f.owner?.trim() || f.owner === 'Unassigned') ? { owner: '', assignedBy: undefined } : {}), id: existing?.id })).id
    }
    void run(x => { lid = saveLead(x, { ...g, branchId: undefined, id: existing?.id }, user.id).id }, srv, existing ? 'Lead saved.' : 'Lead added.').then(done => { if (done) openDrawer({ kind: 'lead', id: lid }, true) })
  }
  return (
    <Drawer wide title={existing ? `Edit ${existing.no}` : 'New lead'} subtitle="A person who may buy. Qualify them, then convert into a customer, contact and deal."
      footer={<Actions><Btn perm={['crm', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="lead-save">{existing ? 'Save lead' : 'Add lead'}</Btn></Actions>}>
      <LeadTwin f={f} id={existing?.id} />
      <div className="form-grid">
        <Field label="Type"><select value={f.partyType ?? 'company'} onChange={e => set('partyType', e.target.value as Lead['partyType'])} data-testid="lead-type"><option value="company">Company</option><option value="individual">Individual</option></select></Field>
        <Field label="Name"><input value={f.name} onChange={e => set('name', e.target.value)} placeholder={tAttr('e.g. Omar Haddad')} data-testid="lead-name" /></Field>
        <Field label="Company"><NameInput twoWide value={f.company} onChange={e => set('company', e.target.value)} placeholder={tAttr('e.g. Sky Towers Facilities LLC')} data-testid="lead-company" /></Field>
        <Field label="Job title"><input value={f.designation ?? ''} onChange={e => set('designation', e.target.value)} placeholder={tAttr('e.g. Facilities Manager')} /></Field>
        <Field label="Email"><input type="email" value={f.email} onChange={e => set('email', e.target.value)} data-testid="lead-email" /></Field>
        <Field label="Mobile / WhatsApp"><input value={f.phone} onChange={e => set('phone', e.target.value)} data-testid="lead-phone" /></Field>
        <Field label="TRN" hint="15 digits, if they are registered for VAT"><input value={f.trn ?? ''} inputMode="numeric" maxLength={15} onChange={e => set('trn', e.target.value.trim())} data-testid="lead-trn" /></Field>
        <Field label="City / emirate"><input value={f.city} onChange={e => set('city', e.target.value)} /></Field>
        <Field label="Industry"><select value={f.industry ?? ''} onChange={e => set('industry', e.target.value)} data-testid="lead-industry"><option value="">{tx('Not set')}</option>{!!f.industry && !LEAD_INDUSTRIES.some(x => x === f.industry) && <option value={f.industry}>{f.industry}</option>}{LEAD_INDUSTRIES.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Lead source"><select value={f.source} onChange={e => set('source', e.target.value)} data-testid="lead-source">{LEAD_SOURCES.map(x => <option key={x}>{x}</option>)}</select></Field>
        <CampaignPick hint="Tag it to count towards the campaign's results" value={f.campaignId ?? ''} onChange={v => setF(x => ({ ...x, campaignId: v || undefined }))} testid="lead-campaign" list={campaigns(d)} />
        {server && <Field label="Marketing"><label className="check"><input type="checkbox" checked={!!f.optIn} onChange={e => set('optIn', e.target.checked)} data-testid="lead-optin" /> {tx('Agreed to receive offers and news')}</label></Field>}
        <Field label="Rating"><select value={f.rating} onChange={e => set('rating', e.target.value as Lead['rating'])} data-testid="lead-rating">{LEAD_RATINGS.map(x => <option key={x}>{x}</option>)}</select></Field>
        <OwnerField value={f} auto={!existing && auto && d.crmSetup?.scope !== 'own'} onChange={o => setF(x => ({ ...x, owner: o.owner, ownerId: o.ownerId }))} testid="lead-owner" />
        <BranchField value={f.branchId} onChange={v => setF(x => ({ ...x, branchId: v }))} testid="lead-branch" />
        <Field label="Estimated value (AED)"><input type="number" min={0} step={500} value={f.estValue} onChange={e => set('estValue', Number(e.target.value))} data-testid="lead-value" /></Field>
        {!existing && <Field label="Next follow-up" hint="Books a call on this day for the owner"><input type="date" value={f.followUp ?? ''} min={today()} onChange={e => set('followUp', e.target.value)} data-testid="lead-followup" /></Field>}
        <Field label="Notes" wide><RichText rows={3} maxLength={2000} value={f.notes ?? ''} onChange={v => set('notes', v)} placeholder={tAttr('What they need, budget, timing, who decides')} /></Field>
      </div>
      <LeadItems items={f.items ?? []} onChange={fn => setF(x => ({ ...x, items: fn(x.items ?? []) }))} />
    </Drawer>
  )
}

/* ---------------- activities ---------------- */
type ActForm = { id?: string; type: ActivityType; subject: string; due: string; time: string; owner: string; ownerId?: string; branchId?: BranchPick; priority: Activity['priority']; related: { kind: RelatedKind; id: string }; direction: 'Outbound' | 'Inbound'; minutes: number; location: string; notes: string; done: boolean; outcome: string; repeat?: Repeat; repeatUntil: string; remindMin?: number }
/** The minutes a new one starts with. */
const usualMinutes = (t?: ActivityType) => (t === 'Meeting' ? 45 : t === 'Visit' ? 60 : t === 'Call' ? 10 : 0)
export function ActivityForm({ id, type, related, due, time, subject }: { id?: string; due?: string; time?: string; subject?: string; type?: ActivityType; related?: { kind: RelatedKind; id: string } }) {
  const { idx, user, closeDrawer, busy, server } = useApp()
  const run = useRun()
  const d = idx.data
  const existing = id ? activities(d).find(a => a.id === id) : undefined
  const me = useMeAsOwner()
  const [f, setF] = useState<ActForm>(existing
    ? { id: existing.id, type: existing.type, subject: existing.subject, due: existing.due, time: existing.time ?? '', owner: existing.owner, ownerId: existing.ownerId, ...(server ? { branchId: existing.branchId ?? null } : {}), priority: existing.priority, related: existing.related, direction: existing.direction ?? 'Outbound', minutes: existing.minutes ?? 0, location: existing.location ?? '', notes: existing.notes ?? '', done: false, outcome: '', repeat: existing.repeat, repeatUntil: existing.repeatUntil ?? '', remindMin: existing.remindMin }
    : { type: type ?? 'Task', subject: subject ?? '', due: due ?? today(), time: time ?? '', ...me, priority: 'Normal', related: related ?? { kind: 'lead', id: leads(d).find(l => l.status !== 'Converted' && l.status !== 'Unqualified')?.id ?? '' }, direction: 'Outbound', minutes: type === 'Meeting' || type === 'Visit' ? usualMinutes(type) : 10, location: '', notes: '', done: false, outcome: '', repeatUntil: '' })
  const set = <K extends keyof ActForm>(k: K, v: ActForm[K]) => setF(x => ({ ...x, [k]: v }))
  // opened from a lead, that lead is the only choice: the other leads are not listed behind a field that cannot change
  const fixed = !!related && !existing
  // kept between key strokes: with 50,000 leads the list is long
  const options = useMemo(() => (f.related.kind === 'lead' ? (fixed ? leads(d).filter(l => l.id === f.related.id) : leads(d).filter(l => l.status !== 'Converted' || l.id === f.related.id)).map(l => [l.id, `${l.no} · ${l.name}${l.company ? `, ${l.company}` : ''}`])
    : f.related.kind === 'deal' ? d.deals.filter(x => (x.stage !== 'Won' && x.stage !== 'Lost') || x.id === f.related.id).map(x => [x.id, `${x.no} · ${x.title}`]) : d.customers.filter(c => !c.internal).map(c => [c.id, c.name])).map(([v, n]) => <option key={v} value={v}>{n}</option>), [d, f.related.kind, f.related.id, fixed])
  const [came, setCame] = useState(noCame)
  const c = cameOf(outcomesOf(d), came), minutes = f.type === 'Task' ? undefined : f.minutes
  const save = () => { void run(x => { const a = saveActivity(x, { ...f, branchId: undefined, minutes, outcome: c.text }, user.id); if (f.done && c.next) saveActivity(x, { ...c.next, owner: a.owner, priority: a.priority, related: a.related }, user.id); return a },
    () => activityOnServer({ ...f, minutes, outcome: c.note, ...(f.done ? { outcomeId: c.id, followUp: c.next ?? null } : {}) }), existing ? 'Saved.' : f.done ? `${f.type} logged.` : `${f.type} scheduled.`).then(done => { if (done) closeDrawer() }) }
  const verb = f.type.toLowerCase(), timed = f.type !== 'Task' && f.type !== 'Email', placed = f.type === 'Meeting' || f.type === 'Visit'
  return (
    <Drawer del={existing ? { type: 'activity', id: existing.id } : undefined} title={existing ? `Edit ${existing.no}` : f.done ? `Log ${f.type === 'Email' ? 'an' : 'a'} ${verb}` : `New ${verb}`} subtitle="Every follow-up has a date and an owner, so nothing slips."
      footer={<Actions><Btn perm={['crm', 'create']} variant="primary" disabled={busy || (f.done && !cameReady(came))} onClick={save} data-testid="act-save">{existing ? 'Save' : f.done ? `Log ${verb}` : `Schedule ${verb}`}</Btn></Actions>}>
      {!existing && <div className="seg" role="radiogroup" aria-label={tAttr('Type')}>{ACTIVITY_TYPES.map(t => <button key={t} role="radio" aria-checked={f.type === t} className={cx('seg-btn', f.type === t && 'on')} onClick={() => setF(x => ({ ...x, type: t, minutes: usualMinutes(t) }))} data-testid={`act-type-${t}`}>{typeIcon(t)} {t}</button>)}</div>}
      <div className="form-grid">
        <Field label="Subject" wide><input value={f.subject} onChange={e => set('subject', e.target.value)} placeholder={f.type === 'Call' ? 'e.g. Follow up on the quotation' : f.type === 'Meeting' ? 'e.g. Site visit' : f.type === 'Visit' ? 'e.g. Measure the site' : f.type === 'Email' ? 'e.g. Send the revised offer' : 'e.g. Send the datasheets'} data-testid="act-subject" /></Field>
        <Field label="About"><select value={f.related.kind} onChange={e => set('related', { kind: e.target.value as RelatedKind, id: '' })} data-testid="act-rel-kind" disabled={!!related && !existing}><option value="lead">A lead</option><option value="customer">A customer</option><option value="deal">A deal</option></select></Field>
        <Field label={f.related.kind === 'lead' ? 'Lead' : f.related.kind === 'deal' ? 'Deal' : 'Customer'}>{f.related.kind === 'customer'
          ? <MasterSelect kind="customer" newOnServer allowNew noOpen value={f.related.id} onChange={v => setF(x => ({ ...x, related: { ...x.related, id: v } }))} testid="act-rel" disabled={!!related && !existing}><option value="">{tx('Choose…')}</option>{options}</MasterSelect>
          : <select value={f.related.id} onChange={e => set('related', { ...f.related, id: e.target.value })} data-testid="act-rel" disabled={!!related && !existing}><option value="">{tx('Choose…')}</option>{options}</select>}</Field>
        <Field label={f.done ? 'Date' : 'Due'}><input type="date" value={f.due} onChange={e => set('due', e.target.value)} data-testid="act-due" /></Field>
        {(f.type !== 'Task' || !!f.time || !!time) && <Field label="Time"><input type="time" value={f.time} onChange={e => set('time', e.target.value)} data-testid="act-time" /></Field>}
        <OwnerField value={f} onChange={o => setF(x => ({ ...x, owner: o.owner, ownerId: o.ownerId }))} testid="act-owner" />
        <Field label="Priority"><select value={f.priority} onChange={e => set('priority', e.target.value as Activity['priority'])}><option>High</option><option>Normal</option><option>Low</option></select></Field>
        {(f.type === 'Call' || f.type === 'Email') && <Field label="Direction"><select value={f.direction} onChange={e => set('direction', e.target.value as 'Outbound' | 'Inbound')}><option>Outbound</option><option>Inbound</option></select></Field>}
        {<BranchField value={f.branchId} onChange={v => setF(x => ({ ...x, branchId: v }))} testid="act-branch" />}
        {timed && <Field label="Minutes"><input type="number" min={0} value={f.minutes} onChange={e => set('minutes', Number(e.target.value))} /></Field>}
        {placed && <Field label="Where" wide><input data-testid="act-where" value={f.location} onChange={e => set('location', e.target.value)} placeholder={tAttr('Client office, site, showroom or video call')} /></Field>}
        <Field label="Notes" wide><RichText rows={2} maxLength={2000} value={f.notes} onChange={v => set('notes', v)} data-testid="act-notes" /></Field>
        {!f.done && <Field label="Repeat"><select value={f.repeat ?? ''} onChange={e => set('repeat', (e.target.value || undefined) as Repeat | undefined)} data-testid="act-repeat"><option value="">{tx('Does not repeat')}</option>{REPEATS.map(r => <option key={r} value={r}>{tx(r)}</option>)}</select></Field>}
        {!f.done && f.repeat && <Field label="Repeat until" hint={tx('Leave empty to go on until you cancel it')}><input type="date" min={f.due} value={f.repeatUntil} onChange={e => set('repeatUntil', e.target.value)} data-testid="act-repeat-until" /></Field>}
        {!f.done && server && <Field label="Remind" hint={f.remindMin != null && !f.time ? tx('Without a time, it counts from 08:00') : undefined}><select value={f.remindMin ?? ''} onChange={e => set('remindMin', e.target.value === '' ? undefined : Number(e.target.value))} data-testid="act-remind"><option value="">{tx('No reminder')}</option>{REMINDERS.map(([v, l]) => <option key={v} value={v}>{tx(l)}</option>)}</select></Field>}
        {!existing && <Field label="Already done?" wide><label className="check"><input type="checkbox" checked={f.done} onChange={e => set('done', e.target.checked)} data-testid="act-done" /> It has happened: log it now</label></Field>}
        {f.done && <WhatCame value={came} onChange={setCame} type={f.type} prefix="act" />}
      </div>
      {existing && <History docId={existing.id} kind="activity" />}
    </Drawer>
  )
}

/** Close an open activity with its outcome, and book the next one in the same step. */
export function ActivityDone({ a, onDone }: { a: Activity; onDone?: () => void }) {
  const { idx, user, busy } = useApp()
  const run = useRun()
  const [came, setCame] = useState(noCame)
  const c = cameOf(outcomesOf(idx.data), came)
  const done = () => { void run(x => completeActivity(x, a.id, c.text, user.id, c.next), () => completeActivityOnServer(a.id, c.note, c.next, c.id), c.next ? 'Done. Next follow-up scheduled.' : 'Marked done.').then(ok => { if (ok) onDone?.() }) }
  return (
    <div className="act-done card pad" data-testid={`act-done-form-${a.id}`}>
      <div className="form-grid"><WhatCame value={came} onChange={setCame} type={a.type} repeats={!!a.repeat} prefix="act-done" autoFocus /></div>
      <div className="inline-form"><Btn variant="primary" size="sm" disabled={busy || !cameReady(came)} onClick={done} data-testid="act-done-save">Mark done</Btn>{onDone && <Btn size="sm" variant="ghost" onClick={onDone}>Cancel</Btn>}</div>
    </div>
  )
}

/** Cancel an open activity. A repeating one asks: this date only, or all of it. */
export function ActivityCancel({ a, testid }: { a: Activity; testid: string }) {
  const { user, busy } = useApp(), run = useRun()
  const [ask, setAsk] = useState(false)
  return <><button type="button" className="link small" disabled={busy} onClick={() => (a.repeat ? setAsk(true) : void run(x => cancelActivity(x, a.id, user.id), () => cancelActivityOnServer(a.id), 'Cancelled.'))} data-testid={testid}><XCircle size={13} /> {tx('Cancel')}</button>
    {ask && <CancelRepeating a={a} onClose={() => setAsk(false)} />}</>
}
export function CancelRepeating({ a, onClose }: { a: Activity; onClose: () => void }) {
  const { user, busy } = useApp(), run = useRun()
  const go = (skip: boolean) => void run(x => cancelActivity(x, a.id, user.id, skip), () => cancelActivityOnServer(a.id, skip), skip ? 'This date is skipped.' : 'Cancelled.').then(onClose)
  return <Modal ask title={tf('Cancel {no}: {subject}', { no: a.no, subject: a.subject })} onClose={onClose} testid="act-cancel-ask" actions={<>
    <Btn onClick={onClose}>Keep it</Btn><Btn icon={<RepeatIcon size={15} />} disabled={busy} onClick={() => go(true)} data-testid="act-skip-one">Skip this date only</Btn>
    <Btn variant="danger" disabled={busy} onClick={() => go(false)} data-testid="act-cancel-all">Stop repeating</Btn></>}>
    <p>{tx('This activity repeats. Skip only this date and keep the next one, or stop it altogether?')}</p></Modal>
}

/** The activity timeline on a lead, deal or customer: open follow-ups first, then what has happened. */
/** closed: the record takes no new follow-ups (a converted lead: they go on its customer or deal). */
export function ActivityPanel({ kind, id, closed }: { kind: RelatedKind; id: string; closed?: boolean }) {
  const { idx, openDrawer, can } = useApp()
  const d = idx.data
  const list = activitiesFor(d, kind, id)
  const [closing, setClosing] = useState<string | null>(null)
  const edit = can('crm', 'create')
  return (
    <Section title={tf('Activities · {n} open', { n: list.filter(a => a.status === 'Open').length })} actions={edit && !closed ? <>
      <Btn size="sm" icon={<ListTodo size={14} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Task', related: { kind, id } })} data-testid="ap-task">Task</Btn>
      <Btn size="sm" icon={<Phone size={14} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Call', related: { kind, id } })} data-testid="ap-call">Call</Btn>
      <Btn size="sm" icon={<Users size={14} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Meeting', related: { kind, id } })} data-testid="ap-meeting">Meeting</Btn>
      <Btn size="sm" icon={<MapPin size={14} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Visit', related: { kind, id } })} data-testid="ap-visit">Visit</Btn>
      <Btn size="sm" icon={<Mail size={14} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Email', related: { kind, id } })} data-testid="ap-email">Email</Btn></> : undefined}>
      {!list.length ? <p className="muted small">{tx('No tasks, calls or meetings yet. Add the next follow-up so it has a date and an owner.')}</p> : (
        <ul className="act-list" data-testid={`ap-list-${kind}`}>
          {list.map(a => { const b = activityBucket(a); return <li key={a.id} className={cx('act-item', a.status !== 'Open' && 'act-closed')}>
            <span className="act-ico" aria-hidden>{typeIcon(a.type)}</span>
            <div className="act-body">
              <div><b>{a.subject}</b> <Badge tone={bucketTone(b)}>{b}</Badge>{a.priority === 'High' && a.status === 'Open' && <> <Badge tone="red">High</Badge></>}</div>
              <div className="muted small">{a.type}{a.direction ? ` · ${a.direction.toLowerCase()}` : ''} · {fmtDate(a.status === 'Done' ? a.doneOn ?? a.due : a.due)}{a.time ? ` ${a.time}` : ''} · {a.owner}{a.minutes ? ` · ${a.minutes} min` : ''}{a.location ? ` · ${a.location}` : ''}{a.repeat && a.status === 'Open' ? ` · ${tx('repeats')} ${tx(a.repeat).toLowerCase()}` : ''}{kind === 'customer' && a.related.kind !== 'customer' ? ` · ${relatedLabel(d, a.related)}` : ''}</div>
              {a.outcome && <div className="small">→ {a.outcome}</div>}
              {a.notes && <RichView className="muted small" text={a.notes} />}
              {closing === a.id && <ActivityDone a={a} onDone={() => setClosing(null)} />}
            </div>
            {a.status === 'Open' && edit && closing !== a.id && <span className="rem-acts">
              <button className="link small" onClick={() => setClosing(a.id)} data-testid={`ap-done-${a.no}`}><CheckCircle2 size={13} /> {tx('Done')}</button>
              <button className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'activity-new', id: a.id })}>{tx('Edit')}</button>
              <ActivityCancel a={a} testid={`ap-cancel-${a.no}`} /></span>}
          </li> })}
        </ul>)}
    </Section>
  )
}
