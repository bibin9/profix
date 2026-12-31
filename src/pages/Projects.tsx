import { getLang, isoLtr, t as tr, tf, tStatus, tAttr } from '../lib/i18n'
import { DateSlicer } from '../components/DateSlicer'
import { useEffect, useMemo, useState } from 'react'
import { Plus, FolderKanban, Clock, Receipt, AlertTriangle, Wrench, ShieldCheck, Copy, ChevronLeft, ChevronRight } from 'lucide-react'
import { useApp } from '../lib/store'
import { addTask, projectSummary, setTaskStatus, slaDue, assignShift, copyWeek, weekStart, SHIFT_TYPES, hourlyCost } from '../lib/projects'
import { rosterCopy, rosterSet, rosterWeek, type SRoster } from '../lib/extrasServer'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, StatusBadge, EmptyState, Field, Section } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { ServerProjectsList, ServerTasksPage, ServerTimesheetsPage, ServerServiceCallsPage } from '../drawers/ServerProjects'
import { addDays, fmtAEDShort, fmtDate, today, cx } from '../lib/util'
import { useStartTab } from '../lib/startTab'

const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`)

export function ProjectsList() {
  return useApp().server ? <ServerProjectsList /> : <DemoProjectsList />
}

const PRJ_TABS = ['Open', 'On hold', 'Completed', 'All']
function DemoProjectsList() {
  const { idx, openDrawer } = useApp()
  const all = idx.data.projects ?? []
  const sums = useMemo(() => all.map(p => projectSummary(idx, p.id)), [idx, all])
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [status, setStatus] = useStartTab('Open', PRJ_TABS, tb => all.filter(p => tb === 'All' || p.status === tb).length)
  const shown = sums.filter(s => status === 'All' || s.pr.status === status)
  const rows: Row[] = shown.map(s => ({ _id: s.pr.id, no: s.pr.no, name: s.pr.name, customer: idx.customers.get(s.pr.customerId)?.name, billing: s.pr.billing === 'time' ? `Time · AED ${s.pr.rate}/h` : `Fixed · ${fmtAEDShort(s.pr.contractValue)}`,
    end: s.pr.end, progress: s.progress, hours: s.hours, cost: s.cost, budget: s.budgetUsed, billed: s.billed, toBill: s.toBill, margin: s.margin, status: s.pr.status }))
  const open = sums.filter(s => s.pr.status === 'Open')
  const over = open.filter(s => (s.budgetUsed ?? 0) > s.progress + 0.15)
  return (
    <div>
      <PageHeader title="Projects" subtitle={<span className="muted">Jobs done for customers: tasks, hours logged, materials used, what has been billed and the margin so far.</span>}
        actions={<Btn perm={['projects', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'project-new' })} data-testid="project-new">New project</Btn>} />
      <div className="kpis kpis-4">
        <Kpi testid="prj-open" label="Open projects" value={String(open.length)} sub={`${open.reduce((s, x) => s + x.tasks - x.done, 0)} tasks still to do`} icon={<FolderKanban size={18} />} onClick={() => setStatus('Open')} />
        <Kpi testid="prj-tobill" label="Ready to bill" value={fmtAEDShort(open.reduce((s, x) => s + (x.pr.billing === 'time' ? x.toBill : 0), 0))} sub="Unbilled hours on time and materials jobs" tone="blue" icon={<Receipt size={18} />} />
        <Kpi testid="prj-margin" label="Margin so far" value={fmtAEDShort(open.reduce((s, x) => s + x.margin, 0))} sub={`Billed ${fmtAEDShort(open.reduce((s, x) => s + x.billed, 0))} against cost ${fmtAEDShort(open.reduce((s, x) => s + x.cost, 0))}`} tone="green" icon={<Clock size={18} />} />
        <Kpi testid="prj-over" label="Cost running ahead" value={String(over.length)} sub={over.map(o => o.pr.no).join(', ') || 'All within budget'} tone={over.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{PRJ_TABS.map(o => <button key={o} role="tab" aria-selected={status === o} className={status === o ? 'on' : ''} onClick={() => setStatus(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'project', id: String(r._id) })} empty={<EmptyState title="No projects here">Start one with the button above.</EmptyState>}
        cols={[{ key: 'no', label: 'Project' }, { key: 'name', label: 'Name' }, { key: 'customer', label: 'Customer' }, { key: 'billing', label: 'Billing' }, { key: 'end', label: 'Ends', type: 'date' },
          { key: 'progress', label: 'Tasks done', render: r => <span className="bar-cell"><span className="bar-fill" style={{ width: `${Number(r.progress) * 60}px` }} /> {pct(Number(r.progress))}</span> },
          { key: 'hours', label: 'Hours', type: 'num', total: true }, { key: 'cost', label: 'Cost', type: 'aed', total: true },
          { key: 'budget', label: 'Budget used', render: r => <span className={cx(Number(r.budget) > Number(r.progress) + 0.15 && 'neg')}>{pct(r.budget as number | null)}</span> },
          { key: 'billed', label: 'Billed', type: 'aed', total: true }, { key: 'toBill', label: 'Still to bill', type: 'aed', total: true }, { key: 'margin', label: 'Margin', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      <DemoScope>Project costing: labour from timesheets at each person's hourly cost, materials from stock issued to the project, and billing either by the hour or by contract stage.</DemoScope>
    </div>
  )
}

export function TasksPage() {
  return useApp().server ? <ServerTasksPage /> : <DemoTasksPage />
}

function DemoTasksPage() {
  const { idx, act, user, openDrawer, can } = useApp()
  const tasks = (idx.data.tasks ?? []).filter(t => (idx.data.projects ?? []).find(p => p.id === t.projectId)?.status === 'Open')
  const cols = (['To do', 'In progress', 'Done'] as const)
  const emp = (id?: string) => idx.data.employees.find(e => e.id === id)?.name ?? 'Unassigned'
  const hours = (id: string) => (idx.data.timesheets ?? []).filter(t => t.taskId === id).reduce((s, t) => s + t.hours, 0)
  const t0 = today()
  const openProjects = (idx.data.projects ?? []).filter(p => p.status === 'Open')
  const [nt, setNt] = useState<null | { projectId: string; title: string; empId: string; due: string; est: string }>(null)
  const addNew = () => { if (nt && act(d => addTask(d, { projectId: nt.projectId, title: nt.title, empId: nt.empId || undefined, due: nt.due, estHours: Number(nt.est) || 0 }, user.id), 'Task added.')) setNt(null) }
  return (
    <div>
      <PageHeader title="Tasks" subtitle={<span className="muted">Work on open projects, by status. Move a card when the work moves.</span>}
        actions={<Btn perm={['projects', 'create']} variant="primary" icon={<Plus size={16} />} disabled={!openProjects.length} onClick={() => setNt({ projectId: openProjects[0]?.id ?? '', title: '', empId: '', due: addDays(t0, 7), est: '' })} data-testid="task-new">New task</Btn>} />
      {nt && <Section title="New task" className="card pad">
        <div className="form-grid">
          <Field label="Project"><select value={nt.projectId} onChange={e => setNt({ ...nt, projectId: e.target.value })} data-testid="nt-project">{openProjects.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>)}</select></Field>
          <Field label="Task" wide><input value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} placeholder={tAttr('e.g. Second-fix wiring, block B')} data-testid="nt-title" /></Field>
          <Field label="Assigned to"><select value={nt.empId} onChange={e => setNt({ ...nt, empId: e.target.value })}><option value="">{tr('Unassigned')}</option>{idx.data.employees.filter(e => e.status !== 'Left').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
          <Field label="Due"><input type="date" value={nt.due} onChange={e => setNt({ ...nt, due: e.target.value })} /></Field>
          <Field label="Estimated hours"><input type="number" min={0} value={nt.est} onChange={e => setNt({ ...nt, est: e.target.value })} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" onClick={addNew} data-testid="nt-save">Add task</Btn><Btn variant="ghost" onClick={() => setNt(null)}>Cancel</Btn></div>
      </Section>}
      {!tasks.length && !nt && <div className="card" data-testid="tasks-empty"><EmptyState art="tasks" title="No tasks on open projects">{tr(openProjects.length ? 'Add the first task with New task. Each card moves from To do to In progress to Done as the work moves.' : 'Open a project first, then add its tasks here.')}</EmptyState></div>}
      <div className="kanban" data-testid="task-board">
        {cols.map(c => <div key={c} className="kanban-col"><h4>{c} <span className="muted">{tasks.filter(t => t.status === c).length}</span></h4>
          {tasks.filter(t => t.status === c).sort((a, b) => a.due.localeCompare(b.due)).map(t => {
            const pr = (idx.data.projects ?? []).find(p => p.id === t.projectId)!
            const late = t.status !== 'Done' && t.due < t0
            return <div key={t.id} className={cx('kanban-card', late && 'late')} data-testid={`task-${t.no}`}>
              <button className="link small" onClick={() => openDrawer({ kind: 'project', id: pr.id })}>{pr.no} · {pr.name}</button>
              <b>{t.title}</b>
              <span className="muted small">{emp(t.empId)} · due {fmtDate(t.due)}{late ? ' · late' : ''}</span>
              <span className="muted small">{hours(t.id)} h logged{t.estHours ? ` of ${t.estHours} estimated` : ''}</span>
              {can('projects', 'create') && <div className="kanban-move">{cols.filter(x => x !== c).map(x => <button key={x} className="link small" onClick={() => act(d => setTaskStatus(d, t.id, x, user.id), `${t.title}: ${x.toLowerCase()}.`)} data-testid={`move-${t.no}-${x}`}>→ {x}</button>)}</div>}
            </div>
          })}
        </div>)}
      </div>
    </div>
  )
}

export function TimesheetsPage() {
  return useApp().server ? <ServerTimesheetsPage /> : <DemoTimesheetsPage />
}

function DemoTimesheetsPage() {
  const { idx, openDrawer } = useApp()
  const t0 = today()
  const [from, setFrom] = useState(addDays(weekStart(t0), -7))
  const [emp, setEmp] = useState('')
  const entries = (idx.data.timesheets ?? []).filter(t => t.date >= from && (!emp || t.empId === emp))
  const emps = new Map(idx.data.employees.map(e => [e.id, e]))
  const rows: Row[] = entries.sort((a, b) => b.date.localeCompare(a.date)).map(t => ({ _id: t.id, date: t.date, emp: emps.get(t.empId)?.name, project: (idx.data.projects ?? []).find(p => p.id === t.projectId)?.name, task: (idx.data.tasks ?? []).find(x => x.id === t.taskId)?.title ?? '', hours: t.hours,
    billable: t.billable ? 'Billable' : 'Internal', cost: t.hours * hourlyCost(emps.get(t.empId)), billed: t.invoiceId ? idx.data.invoices.find(i => i.id === t.invoiceId)?.no : '', _p: t.projectId }))
  const total = entries.reduce((s, t) => s + t.hours, 0), bill = entries.filter(t => t.billable).reduce((s, t) => s + t.hours, 0)
  return (
    <div>
      <PageHeader title="Timesheets" subtitle={<span className="muted">Hours people spend on projects. Billable hours on time and materials jobs are invoiced from the project.</span>}
        actions={<Btn perm={['projects', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'time-new' })} data-testid="time-new">Log time</Btn>} />
      <div className="kpis kpis-4">
        <Kpi testid="ts-hours" label="Hours logged" value={String(Math.round(total * 10) / 10)} sub={`Since ${fmtDate(from)}`} icon={<Clock size={18} />} />
        <Kpi label="Billable" value={total ? `${Math.round(bill / total * 100)}%` : '—'} sub={`${Math.round(bill * 10) / 10} hours`} tone="green" icon={<Receipt size={18} />} />
        <Kpi label="Labour cost" value={fmtAEDShort(rows.reduce((s, r) => s + Number(r.cost), 0))} sub="At each person's hourly cost" tone="navy" icon={<FolderKanban size={18} />} />
      </div>
      <div className="toolbar slim">
        <Field label="From"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        <DateSlicer from={from} onChange={setFrom} since />
        <Field label="Person"><select value={emp} onChange={e => setEmp(e.target.value)}><option value="">{tr('Everyone')}</option>{[...new Set((idx.data.timesheets ?? []).map(t => t.empId))].map(id => <option key={id} value={id}>{emps.get(id)?.name}</option>)}</select></Field>
      </div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'project', id: String(r._p) })} empty={<EmptyState title="No time logged in this period" />}
        cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'emp', label: 'Person' }, { key: 'project', label: 'Project' }, { key: 'task', label: 'Task' }, { key: 'hours', label: 'Hours', type: 'num', total: true }, { key: 'billable', label: 'Type' }, { key: 'cost', label: 'Cost', type: 'aed', total: true }, { key: 'billed', label: 'Invoice' }]} /></div>
    </div>
  )
}

export function ServiceCallsPage() {
  return useApp().server ? <ServerServiceCallsPage /> : <DemoServiceCallsPage />
}

const SVC_TABS = ['Open', 'Resolved', 'Closed', 'All']
function DemoServiceCallsPage() {
  const { idx, openDrawer } = useApp()
  const t0 = today()
  const calls = idx.data.serviceCalls ?? []
  const inTab = (tb: string, st: string) => tb === 'All' || (tb === 'Open' ? st === 'Open' || st === 'Scheduled' : st === tb)
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [status, setStatus] = useStartTab('Open', SVC_TABS, tb => calls.filter(c => inTab(tb, c.status)).length)
  const live = calls.filter(c => c.status === 'Open' || c.status === 'Scheduled')
  const late = live.filter(c => slaDue(c) < t0)
  const rows: Row[] = calls.filter(c => status === 'All' || (status === 'Open' ? c.status === 'Open' || c.status === 'Scheduled' : c.status === status)).sort((a, b) => b.opened.localeCompare(a.opened))
    .map(c => ({ _id: c.id, no: c.no, customer: idx.customers.get(c.customerId)?.name, issue: c.issue, priority: c.priority, opened: c.opened, due: slaDue(c), tech: idx.data.employees.find(e => e.id === c.empId)?.name ?? '', visit: c.visitDate ?? '', warranty: c.warranty ? 'Yes' : c.warranty === false ? 'No' : '', status: c.status }))
  return (
    <div>
      <PageHeader title="Service Calls" subtitle={<span className="muted">Customer faults and maintenance visits: check the warranty from the serial number, send a technician, and invoice the visit when it is not covered.</span>}
        actions={<Btn perm={['projects', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'service-new' })} data-testid="service-new">New service call</Btn>} />
      <div className="kpis kpis-4">
        <Kpi testid="svc-open" label="Open calls" value={String(live.length)} sub={`${live.filter(c => c.status === 'Scheduled').length} with a visit booked`} icon={<Wrench size={18} />} onClick={() => setStatus('Open')} />
        <Kpi testid="svc-late" label="Past response time" value={String(late.length)} sub="Urgent 4 h · High 1 day · Medium 3 days · Low 7 days" tone={late.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label="Under warranty" value={String(calls.filter(c => c.warranty).length)} sub="No charge to the customer" tone="green" icon={<ShieldCheck size={18} />} />
        <Kpi label="Visits charged" value={fmtAEDShort(calls.reduce((s, c) => s + (c.charge ?? 0), 0))} sub="Invoiced to Project & Service Income" tone="navy" icon={<Receipt size={18} />} onClick={() => setStatus('Resolved')} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{SVC_TABS.map(o => <button key={o} role="tab" aria-selected={status === o} className={status === o ? 'on' : ''} onClick={() => setStatus(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'service', id: String(r._id) })} highlight={r => (r.status === 'Open' || r.status === 'Scheduled') && String(r.due) < t0} empty={<EmptyState title="No calls here" />}
        cols={[{ key: 'no', label: 'Call' }, { key: 'customer', label: 'Customer' }, { key: 'issue', label: 'Problem' }, { key: 'priority', label: 'Priority', render: r => <StatusBadge status={String(r.priority)} /> }, { key: 'opened', label: 'Opened', type: 'date' },
          { key: 'due', label: 'Respond by', type: 'date' }, { key: 'tech', label: 'Technician' }, { key: 'visit', label: 'Visit', type: 'date' }, { key: 'warranty', label: 'Warranty' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      <DemoScope>Covers issues (with response times), warranty claims (serial number lookup, 24-month warranty from the delivery date) and maintenance visits.</DemoScope>
    </div>
  )
}

export function ShiftsPage() {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const [ws, setWs] = useState(weekStart(today()))
  const days = [...Array(7)].map((_, i) => addDays(ws, i))
  const types = idx.data.shiftTypes ?? SHIFT_TYPES
  // on the server the week is read from there: the people of the user's branches, their shifts and their leave
  const [week, setWeek] = useState<(SRoster & { from: string }) | null>(null)
  useEffect(() => { let on = true; if (server) rosterWeek(ws).then(r => { if (on) setWeek({ ...r, from: ws }) }, () => { if (on) setWeek({ employees: [], shifts: [], leaves: [], canEdit: false, from: ws }) }); return () => { on = false } }, [server, ws, idx.data])
  const srv = week?.from === ws ? week : null
  const emps: { id: string; name: string; designation: string; joinDate: string }[] = server ? srv?.employees ?? [] : idx.data.employees.filter(e => e.status !== 'Left')
  const shifts: { empId: string; date: string; shiftId: string }[] = server ? srv?.shifts ?? [] : idx.data.shifts ?? []
  const leaves = server ? srv?.leaves ?? [] : idx.data.leaves.filter(l => l.status === 'Approved')
  const assign = (empId: string, date: string, shiftId: string) => {
    if (!server) { act(d => assignShift(d, { empId, date, shiftId }, user.id)); return }
    // the cell shows the choice at once; the week is read again after the save, or after a refusal
    setWeek(w => w && { ...w, shifts: [...w.shifts.filter(s => s.empId !== empId || s.date !== date), ...(shiftId ? [{ empId, date, shiftId }] : [])] })
    void serverAct(() => rosterSet({ empId, date, shiftId })).then(r => { if (!r) void rosterWeek(ws).then(x => setWeek({ ...x, from: ws }), () => undefined) })
  }
  const copy = () => server
    ? void serverAct(() => rosterCopy(ws), r => `${tf('Roster copied to the week of {day}.', { day: fmtDate(addDays(ws, 7)) })}${r.onLeave ? ` ${tf('{n} shifts left out: on leave.', { n: String(r.onLeave) })}` : ''}`)
    : void act(d => copyWeek(d, ws, user.id), `Roster copied to the week of ${fmtDate(addDays(ws, 7))}.`)
  const get = (emp: string, day: string) => shifts.find(s => s.empId === emp && s.date === day)?.shiftId ?? ''
  const onLeave = (emp: string, day: string) => leaves.some(l => l.empId === emp && l.from <= day && l.to >= day)
  const count = (sid: string, day: string) => shifts.filter(s => s.shiftId === sid && s.date === day).length
  const edit = server ? !!srv?.canEdit : can('hr', 'create')
  return (
    <div>
      <PageHeader title="Shift Roster" subtitle={<span className="muted">Who works which shift each day. Warehouse and delivery teams run morning and evening shifts; the office works day hours.</span>}
        actions={<Btn perm={['hr', 'create']} icon={<Copy size={16} />} disabled={busy || (server && !shifts.some(s => days.includes(s.date)))} onClick={copy} data-testid="roster-copy">Copy this week to next week</Btn>} />
      <div className="toolbar slim">
        <button className="icon-btn" onClick={() => setWs(addDays(ws, -7))} aria-label={tAttr('Previous week')}><ChevronLeft size={18} /></button>
        <b data-testid="roster-week">{tf('Week of {day}', { day: fmtDate(ws) })}</b>
        <button className="icon-btn" onClick={() => setWs(addDays(ws, 7))} aria-label={tAttr('Next week')} data-testid="roster-next"><ChevronRight size={18} /></button>
        <span className="muted small">{types.map(t => `${tr(t.name)} ${isoLtr(`${t.start}–${t.end}`)}`).join(' · ')}</span>
      </div>
      <div className="card table-card"><div className="dt-wrap"><table className="dt roster" data-testid="roster">
        <thead><tr><th>{tr('Employee')}</th>{days.map(d => <th key={d}>{new Date(d + 'T00:00:00Z').toLocaleDateString(getLang() === 'ar' ? 'ar-u-nu-latn' : 'en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}</th>)}</tr></thead>
        <tbody>
          {emps.map(e => <tr key={e.id}><td><b>{e.name}</b><br /><span className="muted small">{e.designation}</span></td>
            {days.map(day => { const v = get(e.id, day), lv = onLeave(e.id, day)
              return <td key={day} className={cx('roster-cell', v && `shift-${types.find(t => t.id === v)?.color}`)}>
                {lv ? <span className="muted small">{tr('On leave')}</span> : server && day < e.joinDate ? <span className="muted small">{tr('Not joined')}</span> : edit
                  ? <select value={v} aria-label={`${e.name} ${day}`} onChange={ev => assign(e.id, day, ev.target.value)} data-testid={`shift-${e.id}-${day}`}><option value="">{tr('Off')}</option>{types.map(t => <option key={t.id} value={t.id}>{tr(t.name)}</option>)}</select>
                  : tr(types.find(t => t.id === v)?.name ?? 'Off')}
              </td> })}</tr>)}
          {server && !emps.length && <tr><td colSpan={8} className="muted small">{tr(srv ? 'No employees in your branches.' : 'Loading…')}</td></tr>}
          {types.map(t => <tr key={t.id} className="st-total"><td>{tf('{shift} headcount', { shift: tr(t.name) })}</td>{days.map(day => <td key={day} className="num">{count(t.id, day)}</td>)}</tr>)}
        </tbody></table></div></div>
      <DemoScope>Each employee is given a shift type for each day.</DemoScope>
    </div>
  )
}
