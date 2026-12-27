import { useBranchName } from '../components/CrmFields'
import { SlideBar } from '../components/Slide'
import { listComma, plainAttr, t, tAs, tCount, tf, tStatus, tAttr } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { BarChart3, Contact as ContactIcon, Megaphone, MailCheck, TrendingUp, Users, Wallet, Plus, Search, Target, UserPlus, CalendarClock, ListChecks, FileUp, ListTodo, CheckCircle2, Pencil, XCircle } from 'lucide-react'
import { activityById, actsOn, leadById } from '../lib/crmIndex'
import { ACTIVITY_TYPES, CRM_OWNERS, LEAD_SOURCES, LOST_REASONS, activities, activityBucket, cancelActivity, crmSummary, leads, relatedLabel, saveActivity, type Activity, type ActivityType, type LeadStatus } from '../lib/crm'
import { ActivityDone, CancelRepeating, bucketTone, gradeTone, leadTone } from '../drawers/Crm'
import { leadScore } from '../lib/crmplus'
import { dealValue } from '../lib/engine'
import { boardStages, stageProb, stageShown, stageWord, ownerWord } from '../lib/stages'
import { DeleteRecord } from '../components/DeleteRecord'
import { useApp } from '../lib/store'
import { useRun } from '../lib/useRun'
import { contactOnServer, contactStepOnServer, campaignStepOnServer, activityOnServer, cancelActivityOnServer, quoteDeclinesOnServer } from '../lib/server'
import { addContact, audience, campaignResults, campaignStatus, campaigns, contacts, CAMPAIGN_KEY, logTouch, makePrimary, partyOf, recordSpend, sendCampaign, setOptIn, type Campaign, type Contact } from '../lib/crm'
import { CrmCalendar } from '../components/CrmCalendar'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Modal } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { ContactEdit, ContactFields } from '../components/ContactFields'
import { CampaignSend } from './crm/CampaignSend'
import { campaignTrace } from '../lib/crmReports'
import { CampaignFields, blankCampaign, draftOfCampaign, goesOut, useSaveCampaign, type CampaignDraft } from '../components/CampaignFields'
import { LeadBulkBar } from '../drawers/CrmLeads'
import { HandOver, useMayHandOver } from '../drawers/CrmActs'
import { SelectBar, useSelection } from '../components/Selection'
import { addDays, fmtAED, fmtDate, today, fmtRange } from '../lib/util'
import { ss } from '../lib/tenants'
import { useStartTab } from '../lib/startTab'

/** CRM › Contacts: the people at each customer and supplier. */
export function ContactsPage() {
  const { idx, user, busy, can, openDrawer, server } = useApp()
  const run = useRun()
  const d = idx.data
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<'all' | 'customer' | 'supplier'>('all')
  const [add, setAdd] = useState(false)
  const [f, setF] = useState<Omit<Contact, 'id'>>({ name: '', partyType: 'customer', partyId: d.customers[0]?.id ?? '', role: '', email: '', phone: '', optIn: false })
  const [touch, setTouch] = useState<{ id: string; note: string } | null>(null)
  const [fix, setFix] = useState<Contact | null>(null)
  const canEdit = can('crm', 'create')
  const rows = contacts(d).filter(c => kind === 'all' || c.partyType === kind).filter(c => !q.trim() || `${c.name} ${c.role} ${c.email} ${partyOf(d, c)?.name}`.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div>
      <PageHeader title="Contacts" subtitle={<span className="muted">The people you deal with at each customer and supplier: who they are, how to reach them, the last time you spoke, and whether they agreed to receive marketing.</span>}
        actions={canEdit ? <Btn variant="primary" onClick={() => setAdd(!add)} data-testid="con-new">New contact</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<ContactIcon size={18} />} label="Contacts" value={String(contacts(d).length)} sub={tf('{n} at customers', { n: contacts(d).filter(c => c.partyType === 'customer').length })} />
        <Kpi icon={<MailCheck size={18} />} label="Agreed to marketing" value={String(contacts(d).filter(c => c.optIn).length)} sub="can receive campaigns" />
        <Kpi icon={<Users size={18} />} label="Customers with no contact" value={String(d.customers.filter(c => !c.internal && c.id !== 'c-walkin' && !contacts(d).some(x => x.partyId === c.id)).length)} sub="add one so nobody is lost" />
        <Kpi icon={<TrendingUp size={18} />} label="Not contacted in 60 days" value={String(contacts(d).filter(c => c.partyType === 'customer' && (!c.lastContact || c.lastContact < addDays(today(), -60))).length)} sub="customer contacts" tone="amber" />
      </div>
      {add && <Section title="New contact">
        <ContactFields f={f} setF={setF} />
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => void run(dd => addContact(dd, f, user.id), () => contactOnServer(f), 'Contact added.').then(done => { if (done) { setAdd(false); setF({ ...f, name: '', role: '', email: '', phone: '', primary: false, optIn: false }) } })} data-testid="con-save">Save contact</Btn><Btn onClick={() => setAdd(false)}>Cancel</Btn></div>
      </Section>}
      {touch && <div className="inline-form" data-testid="con-touch">
        <input value={touch.note} onChange={e => setTouch({ ...touch, note: e.target.value })} placeholder={tAttr('What did you talk about?')} aria-label={tAttr('Note')} data-testid="con-touch-note" />
        <Btn variant="primary" disabled={busy} onClick={() => void run(dd => logTouch(dd, touch.id, touch.note, user.id), () => contactStepOnServer(touch.id, 'touch', { note: touch.note }), 'Saved.').then(done => { if (done) setTouch(null) })} data-testid="con-touch-save">Save</Btn><Btn onClick={() => setTouch(null)}>Cancel</Btn>
      </div>}
      <div className="toolbar slim">
        <div className="seg" role="tablist">{(['all', 'customer', 'supplier'] as const).map(o => <button key={o} role="tab" aria-selected={kind === o} className={kind === o ? 'on' : ''} onClick={() => setKind(o)}>{t(o === 'all' ? 'All' : o === 'customer' ? 'Customers' : 'Suppliers')}</button>)}</div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Filter by name, company, job or email')} aria-label={tAttr('Filter contacts')} data-testid="con-filter" />
      </div>
      <div className="card table-card" data-testid="con-list"><DataTable cols={[
        { key: 'name', label: 'Name', render: r => <span>{String(r.name)}{r.primary ? <> <Badge tone="teal">{t('Main')}</Badge></> : null}</span> },
        { key: 'company', label: 'Company' }, { key: 'role', label: 'Job title' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' },
        { key: 'optIn', label: 'Marketing', render: r => canEdit ? <label className="check small"><input type="checkbox" checked={!!r.optIn} onChange={e => { const on = e.target.checked; void run(dd => setOptIn(dd, String(r._id), on, user.id), () => contactStepOnServer(String(r._id), 'opt-in', { on })) }} aria-label={plainAttr(tf('Marketing for {name}', { name: String(r.name) }))} data-testid={`con-opt-${r._id}`} /> {t(r.optIn ? 'Yes' : 'No')}{r.why ? <span className="muted" data-testid={`con-why-${r._id}`}> · {String(r.why)}</span> : null}</label> : <span>{t(r.optIn ? 'Yes' : 'No')}{r.why ? <span className="muted small"> · {String(r.why)}</span> : null}</span> },
        { key: 'last', label: 'Last contact', type: 'date' },
        { key: 'act', label: '', noSort: true, noCsv: true, render: r => <span className="rem-acts">
          {canEdit && <button className="btn btn-sm btn-edit" onClick={() => setFix(contacts(d).find(c => c.id === r._id) ?? null)} data-testid={`con-edit-${r._id}`}>{t('Edit')}</button>}
          {canEdit && <button className="link small" onClick={() => setTouch({ id: String(r._id), note: '' })} data-testid={`con-log-${r._id}`}>{t('Log a call')}</button>}
          {canEdit && !r.primary && <button className="link small" onClick={() => void run(dd => makePrimary(dd, String(r._id), user.id), () => contactStepOnServer(String(r._id), 'primary'), 'Main contact changed.')} data-testid={`con-main-${r._id}`}>{t('Make main')}</button>}
          <button className="link small" onClick={() => openDrawer({ kind: 'party', type: r.pt === 'customer' ? 'customers' : 'suppliers', id: String(r.pid) })}>{t('Company')}</button>
          {canEdit && server && !r.primary && <DeleteRecord lazy type="contact" id={String(r._id)} />}</span> },
      ]} rows={rows.map(c => ({ _id: c.id, name: c.name, primary: !!c.primary, company: partyOf(d, c)?.name ?? '', role: c.role, email: c.email, phone: c.phone, optIn: c.optIn, why: c.consentOn ? `${c.optedOut ? t('asked to stop') + ', ' : ''}${t(c.consentHow ?? '')} ${fmtDate(c.consentOn)}` : '', last: c.lastContact, pt: c.partyType, pid: c.partyId }))} empty="No contacts match." /></div>
      {fix && <ContactEdit c={fix} onClose={() => setFix(null)} />}
    </div>
  )
}

/** CRM › Campaigns: what each marketing push cost and what it brought in. */
export function CampaignsPage() {
  const { idx, user, busy, can, server } = useApp()
  const run = useRun()
  const d = idx.data
  const day = today()
  const list = [...campaigns(d)].sort((a, b) => b.start.localeCompare(a.start))
  const [open, setOpen] = useState<string | null>(() => list.find(c => c.id === ss.get(CAMPAIGN_KEY))?.id ?? list.find(c => campaignStatus(c, day) === 'Running')?.id ?? list[0]?.id ?? null)
  useEffect(() => { ss.remove(CAMPAIGN_KEY) }, [])
  const [add, setAdd] = useState(false)
  const [f, setF] = useState(() => blankCampaign()), saveCampaign = useSaveCampaign()
  const [spend, setSpend] = useState(''), [edit, setEdit] = useState<CampaignDraft | null>(null)
  const sel = list.find(c => c.id === open)
  // everything the campaign led to: its leads as well as its enquiries, as the Campaign Return report counts it
  const results = (c: Campaign) => { const r = campaignTrace(d, c), n = r.leads + r.enquiries; return { ...campaignResults(d, c), ...r, roi: c.spent ? r.won / c.spent : null, costPerEnquiry: n ? c.spent / n : null } }
  const res = sel ? results(sel) : null
  const all = list.map(c => ({ c, r: results(c) }))
  const spent = list.reduce((s, c) => s + c.spent, 0), won = all.reduce((s, x) => s + x.r.won, 0)
  const canEdit = can('crm', 'create')
  const tone = (s: string) => (s === 'Running' ? 'green' : s === 'Planned' ? 'blue' : 'neutral') as 'green' | 'blue' | 'neutral'

  return (
    <div>
      <PageHeader title="Campaigns" subtitle={<span className="muted">An exhibition, an email offer or a WhatsApp broadcast. Tag enquiries with the campaign that brought them in, and see the quotations and orders it led to against what it cost.</span>}
        actions={canEdit ? <Btn variant="primary" onClick={() => setAdd(!add)} data-testid="cmp-new">New campaign</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Megaphone size={18} />} label="Running" value={String(list.filter(c => campaignStatus(c, day) === 'Running').length)} sub={tf('{n} planned', { n: list.filter(c => campaignStatus(c, day) === 'Planned').length })} />
        <Kpi icon={<Wallet size={18} />} label="Spent" value={fmtAED(spent)} sub={tf('of {amt} budget', { amt: fmtAED(list.reduce((s, c) => s + c.budget, 0)) })} />
        <Kpi icon={<Users size={18} />} label="Enquiries from campaigns" value={String(all.reduce((s, x) => s + x.r.enquiries + x.r.leads, 0))} sub={tf('{n} became orders', { n: all.reduce((s, x) => s + x.r.orders, 0) })} />
        <Kpi icon={<TrendingUp size={18} />} label="Orders won" value={fmtAED(won)} sub={spent ? tf('{x} × what was spent', { x: (won / spent).toFixed(1) }) : 'nothing spent yet'} tone="green" testid="cmp-won" />
      </div>

      {add && <Section title="New campaign">
        <CampaignFields f={f} setF={setF} />
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => void saveCampaign(f).then(id => { if (id) { setAdd(false); setOpen(id) } })} data-testid="cmp-save">Create campaign</Btn><Btn onClick={() => setAdd(false)}>Cancel</Btn></div>
      </Section>}

      {sel && res && <Section del={{ type: 'campaign', id: sel.id, onDeleted: () => setOpen('') }} edit={canEdit && server && <Btn icon={<Pencil size={15} />} disabled={busy} onClick={() => setEdit(draftOfCampaign(sel))} data-testid="cmp-edit">Edit</Btn>} title={<>{sel.name} <Badge tone={tone(campaignStatus(sel, day))}>{tAs(campaignStatus(sel, day), 'campaign')}</Badge></>}>
        <div data-testid="cmp-detail">
          <p className="small muted">{sel.no} · {t(sel.channel)} · {fmtRange(sel.start, sel.end)} · {tf('audience: {who}', { who: sel.stages.length ? sel.stages.map(x => t(x)).join(listComma()) : t('all stages') })}{sel.cities.length ? ` ${tf('in {cities}', { cities: sel.cities.join(listComma()) })}` : ''}{sel.sentOn && sel.reached != null && !server ? ` · ${tf('sent {date} to {n} contacts', { date: fmtDate(sel.sentOn), n: sel.reached })}` : ''}</p>
          {sel.subject && <p className="small"><b>{sel.subject}</b></p>}
          {sel.message && <p className="cmp-msg">“{sel.message}”</p>}
          {server && goesOut(sel.channel) && <CampaignSend c={sel} />}
          <div className="cmp-funnel" data-testid="cmp-funnel">
            {([...(server && goesOut(sel.channel) ? [] : [['Reached', sel.reached ?? (goesOut(sel.channel) ? 0 : '—')]]), ['Leads', res.leads], ['Enquiries', res.enquiries], ['Quotations', res.quotes], ['Orders', res.orders], ['Won', fmtAED(res.won)], ['Spent', tf('{a} of {b}', { a: fmtAED(sel.spent), b: fmtAED(sel.budget) })], ['Return', res.roi === null ? '—' : `${res.roi.toFixed(1)} ×`], ['Cost per enquiry', res.costPerEnquiry === null ? '—' : fmtAED(res.costPerEnquiry)]] as [string, string | number][]).map(([k, v]) => <div key={k}><small>{t(k)}</small><b>{v}</b></div>)}
          </div>
          {canEdit && <div className="inline-form">
            {!server && goesOut(sel.channel) && !sel.sentOn && <Btn variant="primary" disabled={busy} onClick={() => void run(dd => sendCampaign(dd, sel.id, user.id), () => Promise.reject(new Error('')), () => `Sent to ${audience(d, sel).length} contacts. (In the demo nothing leaves the browser.)`)} data-testid="cmp-send">{tf('Send to {n} contacts', { n: audience(d, sel).length })}</Btn>}
            <label className="tf"><span>{t('Add spend (AED)')}</span><input value={spend} onChange={e => setSpend(e.target.value)} inputMode="decimal" data-testid="cmp-spend" /></label>
            <Btn disabled={busy} onClick={() => void run(dd => recordSpend(dd, sel.id, Number(spend), user.id), () => campaignStepOnServer(sel.id, 'spend', { amount: Number(spend) }), 'Spend recorded.').then(done => { if (done) setSpend('') })} data-testid="cmp-spend-save">Record spend</Btn>
          </div>}
          <DataTable compact cols={[
            { key: 'no', label: 'Enquiry' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'cust', label: 'Customer' }, { key: 'subject', label: 'Asked for' }, { key: 'status', label: 'Status', render: r => tStatus(String(r.status)) },
          ]} rows={d.enquiries.filter(e => e.campaignId === sel.id).map(e => ({ _id: e.id, no: e.no, date: e.date, cust: d.customers.find(c => c.id === e.customerId)?.name ?? '', subject: e.subject, status: e.status }))} empty="No enquiries tagged with this campaign yet. Choose it under From campaign when you record an enquiry." />
        </div>
      </Section>}

      {edit && <Modal entry wide title={tf('Edit {name}', { name: edit.name })} onClose={() => setEdit(null)} testid="cmp-edit-pop" actions={<><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn variant="primary" disabled={busy} onClick={() => void saveCampaign(edit).then(id => { if (id) setEdit(null) })} data-testid="cmp-edit-save">Save</Btn></>}>
        {sel?.sentOn && <p className="small muted">{t('It has been sent, so its message and who it went to stay as they were.')}</p>}
        <CampaignFields f={edit} setF={setEdit} sent={!!sel?.sentOn} /></Modal>}

      <Section title="All campaigns">
        <div data-testid="cmp-list"><DataTable compact cols={[
          { key: 'name', label: 'Campaign' }, { key: 'channel', label: 'Channel', render: r => t(String(r.channel)) }, { key: 'start', label: 'Starts', type: 'date' }, { key: 'end', label: 'Ends', type: 'date' },
          { key: 'spent', label: 'Spent', type: 'aed', total: true }, { key: 'enq', label: 'Enquiries', type: 'num', total: true }, { key: 'won', label: 'Won', type: 'aed', total: true },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{tAs(String(r.status), 'campaign')}</Badge> },
        ]} rows={all.map(({ c, r }) => ({ _id: c.id, name: c.name, channel: c.channel, start: c.start, end: c.end, spent: c.spent, enq: r.enquiries, won: r.won, status: campaignStatus(c, day) }))} onRowClick={r => setOpen(String(r._id))} empty="No campaigns yet." /></div>
      </Section>
    </div>
  )
}

/* =================== Leads =================== */
const LEAD_TABS = ['Open', 'New', 'Contacted', 'Qualified', 'Converted', 'Unqualified', 'All'] as const
export function LeadsPage() {
  const { idx, openDrawer, server, can } = useApp()
  const d = idx.data
  const branchName = useBranchName(), multi = server && d.branches.length > 1
  const [owner, setOwner] = useState('all')
  const [source, setSource] = useState('all')
  const [q, setQ] = useState('')
  const s = crmSummary(d)
  const isOpen = (st: string) => st === 'New' || st === 'Contacted' || st === 'Qualified'
  const inTab = (tb: string, st: string) => tb === 'All' || (tb === 'Open' ? isOpen(st) : st === tb)
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [tab, setTab] = useStartTab<'Open' | LeadStatus | 'All'>('Open', LEAD_TABS, tb => leads(d).filter(l => inTab(tb, l.status)).length)
  const canEdit = can('crm', 'create'), [selMode, setSelMode] = useState(false), sel = useSelection(id => !!leadById(d, id))
  const rows = useMemo(() => leads(d).filter(l => inTab(tab, l.status) && (owner === 'all' || l.owner === owner) && (source === 'all' || l.source === source)
    && (!q.trim() || `${l.no} ${l.name} ${l.company} ${l.email} ${l.phone} ${l.city}`.toLowerCase().includes(q.trim().toLowerCase())))
    .slice().reverse().map(l => { const next = actsOn(d, 'lead', l.id).filter(a => a.status === 'Open').sort((a, b) => a.due.localeCompare(b.due))[0]
      const sc = leadScore(d, l)
      return { _id: l.id, no: l.no, score: sc.score, grade: sc.grade, name: l.name, company: l.company, city: l.city, source: l.source, rating: l.rating, owner: l.owner, branch: branchName(l.branchId), value: l.estValue, status: l.status, created: l.created, last: l.lastActivity ?? '', next: next ? `${tAs(next.type, 'activity')}: ${next.subject}` : '', nextDue: next?.due ?? '', overdue: next ? next.due < today() : false } }), [d, tab, owner, source, q, branchName(null)]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <PageHeader title="Leads" subtitle={<span className="muted">People who may buy, kept apart from customers until they are qualified. Work each one with calls, meetings and tasks, then convert it into a customer, a contact and a deal in one step.</span>}
        actions={<><Btn perm={['crm', 'create']} icon={<FileUp size={16} />} onClick={() => openDrawer({ kind: 'lead-import' })} data-testid="lead-import">Import</Btn>
          <Btn perm={['crm', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'lead-new' })} data-testid="lead-new">New lead</Btn></>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Target size={18} />} label="Open leads" value={String(s.openLeads)} sub={tf('{n} rated hot', { n: s.hotLeads })} testid="kpi-open-leads" />
        <Kpi icon={<UserPlus size={18} />} label="New this month" value={String(s.newThisMonth)} sub={tf('{n} converted this month', { n: s.convertedThisMonth })} />
        <Kpi icon={<TrendingUp size={18} />} label="Conversion rate" value={`${Math.round(s.conversionRate * 100)}%`} sub="of leads decided (converted or not qualified)" />
        <Kpi icon={<CalendarClock size={18} />} label="Follow-ups overdue" value={String(s.overdue)} sub={tf('{n} due today', { n: s.dueToday })} tone={s.overdue ? 'amber' : 'teal'} onClick={() => openDrawer({ kind: 'activity-new' })} />
      </div>
      <SlideBar testid="leads-bar"><div className="toolbar slim">
        <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Filter by name, company, email or phone')} aria-label={tAttr('Filter leads')} data-testid="lead-filter" /></label>
        <div className="seg" role="tablist">{LEAD_TABS.map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)} data-testid={`lead-tab-${o}`}>{tStatus(o === 'Unqualified' ? 'Not qualified' : o)}</button>)}</div>
        <label className="tf inline"><span>{t('Owner')}</span><select value={owner} onChange={e => setOwner(e.target.value)}><option value="all">{t('Everyone')}</option>{CRM_OWNERS(d).map(o => <option key={o}>{o}</option>)}</select></label>
        <label className="tf inline"><span>{t('Source')}</span><select value={source} onChange={e => setSource(e.target.value)}><option value="all">{t('All')}</option>{LEAD_SOURCES.map(o => <option key={o} value={o}>{t(o)}</option>)}</select></label>
        <span className="chips-count">{tCount(rows.length, 'lead', 'leads')}</span>
        {canEdit && rows.length > 0 && <Btn size="sm" icon={<ListChecks size={15} />} aria-pressed={selMode} onClick={() => { if (selMode) sel.clear(); setSelMode(m => !m) }} title="Tick several leads to change their owner, status or campaign together" data-testid="lead-select">{selMode ? 'Done selecting' : 'Select'}</Btn>}
      </div></SlideBar>
      {selMode && <LeadBulkBar sel={sel} rows={rows.filter(r => r.status !== 'Converted')} />}
      <div className="card table-card" data-testid="lead-list"><DataTable rows={rows} select={selMode ? sel : undefined} selectable={r => r.status !== 'Converted'} onRowClick={r => openDrawer({ kind: 'lead', id: String(r._id) })} rowName={r => String(r.no)}
        empty={<span>{t('No leads here. Add one with New lead.')}</span>}
        cols={[{ key: 'no', label: 'Lead' }, { key: 'name', label: 'Name' }, { key: 'company', label: 'Company' }, { key: 'city', label: 'City' }, { key: 'source', label: 'Source', render: r => t(String(r.source)) },
          { key: 'rating', label: 'Rating', render: r => <Badge tone={r.rating === 'Hot' ? 'red' : r.rating === 'Warm' ? 'amber' : 'blue'}>{t(String(r.rating))}</Badge> },
          { key: 'score', label: 'Score', type: 'num', render: r => <Badge tone={gradeTone(String(r.grade))}>{String(r.score)} · {String(r.grade)}</Badge> },
          { key: 'value', label: 'Est. value', type: 'aed', total: true }, { key: 'owner', label: 'Owner', render: r => ownerWord(String(r.owner)) }, ...(multi ? [{ key: 'branch', label: 'Branch' }] : []),
          { key: 'next', label: 'Next follow-up', render: r => r.next ? <span className={r.overdue ? 'neg' : ''}>{String(r.next)} · {fmtDate(String(r.nextDue))}</span> : <span className="muted">{t('None booked')}</span> },
          { key: 'status', label: 'Status', render: r => <Badge tone={leadTone(String(r.status))}>{r.status === 'Unqualified' ? 'Not qualified' : String(r.status)}</Badge> }]} /></div>
    </div>
  )
}

/* =================== Activities =================== */
const isOpenRow = (r: Row) => r.bucket !== 'Done' && r.bucket !== 'Cancelled'
const ACT_TABS = ['Open', 'Overdue', 'Today', 'Upcoming', 'Done', 'All'] as const
export function ActivitiesPage() {
  const { idx, openDrawer, user, can, server } = useApp()
  const run = useRun()
  const d = idx.data
  const branchName = useBranchName(), multi = server && d.branches.length > 1
  const [type, setType] = useState<'all' | ActivityType>('all')
  const [owner, setOwner] = useState('all')
  const [closing, setClosing] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)
  const mayHand = useMayHandOver(), [handing, setHanding] = useState<string[] | null>(null), [selMode, setSelMode] = useState(false), sel = useSelection(id => activityById(d, id)?.status === 'Open')
  const [view, setViewState] = useState<'list' | 'calendar'>(() => (localStorage.getItem('profix.activities.view') === 'calendar' ? 'calendar' : 'list'))
  const setView = (v: 'list' | 'calendar') => { localStorage.setItem('profix.activities.view', v); setViewState(v) }
  const s = crmSummary(d)
  const inTab = (tb: string, a: Activity) => tb === 'All' || (tb === 'Open' ? a.status === 'Open' : activityBucket(a) === tb)
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [tab, setTab] = useStartTab<(typeof ACT_TABS)[number]>('Open', ACT_TABS, tb => activities(d).filter(a => inTab(tb, a)).length)
  const picked = useMemo(() => activities(d).filter(a => (type === 'all' || a.type === type) && (owner === 'all' || a.owner === owner)), [d, type, owner])
  const list = useMemo(() => picked.filter(a => inTab(tab, a))
    .sort((a, b) => a.status === 'Open' ? a.due.localeCompare(b.due) : (b.doneOn ?? b.due).localeCompare(a.doneOn ?? a.due)), [picked, tab]) // eslint-disable-line react-hooks/exhaustive-deps
  const actRows = useMemo(() => list.map(a => ({ _id: a.id, no: a.no, type: a.type, subject: a.subject, about: relatedLabel(d, a.related), aboutKind: a.related.kind, due: a.status === 'Done' ? a.doneOn ?? a.due : a.due, time: a.time ?? '', owner: a.owner, branch: branchName(a.branchId), priority: a.priority, bucket: activityBucket(a), outcome: a.outcome ?? '' })), [d, list, branchName(null)]) // eslint-disable-line react-hooks/exhaustive-deps
  const openRel = (a: Activity) => a.related.kind === 'lead' ? openDrawer({ kind: 'lead', id: a.related.id }) : a.related.kind === 'deal' ? openDrawer({ kind: 'deal', id: a.related.id }) : openDrawer({ kind: 'party', type: 'customers', id: a.related.id })
  const cancellingA = activities(d).find(a => a.id === cancelling)
  // dropped on another day of the calendar: the same activity, with its new date
  const move = (a: Activity, due: string, time?: string) => void run(x => { saveActivity(x, { ...a, due, time: time ?? a.time }, user.id) }, () => activityOnServer({ ...a, due, time: time ?? a.time }), tf('{no} moved to {date}.', { no: a.no, date: fmtDate(due) }))
  const closingA = activities(d).find(a => a.id === closing)
  return (
    <div>
      <PageHeader title="Activities" subtitle={<span className="muted">Tasks, calls, meetings, visits and emails for leads, customers and deals. Overdue follow-ups come first. Mark one done with its outcome and book the next step in the same go.</span>}
        actions={<>{ACTIVITY_TYPES.map(t => <Btn key={t} perm={['crm', 'create']} variant={t === 'Task' ? 'primary' : 'default'} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'activity-new', type: t })} data-testid={`act-new-${t}`}>{t === 'Task' ? 'New task' : t === 'Call' ? 'Log or schedule call' : t === 'Meeting' ? 'New meeting' : t === 'Visit' ? 'New visit' : 'New email'}</Btn>)}</>} />
      <div className="kpis kpis-4">
        <Kpi icon={<CalendarClock size={18} />} label="Overdue" value={String(s.overdue)} sub="past their due date" tone={s.overdue ? 'red' : 'teal'} onClick={() => setTab('Overdue')} testid="kpi-act-overdue" />
        <Kpi icon={<ListTodo size={18} />} label="Due today" value={String(s.dueToday)} sub="tasks, calls and meetings" onClick={() => setTab('Today')} />
        <Kpi icon={<CalendarClock size={18} />} label="Next 7 days" value={String(s.upcoming7)} sub="booked" onClick={() => setTab('Upcoming')} />
        <Kpi icon={<CheckCircle2 size={18} />} label="Done in 30 days" value={String(activities(d).filter(a => a.status === 'Done' && (a.doneOn ?? '') >= addDays(today(), -30)).length)} sub={tf('{n} calls', { n: activities(d).filter(a => a.type === 'Call' && a.status === 'Done' && (a.doneOn ?? '') >= addDays(today(), -30)).length })} onClick={() => setTab('Done')} />
      </div>
      {closingA && <Section title={tf('Complete {no}: {subject}', { no: closingA.no, subject: closingA.subject })}><ActivityDone a={closingA} onDone={() => setClosing(null)} /></Section>}
      <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={t('View')}><button role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')} data-testid="act-view-list">{t('List')}</button><button role="tab" aria-selected={view === 'calendar'} className={view === 'calendar' ? 'on' : ''} onClick={() => setView('calendar')} data-testid="act-view-calendar">{t('Calendar')}</button></div>
        {view === 'list' && <div className="seg" role="tablist">{ACT_TABS.map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)} data-testid={`act-tab-${o}`}>{tStatus(o)}</button>)}</div>}
        <label className="tf inline"><span>{t('Type')}</span><select value={type} onChange={e => setType(e.target.value as ActivityType | 'all')} data-testid="act-type-filter"><option value="all">{t('All')}</option>{ACTIVITY_TYPES.map(x => <option key={x} value={x}>{tAs(x, 'activity')}</option>)}</select></label>
        <label className="tf inline"><span>{t('Owner')}</span><select value={owner} onChange={e => setOwner(e.target.value)}><option value="all">{t('Everyone')}</option>{CRM_OWNERS(d).map(o => <option key={o}>{o}</option>)}</select></label>
        <span className="chips-count">{tCount(view === 'list' ? list.length : picked.filter(a => a.status !== 'Cancelled').length, 'activity', 'activities')}</span>
        {mayHand && view === 'list' && actRows.some(isOpenRow) && <Btn size="sm" icon={<ListChecks size={15} />} aria-pressed={selMode} onClick={() => { if (selMode) sel.clear(); setSelMode(m => !m) }} title={t('Tick several activities to give them to someone else together')} data-testid="act-select">{selMode ? 'Done selecting' : 'Select'}</Btn>}
      </div>
      {selMode && view === 'list' && <SelectBar sel={sel} shown={actRows.filter(isOpenRow)} matching={actRows.filter(isOpenRow)} noun={['activity', 'activities']}><Btn size="sm" onClick={() => setHanding(actRows.filter(r => sel.has(r._id)).map(r => r._id))} data-testid="act-hand-over">Hand over</Btn></SelectBar>}
      {handing && <HandOver list={handing.map(id => activityById(d, id)).filter(a => !!a)} onClose={done => { setHanding(null); if (done) sel.setMany(done, false) }} />}
      {cancellingA && <CancelRepeating a={cancellingA} onClose={() => setCancelling(null)} />}
      {view === 'calendar' && <CrmCalendar list={picked} canEdit={can('crm', 'create')} onNew={(due, time) => openDrawer({ kind: 'activity-new', type: time ? 'Meeting' : 'Task', due, time })}
        onOpen={a => (a.status === 'Open' && can('crm', 'create') ? openDrawer({ kind: 'activity-new', id: a.id }) : openRel(a))} onMove={move} />}
      {view === 'list' && <div className="card table-card" data-testid="act-list"><DataTable rows={actRows} select={selMode ? sel : undefined} selectable={isOpenRow}
        rowName={r => String(r.no)} onRowClick={r => { const a = activityById(d, String(r._id)); if (a) openRel(a) }}
        rowActions={can('crm', 'create') ? [{ label: 'Mark done', icon: <CheckCircle2 size={15} />, onClick: r => setClosing(String(r._id)), show: r => r.bucket !== 'Done' && r.bucket !== 'Cancelled' },
          { label: 'Edit', icon: <Pencil size={15} />, onClick: r => openDrawer({ kind: 'activity-new', id: String(r._id) }), show: isOpenRow },
          ...(mayHand ? [{ label: 'Hand over', icon: <UserPlus size={15} />, onClick: (r: Row) => setHanding([String(r._id)]), show: isOpenRow }] : []),
          { label: 'Cancel', icon: <XCircle size={15} />, onClick: r => { if (activities(d).find(a => a.id === r._id)?.repeat) setCancelling(String(r._id)); else void run(x => cancelActivity(x, String(r._id), user.id), () => cancelActivityOnServer(String(r._id)), 'Cancelled.') }, show: r => r.bucket !== 'Done' && r.bucket !== 'Cancelled' }] : undefined}
        empty={<span>{t('Nothing here. Book the next follow-up with New task.')}</span>}
        cols={[{ key: 'type', label: 'Type', render: r => tAs(String(r.type), 'activity') }, { key: 'subject', label: 'Subject' }, { key: 'about', label: 'About', render: r => <span>{String(r.about)} <span className="muted small">({t(String(r.aboutKind))})</span></span> },
          { key: 'due', label: 'Date', type: 'date' }, { key: 'time', label: 'Time' }, { key: 'owner', label: 'Owner', render: r => ownerWord(String(r.owner)) }, ...(multi ? [{ key: 'branch', label: 'Branch' }] : []), { key: 'priority', label: 'Priority', render: r => t(String(r.priority)) }, { key: 'outcome', label: 'Outcome' },
          { key: 'bucket', label: 'Status', render: r => <Badge tone={bucketTone(String(r.bucket))}>{tStatus(String(r.bucket))}</Badge> }]} /></div>}
    </div>
  )
}

/* =================== CRM reports =================== */
/** 21 Dec (client): quotation lines the customer declined on accepting, by reason, with the lines behind them. */
function DeclinedQuoteLines() {
  const { server, openDrawer, can, refreshTick } = useApp()
  const [data, setData] = useState<Awaited<ReturnType<typeof quoteDeclinesOnServer>> | null>(null)
  const sees = server && (can('sales', 'view') || can('finance', 'view'))
  useEffect(() => { if (!sees) return; let live = true; quoteDeclinesOnServer().then(r => { if (live) setData(r) }, () => { if (live) setData(null) }); return () => { live = false } }, [sees, refreshTick])
  if (!sees || !data) return null
  return <div className="ms-two">
    <Section title="Declined quotation lines by reason">
      <div data-testid="crm-rep-qdecl"><DataTable compact rows={data.byReason.map(x => ({ _id: x.reason, reason: x.reason, lines: x.lines, value: Number(x.value) }))} empty="No quotation lines declined."
        cols={[{ key: 'reason', label: 'Reason' }, { key: 'lines', label: 'Lines', type: 'num', total: true }, { key: 'value', label: 'Value declined', type: 'aed', total: true }]} /></div>
    </Section>
    <Section title="Declined quotation lines">
      <div data-testid="crm-rep-qdecl-lines"><DataTable compact rows={data.rows.map(x => ({ _id: `${x.quotationId}-${x.lineNo}`, qid: x.quotationId, docNo: x.docNo, customer: x.customerName, item: `${x.sku}${x.itemName ? ` · ${x.itemName}` : ''}`, qty: Number(x.qty), value: Number(x.value), reason: x.reason, date: x.date }))}
        onRowClick={r => openDrawer({ kind: 'quote', id: String(r.qid) })} empty="No quotation lines declined."
        cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'docNo', label: 'Quotation' }, { key: 'customer', label: 'Customer' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', type: 'num' }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'reason', label: 'Reason' }]} /></div>
    </Section>
  </div>
}

export function CrmReportsPage() {
  const { idx, navigate } = useApp()
  const d = idx.data
  const s = crmSummary(d)
  const open = d.deals.filter(x => x.stage !== 'Won' && x.stage !== 'Lost')
  const stages = boardStages(d).map(({ key: st, label }) => { const ls = d.deals.filter(x => x.stage === st); const v = ls.reduce((a, x) => a + dealValue(x), 0); return { stage: stageWord(label), deals: ls.length, value: v, weighted: v * stageProb(d, st) } })
  const funnelMax = Math.max(1, ...s.byStatus.map(x => x.leads))
  return (
    <div>
      <PageHeader title="CRM Reports" subtitle={<span className="muted">Where leads come from and how many convert, the pipeline by stage and by salesperson, follow-up discipline and why deals are lost. Click a section to open the list behind it.</span>}
        actions={<Btn icon={<BarChart3 size={16} />} onClick={() => navigate({ module: 'reports', page: 'crm' })} data-testid="crm-all-reports">{t('All CRM reports')}</Btn>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Target size={18} />} label="Open leads" value={String(s.openLeads)} sub={tf('conversion {pct}%', { pct: Math.round(s.conversionRate * 100) })} onClick={() => navigate({ module: 'crm', page: 'leads' })} />
        <Kpi icon={<TrendingUp size={18} />} label="Open pipeline" value={fmtAED(open.reduce((a, x) => a + dealValue(x), 0))} sub={tf('{n} deals · weighted {amt}', { n: open.length, amt: fmtAED(open.reduce((a, x) => a + dealValue(x) * stageProb(d, x.stage), 0)) })} onClick={() => navigate({ module: 'crm', page: 'pipeline' })} />
        <Kpi icon={<CalendarClock size={18} />} label="Closing this month" value={String(s.closingThisMonth.length)} sub={fmtAED(s.closingThisMonth.reduce((a, x) => a + dealValue(x), 0))} />
        <Kpi icon={<ListTodo size={18} />} label="Deals with no follow-up" value={String(s.staleDeals.length)} sub="no activity booked or done in 14 days" tone={s.staleDeals.length ? 'amber' : 'teal'} onClick={() => navigate({ module: 'crm', page: 'activities' })} />
      </div>
      <div className="ms-two">
        <Section title="Leads by source">
          <div data-testid="crm-rep-source"><DataTable compact rows={s.bySource.map(x => ({ _id: x.source, ...x }))} cols={[{ key: 'source', label: 'Source', render: r => t(String(r.source)) }, { key: 'leads', label: 'Leads', type: 'num', total: true }, { key: 'open', label: 'Open', type: 'num', total: true }, { key: 'converted', label: 'Converted', type: 'num', total: true }, { key: 'rate', label: 'Conversion', type: 'pct' }, { key: 'value', label: 'Est. value', type: 'aed', total: true }]} /></div>
        </Section>
        <Section title="Lead funnel">
          <div className="crm-funnel" data-testid="crm-rep-funnel">{s.byStatus.map(x => <div key={x.status} className="cf-row"><span>{t(x.status === 'Unqualified' ? 'Not qualified' : x.status)}</span><span className="cf-bar"><i style={{ width: `${(x.leads / funnelMax) * 100}%` }} /></span><b>{x.leads}</b></div>)}</div>
        </Section>
      </div>
      <div className="ms-two">
        <Section title="Pipeline by stage">
          <div data-testid="crm-rep-stage"><DataTable compact rows={stages.map(x => ({ _id: x.stage, ...x }))} onRowClick={() => navigate({ module: 'crm', page: 'pipeline' })} cols={[{ key: 'stage', label: 'Stage' }, { key: 'deals', label: 'Deals', type: 'num', total: true }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'weighted', label: 'Weighted', type: 'aed', total: true }]} /></div>
        </Section>
        <Section title="Lost deals by reason">
          <div data-testid="crm-rep-lost"><DataTable compact rows={s.lostReasons.map(x => ({ _id: x.reason, ...x }))} empty="No lost deals." cols={[{ key: 'reason', label: 'Reason', render: r => (LOST_REASONS as readonly string[]).includes(String(r.reason)) ? t(String(r.reason)) : String(r.reason) }, { key: 'deals', label: 'Deals', type: 'num', total: true }, { key: 'value', label: 'Value lost', type: 'aed', total: true }]} /></div>
        </Section>
      </div>
      <DeclinedQuoteLines />
      <Section title="By salesperson">
        <div data-testid="crm-rep-owner"><DataTable compact rows={s.byOwner.map(x => ({ _id: x.owner, ...x }))} cols={[{ key: 'owner', label: 'Owner', render: r => ownerWord(String(r.owner)) }, { key: 'leads', label: 'Open leads', type: 'num', total: true }, { key: 'openDeals', label: 'Open deals', type: 'num', total: true }, { key: 'pipeline', label: 'Pipeline', type: 'aed', total: true }, { key: 'won', label: 'Won', type: 'aed', total: true }, { key: 'winRate', label: 'Win rate', type: 'pct' }, { key: 'openActs', label: 'Open activities', type: 'num', total: true }, { key: 'overdue', label: 'Overdue', type: 'num', total: true }, { key: 'done30', label: 'Done, 30 days', type: 'num', total: true }]} /></div>
      </Section>
      {s.staleDeals.length > 0 && <Section title="Open deals with no follow-up">
        <ul className="plain">{s.staleDeals.map(x => <li key={x.id}><b>{x.no}</b> {x.title} · {ownerWord(x.owner)} · {stageShown(d, x.stage)} · {fmtAED(dealValue(x))} · {tf('close {date}', { date: fmtDate(x.expectedClose) })}</li>)}</ul>
      </Section>}
    </div>
  )
}
