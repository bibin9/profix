/* CRM › Complaints (CRM stage 3c): what customers complained about, who handles it and by when. */
import { useEffect, useMemo, useState } from 'react'
import { AlarmClock, CheckCircle2, Inbox, Plus, Star } from 'lucide-react'
import { useApp } from '../../lib/store'
import { t as tr, tCount, tf } from '../../lib/i18n'
import { companyWhen } from '../../lib/when'
import { addDays, today } from '../../lib/util'
import { categoryName, inTime, isLate, isOpenTicket, priorityTone, statusWord, ticketTone, tickets, timeLeft, type Ticket } from '../../lib/tickets'
import { DataTable } from '../../components/DataTable'
import { Kpi } from '../../components/Kpi'
import { useBranchName } from '../../components/CrmFields'
import { Badge, Btn, EmptyState, PageHeader } from '../../components/ui'

const TABS = ['Open', 'Late', 'Waiting', 'To close', 'All'] as const
type Tab = typeof TABS[number]
const inTab = (tab: Tab, t: Ticket, now: number) => tab === 'All' || (tab === 'Open' ? isOpenTicket(t) : tab === 'Late' ? isLate(t, now) : tab === 'Waiting' ? t.status === 'Waiting' : t.status === 'Resolved')
/** The time left is counted again every minute while the screen is open. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(i) }, [])
  return now
}
export function ComplaintsPage() {
  const { idx, server, user, openDrawer } = useApp(), d = idx.data, all = tickets(d), now = useNow(), branchName = useBranchName()
  const [tab, setTab] = useState<Tab>('Open'), [mine, setMine] = useState(false)
  const late = all.filter(t => isLate(t, now)), since = addDays(today(), -30)
  const done = all.filter(t => t.resolvedOn && t.resolvedOn >= since), ok = done.filter(t => inTime(t)).length, rated = all.filter(t => t.rating && t.closedAt && t.closedAt.slice(0, 10) >= since)
  const list = useMemo(() => all.filter(t => inTab(tab, t, now) && (!mine || t.ownerId === user.id)).sort((a, b) => (isOpenTicket(a) !== isOpenTicket(b) ? (isOpenTicket(a) ? -1 : 1) : isOpenTicket(a) ? a.dueAt.localeCompare(b.dueAt) : b.openedAt.localeCompare(a.openedAt))), [all, tab, mine, now, user.id])
  if (!server) return <div><PageHeader title="Complaints" /><EmptyState title="Complaints need the online system" /></div>
  return <div data-testid="tk-page">
    <PageHeader title="Complaints" subtitle={<span className="muted">{tr('What customers complained about, who handles it and by when. The most pressing come first.')}</span>}
      actions={<Btn perm={['crm', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'ticket-new' })} data-testid="tk-new">New complaint</Btn>} />
    <div className="kpis kpis-4">
      <Kpi icon={<Inbox size={18} />} label="Open complaints" value={String(all.filter(isOpenTicket).length)} sub={tr('not resolved yet')} onClick={() => setTab('Open')} testid="tk-kpi-open" />
      <Kpi icon={<AlarmClock size={18} />} label="Past their time" value={String(late.length)} sub={tr('should be resolved by now')} tone={late.length ? 'red' : 'teal'} onClick={() => setTab('Late')} testid="tk-kpi-late" />
      <Kpi icon={<CheckCircle2 size={18} />} label="Resolved in time" value={done.length ? `${Math.round((ok / done.length) * 100)}%` : '—'} sub={done.length ? tf('{n} of {total} in the last 30 days', { n: ok, total: done.length }) : tr('none in the last 30 days')} testid="tk-kpi-intime" />
      <Kpi icon={<Star size={18} />} label="Customer rating" value={rated.length ? `${(rated.reduce((s, t) => s + t.rating!, 0) / rated.length).toFixed(1)} / 5` : '—'} sub={rated.length ? tr('closed in the last 30 days') : tr('none in the last 30 days')} testid="tk-kpi-rating" />
    </div>
    <div className="toolbar slim">
      <div className="seg" role="tablist">{TABS.map(k => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-testid={`tk-tab-${k}`}>{tr(k === 'Late' ? 'Past their time' : k === 'Waiting' ? 'Waiting for customer' : k === 'Open' ? 'Not resolved' : k)}</button>)}</div>
      <label className="check"><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} data-testid="tk-mine" /> {tr('Only mine')}</label>
      <span className="chips-count">{tCount(list.length, 'complaint', 'complaints')}</span>
    </div>
    <div className="card table-card" data-testid="tk-list"><DataTable tools
      rows={list.map(t => ({ _id: t.id, no: t.no, customer: t.customerName, subject: t.subject, category: tr(categoryName(d, t.category)), priority: t.priority, by: t.owner ?? t.team ?? tr('Nobody yet'), due: t.dueAt, status: t.status, late: isLate(t, now), branch: branchName(t.branchId), opened: t.opened }))}
      rowName={r => String(r.no)} onRowClick={r => openDrawer({ kind: 'ticket', id: String(r._id) })} highlight={r => !!r.late}
      empty={<span>{tr(tab === 'Open' ? 'No open complaints.' : 'Nothing here.')}</span>}
      cols={[{ key: 'no', label: 'Complaint' }, { key: 'customer', label: 'Customer' }, { key: 'subject', label: 'Subject' }, { key: 'category', label: 'Category' }, { key: 'priority', label: 'Priority', render: r => <Badge tone={priorityTone(String(r.priority))}>{tr(String(r.priority))}</Badge> },
        { key: 'by', label: 'Handled by' }, { key: 'due', label: 'Resolve by', render: r => { const t = list.find(x => x.id === r._id); return !t || !isOpenTicket(t) ? <span className="muted">—</span> : <span title={companyWhen(t.dueAt)} className={r.late ? 'neg' : undefined}>{t.status === 'Waiting' ? tr('Paused') : timeLeft(t, now)}</span> } },
        ...(d.branches.length > 1 ? [{ key: 'branch', label: 'Branch', defaultHidden: true }] : []), { key: 'opened', label: 'Opened', type: 'date' as const }, { key: 'status', label: 'Status', render: r => <Badge tone={ticketTone(String(r.status))}>{tr(statusWord(String(r.status)))}</Badge> }]} /></div>
  </div>
}
