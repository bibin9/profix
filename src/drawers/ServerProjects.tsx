import { useReading } from '../lib/useReading'
import { ProgressStrip, projectSteps } from './ProgressPanel'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { DateSlicer } from '../components/DateSlicer'
import { DraftsFrom, useDraftsFrom } from './PostingDraft'
import { useStartTab } from '../lib/startTab'
import { ItemOptions } from '../components/LazyOptions'
import { t as tr, tf, tStatus, tAttr } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { Plus, FolderKanban, Clock, Receipt, AlertTriangle, Wrench, ShieldCheck, Pencil } from 'lucide-react'
import { CustomFieldsSection } from '../components/Customize'
import { useApp } from '../lib/store'
import { noteRecent } from '../lib/recentNoted'
import { MasterSelect } from '../components/MasterSelect'
import { EmployeeSelect } from '../components/EmployeeSelect'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow, PageHeader, EmptyState } from '../components/ui'
import { Btn, Actions } from './common'
import { DataTable, type Row } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { History } from '../components/Approvals'
import { weekStart } from '../lib/projects'
import { addDays, fmtAED, fmtAEDShort, fmtDate, fmtQty, today, cx } from '../lib/util'
import { RESTRICTED } from '../lib/costAccess'
import { PartyRating } from './PartyRating'
import {
  projectsOnServer, projectOnServer, projectEditOnServer, timeEditOnServer, projectStatusOnServer, projectTaskOnServer, taskEditOnServer, taskStatusOnServer, logTimeOnServer, billProjectOnServer, type SProjects,
  serviceCallsOnServer, warrantyOnServer, serviceCallOnServer, serviceEditOnServer, serviceStepOnServer, type SServiceCalls, type SServiceCall,
} from '../lib/server'

/* Projects, tasks and timesheets on the server (full test, 9 Dec). Same screens and steps as the demo; each saves on the
   server. Labour cost and margin show only to roles that may see pay or the books. */
const n = (s: string | null | undefined) => Number(s ?? 0)
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)}%`)

function useProjects() {
  const { idx } = useApp()
  const [d, setD] = useState<SProjects | null>(null)
  useReading(d === null)
  useEffect(() => { projectsOnServer().then(setD, () => setD({ rows: [], tasks: [], entries: [], employees: [], materials: [], canCreate: false, canPost: false, seesCost: false })) }, [idx.data])
  return d
}

const PRJ_TABS = ['Open', 'On hold', 'Completed', 'All']
const SVC_TABS = ['Open', 'Resolved', 'Closed', 'All']
export function ServerProjectsList() {
  const { openDrawer } = useApp()
  const d = useProjects()
  const all = d?.rows ?? []
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [status, setStatus] = useStartTab('Open', PRJ_TABS, tb => all.filter(p => tb === 'All' || p.status === tb).length)
  const shown = all.filter(p => status === 'All' || p.status === status)
  const open = all.filter(p => p.status === 'Open')
  const over = open.filter(p => (p.budgetUsed ?? 0) > p.progress + 0.15)
  const rows: Row[] = shown.map(p => ({ _id: p.id, no: p.no, name: p.name, customer: p.customerName, branch: p.branchName, billing: p.billing === 'time' ? `Time · AED ${n(p.rate)}/h` : `Fixed · ${fmtAEDShort(n(p.contractValue))}`,
    end: p.end, progress: p.progress, hours: n(p.hours), cost: n(p.labour), materials: p.materials == null ? null : n(p.materials), budget: p.budgetUsed, billed: n(p.billed), toBill: n(p.toBill), margin: p.margin == null ? null : n(p.margin), status: p.status }))
  const cost = !!d?.seesCost
  return (
    <div>
      <PageHeader title="Projects" subtitle={<span className="muted">Jobs done for customers: tasks, hours logged, what has been billed{cost ? ' and the margin so far' : ''}.</span>}
        actions={d?.canCreate ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'project-new' })} data-testid="project-new">New project</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi testid="prj-open" label="Open projects" value={String(open.length)} sub={`${open.reduce((s, x) => s + x.tasks - x.done, 0)} tasks still to do`} icon={<FolderKanban size={18} />} onClick={() => setStatus('Open')} />
        <Kpi testid="prj-tobill" label="Ready to bill" value={fmtAEDShort(open.reduce((s, x) => s + (x.billing === 'time' ? n(x.toBill) : 0), 0))} sub="Unbilled hours on time and materials jobs" tone="blue" icon={<Receipt size={18} />} />
        {cost && <Kpi testid="prj-margin" label="Margin so far" value={fmtAEDShort(open.reduce((s, x) => s + n(x.margin), 0))} sub={`Billed ${fmtAEDShort(open.reduce((s, x) => s + n(x.billed), 0))} against cost ${fmtAEDShort(open.reduce((s, x) => s + n(x.labour) + n(x.materials), 0))}`} tone="green" icon={<Clock size={18} />} />}
        {cost && <Kpi testid="prj-over" label="Cost running ahead" value={String(over.length)} sub={over.map(o => o.no).join(', ') || 'All within budget'} tone={over.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />}
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{PRJ_TABS.map(o => <button key={o} role="tab" aria-selected={status === o} className={status === o ? 'on' : ''} onClick={() => setStatus(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card" data-testid="prj-list"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'project', id: String(r._id) })} empty={<EmptyState title={d ? 'No projects here' : 'Loading…'}>{d?.canCreate ? 'Start one with the button above.' : ''}</EmptyState>}
        cols={[{ key: 'no', label: 'Project' }, { key: 'name', label: 'Name' }, { key: 'customer', label: 'Customer' }, { key: 'branch', label: 'Branch' }, { key: 'billing', label: 'Billing' }, { key: 'end', label: 'Ends', type: 'date' },
          { key: 'progress', label: 'Tasks done', render: r => <span className="bar-cell"><span className="bar-fill" style={{ width: `${Number(r.progress) * 60}px` }} /> {pct(Number(r.progress))}</span> },
          { key: 'hours', label: 'Hours', type: 'num', total: true },
          ...(cost ? [{ key: 'cost', label: 'Labour', type: 'aed' as const, total: true }, { key: 'materials', label: 'Materials', type: 'aed' as const, total: true }, { key: 'budget', label: 'Budget used', render: (r: Row) => <span className={cx(Number(r.budget) > Number(r.progress) + 0.15 && 'neg')}>{pct(r.budget as number | null)}</span> }] : []),
          { key: 'billed', label: 'Billed', type: 'aed', total: true }, { key: 'toBill', label: 'Still to bill', type: 'aed', total: true },
          ...(cost ? [{ key: 'margin', label: 'Margin', type: 'aed' as const, total: true }] : []),
          { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
    </div>
  )
}

export function ServerProjectView({ id }: { id: string }) {
  // Workflow Studio 1B: its billing kept as a draft that waits for approval takes the place of the button
  const waits = useDraftsFrom(id)
  const { busy, serverAct, openDrawer } = useApp()
  const d = useProjects()
  const [pctIn, setPct] = useState('25')
  const [task, setTask] = useState({ title: '', empId: '', due: addDays(today(), 14), est: '8' })
  if (!d) return <Drawer title="Project"><p className="muted">Loading…</p></Drawer>
  const p = d.rows.find(x => x.id === id)
  if (!p) return <Drawer title="Project not found"><p>This project does not exist, or is in a branch you do not work in.</p></Drawer>
  noteRecent('project', id, `${p.no} · ${p.name}`, 'Project')
  const tasks = d.tasks.filter(t => t.projectId === id)
  const ts = d.entries.filter(t => t.projectId === id)
  const mats = d.materials.filter(m => m.projectId === id)
  const byPerson = [...new Set(ts.map(t => t.empId))].map(e => { const mine = ts.filter(t => t.empId === e); return { e, name: mine[0]!.empName, h: mine.reduce((a, t) => a + n(t.hours), 0), c: mine.reduce((a, t) => a + n(t.hours) * n(t.hourly), 0) } }).sort((a, b) => b.h - a.h)
  const has = (a: string) => p.actions.includes(a)
  const status = (s: 'Open' | 'On hold' | 'Completed', msg: string) => void serverAct(() => projectStatusOnServer(p.id, s), msg)
  return (
    <Drawer wide title={<>{p.no} <StatusBadge status={p.status} /></>} subtitle={<>{p.name} · {p.customerName} · {p.branchName}{p.managerName ? ` · managed by ${p.managerName}` : ''}</>}
      head={<ProgressStrip items={[['Started', fmtDate(p.start)], ['Due', fmtDate(p.end)], ['Tasks done', `${p.done} / ${p.tasks} · ${Math.round(p.progress * 100)}%`], ['Hours logged', `${n(p.hours)} (${n(p.billableHours)} billable)`], ['Billing', p.billing === 'time' ? 'Time and materials' : 'Fixed price, by stage'], ['Branch (cost centre)', p.branchName], ['Still to bill', fmtAED(n(p.toBill))]]} bar={[{ label: 'Started', sub: fmtDate(p.start), state: 'done' }, { label: `${Math.round(p.progress * 100)}% of tasks done`, sub: `${p.done} of ${p.tasks}`, state: p.progress >= 1 ? 'done' : 'current' }, { label: 'Due', sub: fmtDate(p.end), state: p.status === 'Completed' ? 'done' : 'todo' }]} steps={projectSteps(p, p)} testid="project-progress" />}
      aside={<AsideBlock title="Money"><AsideRow label={p.billing === 'time' ? 'Rate' : 'Contract'}>{p.billing === 'time' ? `${fmtAED(n(p.rate))} / h` : fmtAED(n(p.contractValue))}</AsideRow><AsideRow label="Billed">{fmtAED(n(p.billed))}</AsideRow>
        {d.seesCost && <><AsideRow label="Labour">{fmtAED(n(p.labour))}</AsideRow><AsideRow label="Materials"><span data-testid="prj-materials-cost">{p.materials == null ? tr(RESTRICTED) : fmtAED(n(p.materials))}</span></AsideRow><AsideRow label="Margin"><span data-testid="prj-margin-so-far">{p.margin == null ? tr(RESTRICTED) : fmtAED(n(p.margin))}</span></AsideRow><AsideRow label="Budget used">{p.budgetUsed == null ? '—' : `${Math.round(p.budgetUsed * 100)}% of ${fmtAED(n(p.budgetCost))}`}</AsideRow></>}</AsideBlock>}
      del={{ type: 'project', id: p.id }} edit={has('edit') ? <Btn icon={<Pencil size={16} />} disabled={busy} onClick={() => openDrawer({ kind: 'project-edit', id: p.id })} data-testid="prj-edit">Edit</Btn> : undefined}
      footer={(has('log_time') || has('issue') || has('hold') || has('complete') || has('reopen')) ? <Actions>
        {has('log_time') && <Btn onClick={() => openDrawer({ kind: 'time-new', projectId: p.id })} data-testid="prj-log">Log time</Btn>}
        {has('issue') && <Btn onClick={() => openDrawer({ kind: 'ste-new', purpose: 'Material Issue', projectId: p.id, branchId: p.branchId })} data-testid="prj-issue">Issue materials</Btn>}
        {has('hold') && <Btn disabled={busy} onClick={() => status('On hold', `${p.no} put on hold.`)} data-testid="prj-hold">Put on hold</Btn>}
        {has('reopen') && <Btn disabled={busy} onClick={() => status('Open', `${p.no} reopened.`)} data-testid="prj-reopen">Reopen</Btn>}
        {has('complete') && <Btn disabled={busy} onClick={() => status('Completed', `${p.no} completed.`)} data-testid="prj-complete">Mark completed</Btn>}
      </Actions> : undefined}>
      {d.seesCost && (p.budgetUsed ?? 0) > p.progress + 0.15 && <p className="banner warn small" data-testid="prj-over">Cost is at {Math.round((p.budgetUsed ?? 0) * 100)}% of budget with {Math.round(p.progress * 100)}% of the tasks done.</p>}
      {p.status === 'Open' && p.tasks > p.done && d.canPost && <p className="small muted" data-testid="prj-why-open">Mark completed shows once every task is done.</p>}
      {(has('bill') || p.invoices.length > 0 || waits.length > 0) && <Section title="Bill the customer">
        <DraftsFrom rows={waits} />
        {has('bill') && !waits.length && (p.billing === 'time'
          ? <><p className="small">{n(p.unbilledHours)} billable hours not yet invoiced, at {fmtAED(n(p.rate))} an hour: <b>{fmtAED(n(p.toBill))}</b> before VAT.</p>
            <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => billProjectOnServer(p.id, {}), r => `Invoice ${r.invoiceNo} raised for ${n(r.hours)} hours: ${fmtAED(n(r.total))} with VAT.`)} data-testid="prj-bill">Invoice unbilled hours</Btn></>
          : <div className="inline-form"><Field label="Stage to bill (% of contract)" hint={`${fmtAED(n(p.toBill))} left of ${fmtAED(n(p.contractValue))}`}><input type="number" min={1} max={100} value={pctIn} onChange={e => setPct(e.target.value)} data-testid="prj-pct" /></Field>
            <Btn variant="primary" disabled={busy || !(Number(pctIn) > 0 && Number(pctIn) <= 100)} onClick={() => void serverAct(() => billProjectOnServer(p.id, { percent: pctIn }), r => `Invoice ${r.invoiceNo} raised for ${pctIn}% of the contract: ${fmtAED(n(r.total))} with VAT.`)} data-testid="prj-bill">Invoice this stage</Btn></div>)}
        {p.invoices.length > 0 && <div className="mt" data-testid="prj-invoices">{p.invoices.map(i => <div key={i.invoiceId} className="wh-row small"><button className="link" onClick={() => openDrawer({ kind: 'invoice', id: i.invoiceId })}>{i.invoiceNo}</button><span>{fmtDate(i.date)} · {i.hours ? `${n(i.hours)} h · ` : i.percent ? `${n(i.percent)}% · ` : ''}{fmtAED(n(i.total))}</span></div>)}</div>}
      </Section>}
      <Section title={`Tasks (${tasks.length})`}>
        <div className="dt-wrap"><table className="dt compact dt-stack" data-testid="prj-tasks"><thead><tr><th>{tr('Task')}</th><th>{tr('Who')}</th><th>{tr('Due')}</th><th className="num">{tr('Hours')}</th><th>{tr('Status')}</th>{has('add_task') && <th />}</tr></thead>
          <tbody>{tasks.map(t => <tr key={t.id}><td>{t.title}</td><td data-stack-label={tr('Who')}>{t.empName ?? 'Unassigned'}</td><td data-stack-label={tr('Due')}>{fmtDate(t.due)}</td><td data-stack-label={tr('Hours')} className="num">{n(t.hours)}{n(t.estHours) ? ` / ${n(t.estHours)}` : ''}</td><td data-stack-label={tr('Status')}><StatusBadge status={t.status} /></td>{has('add_task') && <td><button className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'task-edit', id: t.id })} data-testid={`prj-task-edit-${t.no}`}><Pencil size={13} /> {tr('Edit')}</button></td>}</tr>)}</tbody></table></div>
        {has('add_task') && <div className="form-grid mt">
          <Field label="New task *"><input value={task.title} onChange={e => setTask({ ...task, title: e.target.value })} placeholder={tAttr('e.g. Install emergency lights')} data-testid="task-title" /></Field>
          <Field label="Who"><EmployeeSelect value={task.empId} onChange={v => setTask(t => ({ ...t, empId: v }))} none="Unassigned" employees={d.employees} branchId={p.branchId} testid="task-emp" /></Field>
          <Field label="Due *"><input type="date" value={task.due} onChange={e => setTask({ ...task, due: e.target.value })} /></Field>
          <Field label="Estimated hours"><input type="number" min={0} value={task.est} onChange={e => setTask({ ...task, est: e.target.value })} /></Field>
          <Btn disabled={busy || !task.title.trim() || !task.due} onClick={() => void serverAct(() => projectTaskOnServer(p.id, { title: task.title, empId: task.empId || undefined, due: task.due, estHours: task.est || '0' }), r => `Task ${r.no} added.`).then(r => { if (r) setTask({ ...task, title: '' }) })} data-testid="task-add">Add task</Btn>
        </div>}
      </Section>
      <Section title="Who worked on it">
        {byPerson.length === 0 ? <p className="muted small">No time logged yet.</p> : byPerson.map(x => <div key={x.e} className="wh-row small"><span>{x.name}</span><span>{x.h} h{d.seesCost ? ` · ${fmtAED(x.c)}` : ''}</span></div>)}
      </Section>
      <Section title="Materials used">
        {mats.length === 0 ? <p className="muted small" data-testid="prj-materials">No goods issued to this project yet.</p>
          : <div className="dt-wrap"><table className="dt compact dt-stack" data-testid="prj-materials"><thead><tr><th>{tr('Date')}</th><th>{tr('Stock entry')}</th><th>{tr('Item')}</th><ItemHeads /><th className="num">{tr('Qty')}</th><th className="num">{tr('Cost')}</th></tr></thead>
            <tbody>{mats.flatMap(m => m.lines.map((l, i) => <tr key={`${m.id}-${i}`}><td>{fmtDate(m.date)}</td><td data-stack-label={tr('Stock entry')}><span>{m.no}{m.purpose === 'receipt' && <span className="muted"> · {tr('returned')}</span>}</span></td><td className="nm-cell" data-stack-label={tr('Item')}><span>{l.sku} <span className="muted">{l.name}</span></span></td><ItemCols sku={l.sku} /><td data-stack-label={tr('Qty')} className="num">{fmtQty(n(String(l.qty)))}</td><td data-stack-label={tr('Cost')} className="num">{l.value == null ? tr(RESTRICTED) : fmtAED(l.value)}</td></tr>))}</tbody></table></div>}
      </Section>
      <CustomFieldsSection doctype="project" id={p.id} perm={['projects', 'create']} />
      <History docId={p.id} />
    </Drawer>
  )
}

/** New project, and Edit of one that is not completed. The form opens once the project is read, so nothing typed is overwritten. */
export function ServerProjectNew({ editId }: { editId?: string } = {}) {
  const d = useProjects()
  const pr = editId ? d?.rows.find(x => x.id === editId) : undefined
  if (editId && !d) return <Drawer title="Edit project"><p className="muted">Loading…</p></Drawer>
  if (editId && !pr?.actions.includes('edit')) return <Drawer title="Edit project"><p>This project can't be changed: it is completed, or in a branch you do not work in.</p></Drawer>
  return <ProjectForm d={d} pr={pr} />
}
function ProjectForm({ d, pr: opened }: { d: SProjects | null; pr?: SProjects['rows'][number] }) {
  const { idx, busy, serverAct, openDrawer, closeDrawer, branchesAllowed } = useApp()
  // the copy the form was opened on: a save over someone else's change is refused by the server
  const [pr] = useState(opened)
  const t = today()
  const branches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const amt = (v: string | null | undefined) => n(v) ? String(n(v)) : ''
  const [f, setF] = useState(pr ? { name: pr.name, customerId: pr.customerId, branchId: pr.branchId, managerId: pr.managerId ?? '', start: pr.start, end: pr.end, billing: pr.billing, rate: amt(pr.rate), contractValue: amt(pr.contractValue), budgetCost: amt(pr.budgetCost) }
    : { name: '', customerId: '', branchId: '', managerId: '', start: t, end: addDays(t, 60), billing: 'fixed' as 'fixed' | 'time', rate: '180', contractValue: '', budgetCost: '' })
  const set = (k: keyof typeof f) => (v: string) => setF(s => ({ ...s, [k]: v }))
  const branchId = f.branchId || branches[0]?.id || ''
  const ready = f.name.trim() && f.customerId && branchId && f.start && f.end >= f.start && (f.billing === 'time' ? Number(f.rate) > 0 : Number(f.contractValue) > 0)
  const save = () => pr
    ? void serverAct(() => projectEditOnServer(pr.id, { ...f, rev: pr.rev, managerId: f.managerId || undefined, budgetCost: d?.seesCost ? f.budgetCost : undefined }), r => `Project ${r.no} saved.`).then(r => { if (r) closeDrawer() })
    : void serverAct(() => projectOnServer({ ...f, branchId, managerId: f.managerId || undefined }), r => `Project ${r.no} created. Add tasks and log time against it.`).then(r => { if (r) openDrawer({ kind: 'project', id: r.id }, true) })
  const held = (k: 'customer' | 'branch' | 'billing') => !!pr?.locks.includes(k)
  const why = (k: 'customer' | 'branch' | 'billing') => held(k) ? 'Already used on its estimate, invoices or stock entries, so it stays.' : undefined
  const customers = idx.data.customers.length ? idx.data.customers.filter(c => !c.inactive) : d?.customers ?? []
  return (
    <Drawer title={pr ? tf('Edit {name}', { name: pr.no }) : 'New project'} cancel={!!pr} subtitle="A job for a customer, billed by the hour or as a fixed price in stages."
      footer={<Actions><Btn variant="primary" disabled={busy || !ready} onClick={save} data-testid="project-save">{pr ? 'Save changes' : 'Create project'}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Name *"><input value={f.name} onChange={e => set('name')(e.target.value)} placeholder={tAttr('Office lighting upgrade, JLT')} data-testid="project-name" /></Field>
        <Field label="Customer *" hint={why('customer')}>{held('customer') ? <input value={pr!.customerName} disabled data-testid="project-customer" /> : <><MasterSelect kind="customer" newOnServer allowNew value={f.customerId} onChange={set('customerId')} testid="project-customer"><option value="">{tr('Choose…')}</option>{pr && !customers.some(c => c.id === pr.customerId) && <option value={pr.customerId}>{pr.customerName}</option>}{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <PartyRating type="customers" id={f.customerId} />}</>}</Field>
        <Field label="Branch (cost centre) *" hint={why('branch')}>{held('branch') ? <input value={pr!.branchName} disabled data-testid="project-branch" /> : <MasterSelect kind="branch" newOnServer value={branchId} onChange={set('branchId')} testid="project-branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect>}</Field>
        <Field label="Project manager"><EmployeeSelect value={f.managerId} onChange={set('managerId')} none="Not set" employees={withPerson(d?.employees ?? [], pr?.managerId, pr?.managerName)} branchId={branchId} testid="project-manager" /></Field>
        <Field label="Start *"><input type="date" value={f.start} onChange={e => set('start')(e.target.value)} data-testid="project-start" /></Field>
        <Field label="End *"><input type="date" value={f.end} onChange={e => set('end')(e.target.value)} data-testid="project-end" /></Field>
        <Field label="Billing *" hint={why('billing')}><select value={f.billing} disabled={held('billing')} onChange={e => set('billing')(e.target.value)} data-testid="project-billing"><option value="fixed">Fixed price, billed in stages</option><option value="time">Time and materials, by the hour</option></select></Field>
        {f.billing === 'time' ? <Field label="Rate per hour (AED) *" hint={pr ? 'Used for the hours not yet invoiced.' : undefined}><input type="number" min={0} value={f.rate} onChange={e => set('rate')(e.target.value)} data-testid="project-rate" /></Field>
          : <Field label="Contract value (AED) *"><input type="number" min={0} value={f.contractValue} onChange={e => set('contractValue')(e.target.value)} data-testid="project-value" /></Field>}
        {(!pr || d?.seesCost) && <Field label="Cost budget (AED)" hint="Labour you expect to spend"><input type="number" min={0} value={f.budgetCost} onChange={e => set('budgetCost')(e.target.value)} data-testid="project-budget" /></Field>}
      </div>
    </Drawer>
  )
}
/** The people to choose from, with the one already on the record even when they have left. */
const withPerson = (list: SProjects['employees'], id?: string | null, name?: string | null) => id && name && !list.some(e => e.id === id) ? [{ id, name, department: '', designation: '' }, ...list] : list

/** Log time, and Edit of hours not yet invoiced. */
export function ServerTimeNew({ projectId, editId }: { projectId?: string; editId?: string }) {
  const d = useProjects()
  const e = editId ? d?.entries.find(x => x.id === editId) : undefined
  if (editId && !d) return <Drawer title="Edit time"><p className="muted">Loading…</p></Drawer>
  if (editId && !e?.canEdit) return <Drawer title="Edit time"><p>These hours can't be changed: they are invoiced, came from a site muster, or their project is not open.</p></Drawer>
  return <TimeForm d={d} projectId={projectId} entry={e} />
}
function TimeForm({ d, projectId, entry }: { d: SProjects | null; projectId?: string; entry?: SProjects['entries'][number] }) {
  const { busy, serverAct, closeDrawer } = useApp()
  const [e0] = useState(entry)
  const open = (d?.rows ?? []).filter(p => p.actions.includes('log_time'))
  const [f, setF] = useState(e0 ? { projectId: e0.projectId, taskId: e0.taskId ?? '', empId: e0.empId, date: e0.date, hours: String(n(e0.hours)), billable: e0.billable, note: e0.note }
    : { projectId: projectId ?? '', taskId: '', empId: '', date: today(), hours: '8', billable: true, note: '' })
  const pid = f.projectId || open[0]?.id || ''
  const tasks = (d?.tasks ?? []).filter(t => t.projectId === pid && (t.status !== 'Done' || t.id === e0?.taskId))
  const ready = pid && f.empId && Number(f.hours) > 0 && Number(f.hours) <= 16 && f.date && f.date <= today()
  const save = () => void serverAct(() => e0 ? timeEditOnServer(e0.id, { ...f, rev: e0.rev, taskId: f.taskId || undefined }) : logTimeOnServer({ ...f, projectId: pid, taskId: f.taskId || undefined }), e0 ? 'Hours saved.' : `${f.hours} hours logged.`).then(r => { if (r) closeDrawer() })
  const fromCheckin = e0?.source === 'checkin', stays = fromCheckin ? 'From a check-in, so it stays.' : undefined
  return (
    <Drawer title={e0 ? 'Edit time' : 'Log time'} cancel={!!e0} del={e0 ? { type: 'time_entry', id: e0.id } : undefined} subtitle="Hours worked on a project. Billable hours on time and materials jobs are invoiced from the project."
      footer={<Actions><Btn variant="primary" disabled={busy || !ready} onClick={save} data-testid="time-save">{e0 ? 'Save changes' : 'Save'}</Btn></Actions>}>
      {d && !open.length ? <p className="muted" data-testid="time-none">There is no open project to log time against.</p> : <div className="form-grid">
        <Field label="Project *"><select value={pid} onChange={e => setF({ ...f, projectId: e.target.value, taskId: '' })} data-testid="time-project">{open.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>)}</select></Field>
        <Field label="Task"><select value={f.taskId} onChange={e => setF({ ...f, taskId: e.target.value })} data-testid="time-task"><option value="">{tr('General')}</option>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
        <Field label="Person *" hint={stays}>{fromCheckin ? <input value={e0!.empName} disabled data-testid="time-emp" /> : <EmployeeSelect value={f.empId} onChange={v => setF(x => ({ ...x, empId: v }))} none="Choose…" employees={withPerson(d?.employees ?? [], e0?.empId, e0?.empName)} branchId={(d?.rows ?? []).find(p => p.id === pid)?.branchId} testid="time-emp" />}</Field>
        <Field label="Date *" hint={stays}><input type="date" max={today()} value={f.date} disabled={fromCheckin} onChange={e => setF({ ...f, date: e.target.value })} data-testid="time-date" /></Field>
        <Field label="Hours *"><input type="number" min={0} max={16} step={0.5} value={f.hours} onChange={e => setF({ ...f, hours: e.target.value })} data-testid="time-hours" /></Field>
        <Field label="Billable"><select value={f.billable ? 'y' : 'n'} onChange={e => setF({ ...f, billable: e.target.value === 'y' })} data-testid="time-billable"><option value="y">Billable to the customer</option><option value="n">Internal</option></select></Field>
        <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={tAttr('What was done')} data-testid="time-note" /></Field>
      </div>}
    </Drawer>
  )
}

/** Edit of a task while its project is open: what it is, who does it, when it is due and the hours expected. */
export function ServerTaskEdit({ id }: { id: string }) {
  const d = useProjects()
  const t = d?.tasks.find(x => x.id === id), pr = d?.rows.find(p => p.id === t?.projectId)
  if (!d) return <Drawer title="Edit task"><p className="muted">Loading…</p></Drawer>
  if (!t || !pr?.actions.includes('add_task')) return <Drawer title="Edit task"><p>This task can't be changed: its project is not open.</p></Drawer>
  return <TaskForm t={t} pr={pr} employees={d.employees} />
}
function TaskForm({ t: opened, pr, employees }: { t: SProjects['tasks'][number]; pr: SProjects['rows'][number]; employees: SProjects['employees'] }) {
  const { busy, serverAct, closeDrawer } = useApp()
  const [t] = useState(opened)
  const [f, setF] = useState({ title: t.title, empId: t.empId ?? '', due: t.due, est: n(t.estHours) ? String(n(t.estHours)) : '' })
  const save = () => void serverAct(() => taskEditOnServer(t.id, { rev: t.rev, title: f.title, empId: f.empId || undefined, due: f.due, estHours: f.est || '0' }), r => tf('{name} saved.', { name: r.no })).then(r => { if (r) closeDrawer() })
  return (
    <Drawer title={tf('Edit {name}', { name: t.no })} cancel del={{ type: 'project_task', id: t.id }} subtitle={`${pr.no} · ${pr.name}`}
      footer={<Actions><Btn variant="primary" disabled={busy || !f.title.trim() || !f.due} onClick={save} data-testid="te-save">Save changes</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Task *" wide><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} data-testid="te-title" /></Field>
        <Field label="Assigned to"><EmployeeSelect value={f.empId} onChange={v => setF(x => ({ ...x, empId: v }))} none="Unassigned" employees={withPerson(employees, t.empId, t.empName)} branchId={pr.branchId} testid="te-emp" /></Field>
        <Field label="Due *"><input type="date" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} data-testid="te-due" /></Field>
        <Field label="Estimated hours"><input type="number" min={0} value={f.est} onChange={e => setF({ ...f, est: e.target.value })} data-testid="te-est" /></Field>
      </div>
    </Drawer>
  )
}

export function ServerTasksPage() {
  const { busy, serverAct, openDrawer } = useApp()
  const d = useProjects()
  const t0 = today()
  const openProjects = (d?.rows ?? []).filter(p => p.actions.includes('add_task'))
  const tasks = (d?.tasks ?? []).filter(t => (d?.rows ?? []).find(p => p.id === t.projectId)?.status === 'Open')
  const cols = ['To do', 'In progress', 'Done'] as const
  const [nt, setNt] = useState<null | { projectId: string; title: string; empId: string; due: string; est: string }>(null)
  const addNew = () => { if (nt) void serverAct(() => projectTaskOnServer(nt.projectId, { title: nt.title, empId: nt.empId || undefined, due: nt.due, estHours: nt.est || '0' }), r => `Task ${r.no} added.`).then(r => { if (r) setNt(null) }) }
  return (
    <div>
      <PageHeader title="Tasks" subtitle={<span className="muted">Work on open projects, by status. Move a card when the work moves.</span>}
        actions={openProjects.length && !nt ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setNt({ projectId: openProjects[0]!.id, title: '', empId: '', due: addDays(t0, 7), est: '' })} data-testid="task-new">New task</Btn> : undefined} />
      {d && d.canCreate && !openProjects.length && <p className="small muted" data-testid="task-no-projects">Tasks belong to an open project. <Btn size="sm" icon={<Plus size={14} />} onClick={() => openDrawer({ kind: 'project-new' })} data-testid="task-new-project">New project</Btn></p>}
      {nt && <Section title="New task" className="card pad">
        <div className="form-grid">
          <Field label="Project *"><select value={nt.projectId} onChange={e => setNt({ ...nt, projectId: e.target.value })} data-testid="nt-project">{openProjects.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>)}</select></Field>
          <Field label="Task *" wide><input value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} placeholder={tAttr('e.g. Second-fix wiring, block B')} data-testid="nt-title" /></Field>
          <Field label="Assigned to"><EmployeeSelect value={nt.empId} onChange={v => setNt(x => x && ({ ...x, empId: v }))} none="Unassigned" employees={d?.employees ?? []} branchId={openProjects.find(p => p.id === nt.projectId)?.branchId} testid="nt-emp" /></Field>
          <Field label="Due *"><input type="date" value={nt.due} onChange={e => setNt({ ...nt, due: e.target.value })} /></Field>
          <Field label="Estimated hours"><input type="number" min={0} value={nt.est} onChange={e => setNt({ ...nt, est: e.target.value })} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy || !nt.title.trim() || !nt.due} onClick={addNew} data-testid="nt-save">Add task</Btn><Btn variant="ghost" onClick={() => setNt(null)}>Cancel</Btn></div>
      </Section>}
      {d && openProjects.length > 0 && !tasks.length && !nt && <div className="card" data-testid="tasks-empty"><EmptyState art="tasks" title="No tasks on open projects">{tr('Add the first task with New task. Each card moves from To do to In progress to Done as the work moves.')}</EmptyState></div>}
      <div className="kanban" data-testid="task-board">
        {cols.map(c => <div key={c} className="kanban-col"><h4>{c} <span className="muted">{tasks.filter(t => t.status === c).length}</span></h4>
          {tasks.filter(t => t.status === c).sort((a, b) => a.due.localeCompare(b.due)).map(t => {
            const pr = d!.rows.find(p => p.id === t.projectId)!
            const late = t.status !== 'Done' && t.due < t0
            return <div key={t.id} className={cx('kanban-card', late && 'late')} data-testid={`task-${t.no}`}>
              <button className="link small" onClick={() => openDrawer({ kind: 'project', id: pr.id })}>{pr.no} · {pr.name}</button>
              <b>{t.title}</b>
              <span className="muted small">{t.empName ?? 'Unassigned'} · due {fmtDate(t.due)}{late ? ' · late' : ''}</span>
              <span className="muted small">{n(t.hours)} h logged{n(t.estHours) ? ` of ${n(t.estHours)} estimated` : ''}</span>
              {d!.canCreate && <div className="kanban-move"><button className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'task-edit', id: t.id })} data-testid={`task-edit-${t.no}`}><Pencil size={13} /> {tr('Edit')}</button>{cols.filter(x => x !== c).map(x => <button key={x} className="link small" disabled={busy} onClick={() => void serverAct(() => taskStatusOnServer(t.id, x), `${t.title}: ${x.toLowerCase()}.`)} data-testid={`move-${t.no}-${x}`}>→ {x}</button>)}</div>}
            </div>
          })}
        </div>)}
      </div>
    </div>
  )
}

export function ServerTimesheetsPage() {
  const { openDrawer } = useApp()
  const d = useProjects()
  const t0 = today()
  const [from, setFrom] = useState(addDays(weekStart(t0), -7))
  const [emp, setEmp] = useState('')
  const entries = (d?.entries ?? []).filter(t => t.date >= from && (!emp || t.empId === emp))
  const cost = !!d?.seesCost
  const rows: Row[] = entries.map(t => ({ _id: t.id, date: t.date, emp: t.empName, project: d!.rows.find(p => p.id === t.projectId)?.name ?? '', task: t.taskTitle ?? '', hours: n(t.hours),
    billable: t.billable ? 'Billable' : 'Internal', cost: n(t.hours) * n(t.hourly), billed: t.invoiceNo ?? '', _p: t.projectId, canEdit: t.canEdit }))
  const total = entries.reduce((s, t) => s + n(t.hours), 0), bill = entries.filter(t => t.billable).reduce((s, t) => s + n(t.hours), 0)
  const canLog = (d?.rows ?? []).some(p => p.actions.includes('log_time'))
  return (
    <div>
      <PageHeader title="Timesheets" subtitle={<span className="muted">Hours people spend on projects. Billable hours on time and materials jobs are invoiced from the project.</span>}
        actions={canLog ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'time-new' })} data-testid="time-new">Log time</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi testid="ts-hours" label="Hours logged" value={String(Math.round(total * 10) / 10)} sub={`Since ${fmtDate(from)}`} icon={<Clock size={18} />} />
        <Kpi label="Billable" value={total ? `${Math.round(bill / total * 100)}%` : '—'} sub={`${Math.round(bill * 10) / 10} hours`} tone="green" icon={<Receipt size={18} />} />
        {cost && <Kpi label="Labour cost" value={fmtAEDShort(rows.reduce((s, r) => s + Number(r.cost), 0))} sub="At each person's hourly cost" tone="navy" icon={<FolderKanban size={18} />} />}
      </div>
      <div className="toolbar slim">
        <Field label="From"><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="ts-from" /></Field>
        <DateSlicer from={from} onChange={setFrom} since />
        <Field label="Person"><select value={emp} onChange={e => setEmp(e.target.value)}><option value="">{tr('Everyone')}</option>{[...new Map((d?.entries ?? []).map(t => [t.empId, t.empName]))].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      </div>
      <div className="card table-card" data-testid="ts-list"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'project', id: String(r._p) })} empty={<EmptyState title={d ? 'No time logged in this period' : 'Loading…'} />}
        cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'emp', label: 'Person' }, { key: 'project', label: 'Project' }, { key: 'task', label: 'Task' }, { key: 'hours', label: 'Hours', type: 'num', total: true }, { key: 'billable', label: 'Type' },
          ...(cost ? [{ key: 'cost', label: 'Cost', type: 'aed' as const, total: true }] : []), { key: 'billed', label: 'Invoice' },
          ...(entries.some(e => e.canEdit) ? [{ key: 'edit', label: '', noSort: true, noCsv: true, render: (r: Row) => r.canEdit ? <button className="btn btn-sm btn-edit" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'time-edit', id: String(r._id) }) }} data-testid={`ts-edit-${String(r._id)}`}>{tr('Edit')}</button> : null }] : [])]} /></div>
    </div>
  )
}

/* ---------------- service calls on the server (full test, 9 Dec) ---------------- */
function useServiceCalls() {
  const { idx } = useApp()
  const [d, setD] = useState<SServiceCalls | null>(null)
  useReading(d === null)
  useEffect(() => { serviceCallsOnServer().then(setD, () => setD({ rows: [], employees: [], canCreate: false, canCharge: false })) }, [idx.data])
  return d
}

export function ServerServiceCallsPage() {
  const { openDrawer } = useApp()
  const d = useServiceCalls()
  const t0 = today()
  const calls = d?.rows ?? []
  const inTab = (tb: string, st: string) => tb === 'All' || (tb === 'Open' ? st === 'Open' || st === 'Scheduled' : st === tb)
  // opens on Open, or on the first tab with records when Open is empty (UAT review 11 Dec); a picked tab is kept
  const [status, setStatus] = useStartTab('Open', SVC_TABS, tb => calls.filter(c => inTab(tb, c.status)).length)
  const live = calls.filter(c => c.status === 'Open' || c.status === 'Scheduled')
  const late = live.filter(c => c.due < t0)
  const rows: Row[] = calls.filter(c => status === 'All' || (status === 'Open' ? c.status === 'Open' || c.status === 'Scheduled' : c.status === status))
    .map(c => ({ _id: c.id, no: c.no, customer: c.customerName, issue: c.issue, priority: c.priority, opened: c.opened, due: c.due, tech: c.empName ?? '', visit: c.visitDate ?? '', warranty: c.warranty ? 'Yes' : c.warranty === false ? 'No' : '', status: c.status }))
  return (
    <div>
      <PageHeader title="Service Calls" subtitle={<span className="muted">Customer faults and maintenance visits: check the warranty from the serial number, send a technician, and invoice the visit when it is not covered.</span>}
        actions={d?.canCreate ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'service-new' })} data-testid="service-new">New service call</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi testid="svc-open" label="Open calls" value={String(live.length)} sub={`${live.filter(c => c.status === 'Scheduled').length} with a visit booked`} icon={<Wrench size={18} />} onClick={() => setStatus('Open')} />
        <Kpi testid="svc-late" label="Past response time" value={String(late.length)} sub="Urgent 4 h · High 1 day · Medium 3 days · Low 7 days" tone={late.length ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label="Under warranty" value={String(calls.filter(c => c.warranty).length)} sub="No charge to the customer" tone="green" icon={<ShieldCheck size={18} />} />
        <Kpi label="Visits charged" value={fmtAEDShort(calls.reduce((s, c) => s + n(c.charge), 0))} sub="Invoiced to the customer" tone="navy" icon={<Receipt size={18} />} onClick={() => setStatus('Resolved')} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{SVC_TABS.map(o => <button key={o} role="tab" aria-selected={status === o} className={status === o ? 'on' : ''} onClick={() => setStatus(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card" data-testid="svc-list"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'service', id: String(r._id) })} highlight={r => (r.status === 'Open' || r.status === 'Scheduled') && String(r.due) < t0} empty={<EmptyState title={d ? 'No calls here' : 'Loading…'} />}
        cols={[{ key: 'no', label: 'Call' }, { key: 'customer', label: 'Customer' }, { key: 'issue', label: 'Problem' }, { key: 'priority', label: 'Priority', render: r => <StatusBadge status={String(r.priority)} /> }, { key: 'opened', label: 'Opened', type: 'date' },
          { key: 'due', label: 'Respond by', type: 'date' }, { key: 'tech', label: 'Technician' }, { key: 'visit', label: 'Visit', type: 'date' }, { key: 'warranty', label: 'Warranty' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
    </div>
  )
}

export function ServerServiceView({ id }: { id: string }) {
  const { busy, serverAct, openDrawer } = useApp()
  const d = useServiceCalls()
  const waits = useDraftsFrom(id)
  const [tech, setTech] = useState('')
  const [visit, setVisit] = useState(addDays(today(), 1))
  const [resolution, setRes] = useState('')
  const [charge, setCharge] = useState('350')
  if (!d) return <Drawer title="Service call"><p className="muted">Loading…</p></Drawer>
  const c = d.rows.find(x => x.id === id)
  if (!c) return <Drawer title="Service call not found"><p>This call no longer exists.</p></Drawer>
  noteRecent('service', id, `${c.no} · ${c.customerName}`, 'Service call')
  const late = (c.status === 'Open' || c.status === 'Scheduled') && c.due < today()
  const has = (a: string) => c.actions.includes(a)
  const free = !!c.warranty || !c.canCharge
  const steps = [{ label: 'Opened', sub: fmtDate(c.opened), state: 'done' as const }, { label: 'Visit booked', sub: c.visitDate ? fmtDate(c.visitDate) : '', state: c.visitDate ? 'done' as const : 'current' as const },
    { label: 'Resolved', sub: c.resolvedOn ? fmtDate(c.resolvedOn) : '', state: c.resolvedOn ? 'done' as const : c.visitDate ? 'current' as const : 'todo' as const }, { label: 'Closed', state: c.status === 'Closed' ? 'done' as const : 'todo' as const }]
  const step = (s: 'schedule' | 'resolve' | 'close', body: object, msg: (r: SServiceCall) => string) => void serverAct(() => serviceStepOnServer(c.id, s, body), msg)
  return (
    <Drawer wide title={<>{c.no} <StatusBadge status={c.status} /> <StatusBadge status={c.priority} /></>} subtitle={<>{c.customerName}</>} head={<ProgressStrip bar={steps} items={[['Opened', fmtDate(c.opened)], ['Problem', c.issue], ['Item', c.sku ?? '—'], ['Serial number', c.serial ?? '—'], ['Warranty check', c.warrantyNote ?? '—'], ['Technician', c.empName ?? '—'], ['Visit', c.visitDate ? fmtDate(c.visitDate) : '—'], ['Resolution', c.resolution ?? '—'], !!c.resolvedOn && ['Resolved', fmtDate(c.resolvedOn)]]} steps={steps} testid="service-progress" />}
      aside={<AsideBlock title="Response"><AsideRow label="Respond by">{fmtDate(c.due)}</AsideRow><AsideRow label="Warranty">{c.warranty ? 'Covered' : c.warranty === false ? 'Not covered' : 'Not checked'}</AsideRow>{n(c.charge) ? <AsideRow label="Charged">{fmtAED(n(c.charge))}</AsideRow> : null}</AsideBlock>}
      del={{ type: 'service_call', id: c.id }} edit={has('edit') && !waits.length ? <Btn icon={<Pencil size={16} />} disabled={busy} onClick={() => openDrawer({ kind: 'service-edit', id: c.id })} data-testid="svc-edit">Edit</Btn> : undefined}
      footer={has('close') ? <Actions><Btn variant="primary" disabled={busy} onClick={() => step('close', {}, r => `${r.no} closed.`)} data-testid="svc-close">Close call</Btn></Actions> : undefined}>
      {late && <p className="banner warn small" data-testid="svc-late">Past the response time for a {c.priority.toLowerCase()} call ({fmtDate(c.due)}).</p>}
      {c.invoiceId && <p className="small"><button className="link" onClick={() => openDrawer({ kind: 'invoice', id: c.invoiceId! })} data-testid="svc-invoice">{tf('Open the visit invoice {no}', { no: c.invoiceNo ?? '' })}</button></p>}
      <DraftsFrom rows={waits} />
      {has('schedule') && !waits.length && <Section title={c.status === 'Open' ? 'Book a visit' : 'Change the visit'}>
        <div className="form-grid">
          <Field label="Technician *"><EmployeeSelect value={tech || c.empId || ''} onChange={setTech} none="Choose…" employees={d.employees} testid="svc-tech" /></Field>
          <Field label="Visit date *"><input type="date" min={c.opened} value={visit} onChange={e => setVisit(e.target.value)} data-testid="svc-visit" /></Field>
        </div>
        <Btn disabled={busy || !(tech || c.empId) || !visit} onClick={() => step('schedule', { empId: tech || c.empId, date: visit }, () => 'Visit booked.')} data-testid="svc-schedule">Book visit</Btn>
      </Section>}
      {has('resolve') && !waits.length && <Section title="Resolve">
        <div className="form-grid">
          <Field label="What was done *" wide><input value={resolution} onChange={e => setRes(e.target.value)} placeholder={tAttr('Replaced the driver, tested OK')} data-testid="svc-resolution" /></Field>
          {!free && <Field label="Visit charge (AED, before VAT)" hint="0 for a goodwill visit"><input type="number" min={0} value={charge} onChange={e => setCharge(e.target.value)} data-testid="svc-charge" /></Field>}
        </div>
        {!c.warranty && !c.canCharge && <p className="small muted" data-testid="svc-no-charge">Your role resolves visits at no charge. To invoice the visit, ask Sales or Finance to resolve it.</p>}
        <Btn variant="primary" disabled={busy || !resolution.trim()} onClick={() => step('resolve', { resolution, charge: free ? 0 : charge || '0' }, r => r.invoiceNo ? `Resolved. Visit invoiced as ${r.invoiceNo}.` : c.warranty ? 'Resolved under warranty.' : 'Resolved at no charge.')} data-testid="svc-resolve">Mark resolved</Btn>
      </Section>}
      <History docId={c.id} />
    </Drawer>
  )
}

/** New service call, and Edit of one not yet resolved. The form opens once the call is read, so nothing typed is overwritten. */
export function ServerServiceNew({ editId }: { editId?: string } = {}) {
  return editId ? <ServiceEdit id={editId} /> : <ServiceForm />
}
function ServiceEdit({ id }: { id: string }) {
  const d = useServiceCalls()
  const c = d?.rows.find(x => x.id === id)
  if (!d) return <Drawer title="Edit service call"><p className="muted">Loading…</p></Drawer>
  if (!c?.actions.includes('edit')) return <Drawer title="Edit service call"><p>This call can't be changed: it is already resolved.</p></Drawer>
  return <ServiceForm opened={c} />
}
function ServiceForm({ opened }: { opened?: SServiceCall }) {
  const { idx, busy, serverAct, openDrawer, closeDrawer } = useApp()
  const [c] = useState(opened)
  const [f, setF] = useState(c ? { customerId: c.customerId, issue: c.issue, serial: c.serial ?? '', sku: c.sku ?? '', priority: c.priority } : { customerId: '', issue: '', serial: '', sku: '', priority: 'Medium' as SServiceCall['priority'] })
  const [chk, setChk] = useState<{ serial: string; r: { covered: boolean; note: string; sku?: string; party?: string | null } | null } | null>(null)
  useEffect(() => {
    const serial = f.serial.trim()
    if (!serial) return
    const t = setTimeout(() => { warrantyOnServer(serial).then(r => setChk({ serial, r }), () => setChk({ serial, r: null })) }, 300)
    return () => clearTimeout(t)
  }, [f.serial])
  // the warranty answer shown is only ever the one for the serial typed now
  const w = chk && chk.serial === f.serial.trim() ? chk.r : null
  const ready = f.customerId && f.issue.trim()
  const body = { customerId: f.customerId, issue: f.issue, priority: f.priority, ...(f.serial.trim() ? { serial: f.serial.trim() } : {}), ...(f.sku ? { sku: f.sku } : {}) }
  const customers = idx.data.customers.filter(x => !x.inactive)
  const save = () => c ? void serverAct(() => serviceEditOnServer(c.id, { ...body, rev: c.rev }), r => tf('{name} saved.', { name: r.no })).then(r => { if (r) closeDrawer() })
    : void serverAct(() => serviceCallOnServer(body), r => `Service call ${r.no} opened.`).then(r => { if (r) openDrawer({ kind: 'service', id: r.id }, true) })
  return (
    <Drawer title={c ? tf('Edit {name}', { name: c.no }) : 'New service call'} cancel={!!c} subtitle="A fault or a visit request from a customer. Enter the serial number to check the warranty."
      footer={<Actions><Btn variant="primary" disabled={busy || !ready} onClick={save} data-testid="svc-save">{c ? 'Save changes' : 'Open call'}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer *"><MasterSelect kind="customer" newOnServer allowNew value={f.customerId} onChange={v => setF({ ...f, customerId: v })} testid="svc-customer"><option value="">{tr('Choose…')}</option>{c && !customers.some(x => x.id === c.customerId) && <option value={c.customerId}>{c.customerName}</option>}{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <PartyRating type="customers" id={f.customerId} />}</Field>
        <Field label="Priority *"><select value={f.priority} onChange={e => setF({ ...f, priority: e.target.value as SServiceCall['priority'] })} data-testid="svc-priority">{(['Urgent', 'High', 'Medium', 'Low'] as const).map(p => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Problem *" wide><input value={f.issue} onChange={e => setF({ ...f, issue: e.target.value })} placeholder={tAttr('What the customer reports')} data-testid="svc-issue" /></Field>
        <Field label="Serial number" hint={w ? <span className={w.covered ? 'ok-text' : 'warn-text'} data-testid="svc-warranty">{w.note}{w.party ? ` · sold to ${w.party}` : ''}</span> : 'Optional'}><input value={f.serial} onChange={e => setF({ ...f, serial: e.target.value })} placeholder="DB12-2608-00001" data-testid="svc-serial" /></Field>
        <Field label="Item (if no serial)"><MasterSelect kind="item" newOnServer value={f.sku} onChange={v => setF({ ...f, sku: v })} testid="svc-item"><option value="">—</option><ItemOptions items={idx.data.items} value={f.sku} /></MasterSelect></Field>
      </div>
    </Drawer>
  )
}
