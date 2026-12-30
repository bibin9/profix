/* My Work: what one person has to do next, in one place. Overdue and today first, each marked done where it stands, then
 * the week ahead, leads with nobody following up, deals gone quiet, and quotations still waiting for an answer. */
import { WorkSuggestions } from '../components/Suggestions'
import { useState } from 'react'
import { CalendarClock, CheckCircle2, Pencil, Plus, TrendingUp, UserPlus } from 'lucide-react'
import { ActivityCancel, ActivityDone, typeIcon } from '../drawers/Crm'
import { HandOver, useMayHandOver } from '../drawers/CrmActs'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { RichView } from '../components/RichText'
import { Badge, Btn, PageHeader, Section } from '../components/ui'
import { isOwn, relatedLabel, type Activity } from '../lib/crm'
import { chaseWhy, myWork } from '../lib/myWork'
import { dealValue } from '../lib/engine'
import { t, tCount, tf } from '../lib/i18n'
import { stageLabel } from '../lib/stages'
import { useApp } from '../lib/store'
import { cx, fmtDate, today } from '../lib/util'

export function MyWorkPage() {
  const { idx, user, server, openDrawer, can } = useApp()
  const d = idx.data, setup = d.crmSetup
  const [who, setWho] = useState('')
  // a manager may look at a colleague's work; someone who sees only their own records has nobody to pick
  const people = server && setup && setup.scope !== 'own' ? setup.people.filter(p => p.id !== user.id) : []
  const person = people.find(p => p.id === who) ?? user
  const w = myWork(d, person)
  const seesQuotes = can('sales', 'view')
  const name = (id: string) => d.customers.find(c => c.id === id)?.name ?? id
  return <div>
    <PageHeader title="My Work" subtitle={<span className="muted">{t('What to do next: follow-ups due, leads and deals that need one, and quotations waiting for an answer.')}</span>}
      actions={<><Btn perm={['crm', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'activity-new', type: 'Task' })} data-testid="mw-new">New task</Btn></>} />
    {people.length > 0 && <div className="toolbar slim"><label className="tf inline"><span>{t('Work of')}</span><select value={who} onChange={e => setWho(e.target.value)} data-testid="mw-who"><option value="">{`${user.name} (${t('me')})`}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>}
    <div className="kpis kpis-4">
      <Kpi icon={<CalendarClock size={18} />} label="Overdue" value={String(w.overdue.length)} sub={t('past their due date')} tone={w.overdue.length ? 'red' : 'teal'} testid="mw-kpi-overdue" />
      <Kpi icon={<CheckCircle2 size={18} />} label="Due today" value={String(w.today.length)} sub={tCount(w.week.length, 'more this week', 'more this week')} />
      <Kpi icon={<UserPlus size={18} />} label="Leads to contact" value={String(w.leads.length)} sub={t('nothing booked')} tone={w.leads.length ? 'amber' : 'teal'} />
      <Kpi icon={<TrendingUp size={18} />} label="Deals to chase" value={String(w.deals.length)} sub={t('late, quiet or nothing booked')} tone={w.deals.length ? 'amber' : 'teal'} />
    </div>
    <Section title="Overdue and today"><WorkList list={[...w.overdue, ...w.today]} empty={t('Nothing is due. Well done.')} testid="mw-due" /></Section>
    {server && setup?.suggestions && <WorkSuggestions who={person.id} />}
    <Section title="Next 7 days"><WorkList list={w.week} empty={t('Nothing is booked for the next 7 days.')} testid="mw-week" /></Section>
    <div className="ms-two">
      <Section title="Leads with no follow-up"><div data-testid="mw-leads">{!w.leads.length ? <None text="Every open lead has a follow-up booked." /> : <DataTable compact rows={w.leads.map(l => ({ _id: l.id, no: l.no, name: l.name, company: l.company, status: l.status, created: l.created }))} rowName={r => String(r.no)}
        onRowClick={r => openDrawer({ kind: 'lead', id: String(r._id) })}
        rowActions={can('crm', 'create') ? [{ label: 'Book a call', icon: <CalendarClock size={15} />, onClick: r => openDrawer({ kind: 'activity-new', type: 'Call', related: { kind: 'lead', id: String(r._id) } }) }] : undefined}
        cols={[{ key: 'no', label: 'Lead' }, { key: 'name', label: 'Name' }, { key: 'company', label: 'Company' }, { key: 'status', label: 'Status', render: r => <Badge tone="blue">{String(r.status)}</Badge> }, { key: 'created', label: 'Added', type: 'date' }]} />}</div></Section>
      <Section title="Deals to chase"><div data-testid="mw-deals">{!w.deals.length ? <None text="Every open deal is on time and has a next step." /> : <DataTable compact rows={w.deals.map(x => ({ _id: x.id, no: x.no, title: x.title, stage: stageLabel(d, x.stage), value: dealValue(x), why: chaseWhy(d, x).map(y => ('n' in y ? tf(y.text, { n: y.n! }) : t(y.text))).join(', ') }))} rowName={r => String(r.no)}
        onRowClick={r => openDrawer({ kind: 'deal', id: String(r._id) })}
        rowActions={can('crm', 'create') ? [{ label: 'Book a call', icon: <CalendarClock size={15} />, onClick: r => openDrawer({ kind: 'activity-new', type: 'Call', related: { kind: 'deal', id: String(r._id) } }) }] : undefined}
        cols={[{ key: 'no', label: 'Deal' }, { key: 'title', label: 'Title' }, { key: 'stage', label: 'Stage' }, { key: 'value', label: 'Value', type: 'aed' }, { key: 'why', label: 'Why' }]} />}</div></Section>
    </div>
    {seesQuotes && <Section title="Quotations waiting for an answer"><div data-testid="mw-quotes">{!w.quotes.length ? <None text="No quotation is waiting for the customer." /> : <DataTable compact rows={w.quotes.map(q => ({ _id: q.id, no: q.no, customer: name(q.customerId), date: q.date, until: q.validUntil }))} rowName={r => String(r.no)}
      onRowClick={r => openDrawer({ kind: 'quote', id: String(r._id) })}
      cols={[{ key: 'no', label: 'Quotation' }, { key: 'customer', label: 'Customer' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'until', label: 'Valid until', type: 'date', render: r => <span className={cx(String(r.until) < today() && 'neg')}>{fmtDate(String(r.until))}{String(r.until) < today() ? ` · ${t('Expired')}` : ''}</span> }]} />}</div></Section>}
  </div>
}

const None = ({ text }: { text: string }) => <p className="muted small">{t(text)}</p>
function WorkList({ list, empty, testid }: { list: Activity[]; empty: string; testid: string }) {
  const { idx, user, can, openDrawer } = useApp()
  const [closing, setClosing] = useState<string | null>(null)
  const mayHand = useMayHandOver(), [handing, setHanding] = useState<Activity | null>(null)
  if (!list.length) return <p className="muted small" data-testid={testid}>{empty}</p>
  const open = (a: Activity) => openDrawer(a.related.kind === 'lead' ? { kind: 'lead', id: a.related.id } : a.related.kind === 'deal' ? { kind: 'deal', id: a.related.id } : { kind: 'party', type: 'customers', id: a.related.id })
  return <div className="card pad"><ul className="act-list" data-testid={testid}>{list.map(a => <li key={a.id} className="act-item" data-testid={`mw-${a.no}`}>
    <span className="act-ico">{typeIcon(a.type)}</span>
    <div className="act-body">
      <div><b>{a.subject}</b> {a.due < today() && <Badge tone="red">Overdue</Badge>}{a.priority === 'High' && <> <Badge tone="amber">High</Badge></>}</div>
      <div className="muted small">{fmtDate(a.due)}{a.time ? ` · ${a.time}` : ''}{a.location ? ` · ${a.location}` : ''} · <button type="button" className="link small" onClick={() => open(a)}>{relatedLabel(idx.data, a.related)}</button>{isOwn(a, user) ? '' : ` · ${a.owner}`}</div>
      {a.notes && <RichView className="muted small" text={a.notes} />}
      {closing === a.id && <ActivityDone a={a} onDone={() => setClosing(null)} />}
    </div>
    {can('crm', 'create') && closing !== a.id && <span className="rem-acts">
      <button type="button" className="link small" onClick={() => setClosing(a.id)} data-testid={`mw-done-${a.no}`}><CheckCircle2 size={13} /> {t('Done')}</button>
      <button type="button" className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'activity-new', id: a.id })} data-testid={`mw-edit-${a.no}`}><Pencil size={13} /> {t('Edit')}</button>
      {mayHand && <button type="button" className="link small" onClick={() => setHanding(a)} data-testid={`mw-hand-${a.no}`}><UserPlus size={13} /> {t('Hand over')}</button>}
      <ActivityCancel a={a} testid={`mw-cancel-${a.no}`} /></span>}
  </li>)}</ul>{handing && <HandOver list={[handing]} onClose={() => setHanding(null)} />}</div>
}
