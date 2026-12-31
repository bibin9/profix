import { ProgressStrip, projectSteps } from './ProgressPanel'
import { t as tx, tAttr } from '../lib/i18n'
import { ItemOptions } from '../components/LazyOptions'
import { useState } from 'react'
import { ProfileLink } from '../components/ProfileLink'
import { MasterSelect } from '../components/MasterSelect'
import { useApp } from '../lib/store'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow } from '../components/ui'
import { Btn, Actions } from './common'
import { History } from '../components/Approvals'
import { CustomFieldsSection } from '../components/Customize'
import { createProject, setProjectStatus, addTask, logTime, projectSummary, billProject, hourlyCost, openServiceCall, scheduleVisit, resolveCall, closeCall, warrantyFor, slaDue } from '../lib/projects'
import { tracking } from '../lib/stock'
import type { ServicePriority } from '../lib/types'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { PartyRating } from './PartyRating'

export function ProjectView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer, can } = useApp()
  const [pctIn, setPct] = useState('25')
  const [task, setTask] = useState({ title: '', empId: '', due: addDays(today(), 14), est: '8' })
  const p = (idx.data.projects ?? []).find(x => x.id === id)
  if (!p) return <Drawer title="Project not found"><p>This project no longer exists.</p></Drawer>
  const s = projectSummary(idx, id)
  const emp = (e?: string) => idx.data.employees.find(x => x.id === e)?.name ?? '—'
  const tasks = (idx.data.tasks ?? []).filter(t => t.projectId === id)
  const ts = (idx.data.timesheets ?? []).filter(t => t.projectId === id)
  const byPerson = [...new Set(ts.map(t => t.empId))].map(e => ({ e, h: ts.filter(t => t.empId === e).reduce((a, t) => a + t.hours, 0) })).sort((a, b) => b.h - a.h)
  return (
    <Drawer wide title={<>{p.no} <StatusBadge status={p.status} /></>} subtitle={<>{p.name} · <ProfileLink type="customers" id={p.customerId} /> · managed by {emp(p.manager)}</>}
      head={<ProgressStrip items={[['Started', fmtDate(p.start)], ['Due', fmtDate(p.end)], ['Tasks done', `${s.done} / ${s.tasks} · ${Math.round(s.progress * 100)}%`], ['Hours logged', `${s.hours} (${s.billableHours} billable)`], ['Billing', p.billing === 'time' ? 'Time and materials' : 'Fixed price, by stage'], ['Cost centre', idx.branches.get(p.branchId)?.name ?? ''], ['Still to bill', fmtAED(s.toBill)]]} bar={[{ label: 'Started', sub: fmtDate(p.start), state: 'done' }, { label: `${Math.round(s.progress * 100)}% of tasks done`, sub: `${s.done} of ${s.tasks}`, state: s.progress >= 1 ? 'done' : 'current' }, { label: 'Due', sub: fmtDate(p.end), state: p.status === 'Completed' ? 'done' : 'todo' }]} steps={projectSteps(p, s)} testid="project-progress" />}
      aside={<AsideBlock title="Money"><AsideRow label={p.billing === 'time' ? 'Rate' : 'Contract'}>{p.billing === 'time' ? `${fmtAED(p.rate)} / h` : fmtAED(p.contractValue)}</AsideRow><AsideRow label="Billed">{fmtAED(s.billed)}</AsideRow><AsideRow label="Labour">{fmtAED(s.labour)}</AsideRow><AsideRow label="Materials">{fmtAED(s.materials)}</AsideRow><AsideRow label="Margin">{fmtAED(s.margin)}</AsideRow><AsideRow label="Budget used">{s.budgetUsed == null ? '—' : `${Math.round(s.budgetUsed * 100)}% of ${fmtAED(p.budgetCost)}`}</AsideRow></AsideBlock>}
      footer={p.status === 'Open' ? <Actions>
        <Btn perm={['projects', 'create']} onClick={() => openDrawer({ kind: 'time-new', projectId: p.id })} data-testid="prj-log">Log time</Btn>
        <Btn perm={['projects', 'post']} disabled={busy} onClick={() => act(d => setProjectStatus(d, p.id, 'Completed', user.id), `${p.no} completed.`)} data-testid="prj-complete">Mark completed</Btn>
      </Actions> : undefined}>
      {(s.budgetUsed ?? 0) > s.progress + 0.15 && <p className="banner warn small" data-testid="prj-over">Cost is at {Math.round((s.budgetUsed ?? 0) * 100)}% of budget with {Math.round(s.progress * 100)}% of the tasks done.</p>}
      {p.status === 'Open' && <Section title="Bill the customer">
        {p.billing === 'time'
          ? <><p className="small">{s.unbilledHours} billable hours not yet invoiced, at {fmtAED(p.rate)} an hour: <b>{fmtAED(s.toBill)}</b> before VAT.</p>
            <Btn perm={['projects', 'post']} variant="primary" disabled={busy || !s.unbilledHours} onClick={() => act(d => billProject(d, p.id, {}, user.id), `Invoice raised for ${s.unbilledHours} hours.`)} data-testid="prj-bill">Invoice unbilled hours</Btn></>
          : <div className="inline-form"><Field label="Stage to bill (% of contract)" hint={`${fmtAED(s.toBill)} left of ${fmtAED(p.contractValue)}`}><input type="number" min={1} max={100} value={pctIn} onChange={e => setPct(e.target.value)} data-testid="prj-pct" /></Field>
            <Btn perm={['projects', 'post']} variant="primary" disabled={busy} onClick={() => act(d => billProject(d, p.id, { percent: Number(pctIn) }, user.id), `Stage invoice raised for ${pctIn}% of the contract.`)} data-testid="prj-bill">Invoice this stage</Btn></div>}
        {s.invoices.length > 0 && <div className="mt">{s.invoices.map(i => <div key={i.id} className="wh-row small"><button className="link" onClick={() => openDrawer({ kind: 'invoice', id: i.id })}>{i.no}</button><span>{fmtDate(i.date)} · {fmtAED(i.total)}</span></div>)}</div>}
      </Section>}
      <Section title={`Tasks (${tasks.length})`}>
        <div className="dt-wrap"><table className="dt compact dt-stack"><thead><tr><th>{tx('Task')}</th><th>{tx('Who')}</th><th>{tx('Due')}</th><th className="num">{tx('Hours')}</th><th>{tx('Status')}</th></tr></thead>
          <tbody>{tasks.map(t => <tr key={t.id}><td>{t.title}</td><td data-stack-label={tx('Who')}>{emp(t.empId)}</td><td data-stack-label={tx('Due')}>{fmtDate(t.due)}</td><td data-stack-label={tx('Hours')} className="num">{ts.filter(x => x.taskId === t.id).reduce((a, x) => a + x.hours, 0)}{t.estHours ? ` / ${t.estHours}` : ''}</td><td data-stack-label={tx('Status')}><StatusBadge status={t.status} /></td></tr>)}</tbody></table></div>
        {p.status === 'Open' && can('projects', 'create') && <div className="form-grid mt">
          <Field label="New task"><input value={task.title} onChange={e => setTask({ ...task, title: e.target.value })} placeholder={tAttr('e.g. Install emergency lights')} data-testid="task-title" /></Field>
          <Field label="Who"><select value={task.empId} onChange={e => setTask({ ...task, empId: e.target.value })}><option value="">{tx('Unassigned')}</option>{idx.data.employees.filter(e => e.status !== 'Left').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
          <Field label="Due"><input type="date" value={task.due} onChange={e => setTask({ ...task, due: e.target.value })} /></Field>
          <Field label="Estimated hours"><input type="number" min={0} value={task.est} onChange={e => setTask({ ...task, est: e.target.value })} /></Field>
          <Btn perm={['projects', 'create']} disabled={busy} onClick={() => { if (act(d => addTask(d, { projectId: p.id, title: task.title, empId: task.empId, due: task.due, estHours: Number(task.est) || 0 }, user.id), 'Task added.')) setTask({ ...task, title: '' }) }} data-testid="task-add">Add task</Btn>
        </div>}
      </Section>
      <Section title="Who worked on it">
        {byPerson.length === 0 ? <p className="muted small">No time logged yet.</p> : byPerson.map(x => { const e = idx.data.employees.find(y => y.id === x.e); return <div key={x.e} className="wh-row small"><span>{e?.name} · {e?.designation}</span><span>{x.h} h · {fmtAED(x.h * hourlyCost(e))}</span></div> })}
      </Section>
      <CustomFieldsSection doctype="project" id={p.id} perm={['projects', 'create']} />
      <History docId={p.id} />
    </Drawer>
  )
}

export function ProjectNew() {
  const { idx, act, user, busy, openDrawer } = useApp()
  const t = today()
  const [f, setF] = useState({ name: '', customerId: '', branchId: idx.data.branches[0]?.id ?? '', manager: idx.data.employees[0]?.id ?? '', start: t, end: addDays(t, 60), billing: 'fixed' as 'fixed' | 'time', rate: '180', contractValue: '', budgetCost: '' })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(s => ({ ...s, [k]: e.target.value }))
  const save = () => { let id = ''; if (act(d => { id = createProject(d, { ...f, rate: Number(f.rate) || 0, contractValue: Number(f.contractValue) || 0, budgetCost: Number(f.budgetCost) || 0 }, user.id).id }, 'Project created. Add tasks and log time against it.')) openDrawer({ kind: 'project', id }, true) }
  return (
    <Drawer title="New project" subtitle="A job for a customer, billed by the hour or as a fixed price in stages."
      footer={<Actions><Btn perm={['projects', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="project-save">Create project</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Name" required><input value={f.name} onChange={set('name')} placeholder={tAttr('Office lighting upgrade, JLT')} data-testid="project-name" /></Field>
        <Field label="Customer" required><MasterSelect kind="customer" allowNew value={f.customerId} onChange={v => set('customerId')({ target: { value: v } })} testid="project-customer"><option value="">{tx('Choose…')}</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <PartyRating type="customers" id={f.customerId} />}</Field>
        <Field label="Branch (cost centre)"><select value={f.branchId} onChange={set('branchId')}>{idx.data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Project manager"><select value={f.manager} onChange={set('manager')}>{idx.data.employees.filter(e => e.status !== 'Left').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="Start"><input type="date" value={f.start} onChange={set('start')} /></Field>
        <Field label="End"><input type="date" value={f.end} onChange={set('end')} /></Field>
        <Field label="Billing"><select value={f.billing} onChange={set('billing')} data-testid="project-billing"><option value="fixed">Fixed price, billed in stages</option><option value="time">Time and materials, by the hour</option></select></Field>
        {f.billing === 'time' ? <Field label="Rate per hour (AED)"><input type="number" min={0} value={f.rate} onChange={set('rate')} data-testid="project-rate" /></Field>
          : <Field label="Contract value (AED)"><input type="number" min={0} value={f.contractValue} onChange={set('contractValue')} data-testid="project-value" /></Field>}
        <Field label="Cost budget (AED)" hint="Labour and materials you expect to spend"><input type="number" min={0} value={f.budgetCost} onChange={set('budgetCost')} /></Field>
      </div>
    </Drawer>
  )
}

export function TimeNew({ projectId }: { projectId?: string }) {
  const { idx, act, user, busy, closeDrawer } = useApp()
  const open = (idx.data.projects ?? []).filter(p => p.status === 'Open')
  const [f, setF] = useState({ projectId: projectId ?? open[0]?.id ?? '', taskId: '', empId: idx.data.employees.find(e => e.department === 'Warehouse')?.id ?? '', date: today(), hours: '8', billable: true, note: '' })
  const tasks = (idx.data.tasks ?? []).filter(t => t.projectId === f.projectId && t.status !== 'Done')
  const save = () => { if (act(d => logTime(d, { ...f, hours: Number(f.hours) }, user.id), `${f.hours} hours logged.`)) closeDrawer() }
  return (
    <Drawer title="Log time" subtitle="Hours worked on a project. Billable hours on time and materials jobs are invoiced later."
      footer={<Actions><Btn perm={['projects', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="time-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Project"><select value={f.projectId} onChange={e => setF({ ...f, projectId: e.target.value, taskId: '' })} data-testid="time-project">{open.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>)}</select></Field>
        <Field label="Task"><select value={f.taskId} onChange={e => setF({ ...f, taskId: e.target.value })} data-testid="time-task"><option value="">{tx('General')}</option>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>
        <Field label="Person"><select value={f.empId} onChange={e => setF({ ...f, empId: e.target.value })} data-testid="time-emp">{idx.data.employees.filter(e => e.status !== 'Left').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="Date"><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Hours"><input type="number" min={0} max={16} step={0.5} value={f.hours} onChange={e => setF({ ...f, hours: e.target.value })} data-testid="time-hours" /></Field>
        <Field label="Billable"><select value={f.billable ? 'y' : 'n'} onChange={e => setF({ ...f, billable: e.target.value === 'y' })}><option value="y">Billable to the customer</option><option value="n">Internal</option></select></Field>
        <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={tAttr('What was done')} /></Field>
      </div>
    </Drawer>
  )
}

export function ServiceView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer } = useApp()
  const [tech, setTech] = useState(idx.data.employees.find(e => e.department === 'Warehouse')?.id ?? '')
  const [visit, setVisit] = useState(addDays(today(), 1))
  const [resolution, setRes] = useState('')
  const [charge, setCharge] = useState('350')
  const c = (idx.data.serviceCalls ?? []).find(x => x.id === id)
  if (!c) return <Drawer title="Service call not found"><p>This call no longer exists.</p></Drawer>
  const due = slaDue(c), late = (c.status === 'Open' || c.status === 'Scheduled') && due < today()
  const steps = [{ label: 'Opened', sub: fmtDate(c.opened), state: 'done' as const }, { label: 'Visit booked', sub: c.visitDate ? fmtDate(c.visitDate) : '', state: c.visitDate ? 'done' as const : 'current' as const },
    { label: 'Resolved', sub: c.resolvedOn ? fmtDate(c.resolvedOn) : '', state: c.resolvedOn ? 'done' as const : c.visitDate ? 'current' as const : 'todo' as const }, { label: 'Closed', state: c.status === 'Closed' ? 'done' as const : 'todo' as const }]
  return (
    <Drawer wide title={<>{c.no} <StatusBadge status={c.status} /> <StatusBadge status={c.priority} /></>} subtitle={<><ProfileLink type="customers" id={c.customerId} /></>} head={<ProgressStrip bar={steps} items={[['Opened', fmtDate(c.opened)], ['Problem', c.issue], ['Item', c.sku ?? '—'], ['Serial number', c.serial ?? '—'], ['Technician', idx.data.employees.find(e => e.id === c.empId)?.name ?? '—'], ['Visit', c.visitDate ? fmtDate(c.visitDate) : '—'], ['Resolution', c.resolution ?? '—'], !!c.resolvedOn && ['Resolved', fmtDate(c.resolvedOn)]]} steps={steps} testid="service-progress" />}
      aside={<AsideBlock title="Response"><AsideRow label="Respond by">{fmtDate(due)}</AsideRow><AsideRow label="Warranty">{c.warranty ? 'Covered' : c.warranty === false ? 'Not covered' : 'Not checked'}</AsideRow>{c.charge ? <AsideRow label="Charged">{fmtAED(c.charge)}</AsideRow> : null}</AsideBlock>}
      footer={c.status === 'Resolved' ? <Actions><Btn perm={['projects', 'create']} variant="primary" disabled={busy} onClick={() => act(d => closeCall(d, c.id, user.id), `${c.no} closed.`)} data-testid="svc-close">Close call</Btn></Actions> : undefined}>
      {late && <p className="banner warn small" data-testid="svc-late">Past the response time for a {c.priority.toLowerCase()} call ({fmtDate(due)}).</p>}
      {c.invoiceId && <p className="small"><button className="link" onClick={() => openDrawer({ kind: 'invoice', id: c.invoiceId! })}>{tx('Open the visit invoice')}</button></p>}
      {(c.status === 'Open' || c.status === 'Scheduled') && <Section title={c.status === 'Open' ? 'Book a visit' : 'Change the visit'}>
        <div className="form-grid">
          <Field label="Technician"><select value={tech} onChange={e => setTech(e.target.value)} data-testid="svc-tech">{idx.data.employees.filter(e => e.status !== 'Left').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
          <Field label="Visit date"><input type="date" value={visit} onChange={e => setVisit(e.target.value)} /></Field>
        </div>
        <Btn perm={['projects', 'create']} disabled={busy} onClick={() => act(d => scheduleVisit(d, c.id, { empId: tech, date: visit }, user.id), 'Visit booked.')} data-testid="svc-schedule">Book visit</Btn>
      </Section>}
      {(c.status === 'Open' || c.status === 'Scheduled') && <Section title="Resolve">
        <div className="form-grid">
          <Field label="What was done" wide><input value={resolution} onChange={e => setRes(e.target.value)} placeholder={tAttr('Replaced the driver, tested OK')} data-testid="svc-resolution" /></Field>
          {!c.warranty && <Field label="Visit charge (AED, before VAT)" hint="0 for a goodwill visit"><input type="number" min={0} value={charge} onChange={e => setCharge(e.target.value)} data-testid="svc-charge" /></Field>}
        </div>
        <Btn perm={['projects', 'create']} variant="primary" disabled={busy} onClick={() => act(d => resolveCall(d, c.id, { resolution, charge: c.warranty ? 0 : Number(charge) || 0 }, user.id), c.warranty ? 'Resolved under warranty.' : 'Resolved. The visit is invoiced.')} data-testid="svc-resolve">Mark resolved</Btn>
      </Section>}
      <History docId={c.id} />
    </Drawer>
  )
}

export function ServiceNew() {
  const { idx, act, user, busy, openDrawer } = useApp()
  const [f, setF] = useState({ customerId: '', issue: '', serial: '', sku: '', priority: 'Medium' as ServicePriority })
  const units = tracking(idx).units
  const w = f.serial ? warrantyFor(units, f.serial) : null
  const save = () => { let id = ''; if (act(d => { id = openServiceCall(d, { ...f, sku: f.sku || w?.sku, warranty: w ? w.covered : undefined }, user.id).id }, 'Service call opened.')) openDrawer({ kind: 'service', id }, true) }
  return (
    <Drawer title="New service call" subtitle="A fault or a visit request from a customer. Enter the serial number to check the warranty."
      footer={<Actions><Btn perm={['projects', 'create']} variant="primary" disabled={busy} onClick={save} data-testid="svc-save">Open call</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer" required><MasterSelect kind="customer" allowNew value={f.customerId} onChange={v => setF({ ...f, customerId: v })} testid="svc-customer"><option value="">{tx('Choose…')}</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <PartyRating type="customers" id={f.customerId} />}</Field>
        <Field label="Priority"><select value={f.priority} onChange={e => setF({ ...f, priority: e.target.value as ServicePriority })} data-testid="svc-priority">{(['Urgent', 'High', 'Medium', 'Low'] as const).map(p => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Problem" wide required><input value={f.issue} onChange={e => setF({ ...f, issue: e.target.value })} placeholder={tAttr('What the customer reports')} data-testid="svc-issue" /></Field>
        <Field label="Serial number" hint={w ? <span className={w.covered ? 'ok-text' : 'warn-text'} data-testid="svc-warranty">{w.note}{w.party ? ` · sold to ${w.party}` : ''}</span> : 'Optional'}><input value={f.serial} onChange={e => setF({ ...f, serial: e.target.value })} placeholder="DB12-2608-00001" data-testid="svc-serial" /></Field>
        <Field label="Item (if no serial)"><MasterSelect kind="item" newOnServer value={f.sku} onChange={v => setF({ ...f, sku: v })}><option value="">—</option><ItemOptions items={idx.data.items} value={f.sku} /></MasterSelect></Field>
      </div>
    </Drawer>
  )
}
