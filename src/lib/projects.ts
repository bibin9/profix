/* Projects with tasks and timesheets, shift rosters, and customer service calls with warranty checks.
   Ideas from ERPNext's Projects (Project, Task, Timesheet, project costing and billing), HR Shift Type and
   Shift Assignment, and Support (Issue, Warranty Claim, Maintenance Visit). The code is our own. */
import type { Data, Employee, Invoice, Project, ProjectTask, ServiceCall, ServicePriority, TimeEntry } from './types'
import { PostingError, VAT_RATE, assertVatOpen, nextNo, type Index } from './engine'
import { fxTag } from './currency'
import { audit } from './approvals'
import type { Unit } from './stock'
import { addDays, round2, today, uid } from './util'

export const PROJ_ACC = { income: '4050' } as const
const fail = (m: string): never => { throw new PostingError(m) }

/* ---------------- projects and tasks ---------------- */
/** Cost of one hour of an employee: monthly package over 208 working hours (48 a week). */
export const hourlyCost = (e?: Employee) => (e ? round2((e.basic + e.housing + e.transport + e.other) / 208) : 0)

export function createProject(d: Data, p: Omit<Project, 'id' | 'no' | 'status'>, by: string): Project {
  if (!p.name.trim()) fail('Name the project.')
  if (!d.customers.find(c => c.id === p.customerId)) fail('Choose the customer.')
  if (p.end < p.start) fail('The end date is before the start.')
  if (p.billing === 'time' && !(p.rate > 0)) fail('Enter the hourly rate charged to the customer.')
  if (p.billing === 'fixed' && !(p.contractValue > 0)) fail('Enter the contract value.')
  const pr: Project = { ...p, name: p.name.trim(), id: uid('prj'), no: nextNo(d, 'PRJ'), status: 'Open' }
  d.projects = [...(d.projects ?? []), pr]
  audit(d, by, pr.id, pr.no, 'Project created', pr.name)
  return pr
}
export function setProjectStatus(d: Data, id: string, status: Project['status'], by: string) {
  const p = (d.projects ?? []).find(x => x.id === id) ?? fail('Project not found.')
  if (status === 'Completed' && (d.tasks ?? []).some(t => t.projectId === id && t.status !== 'Done')) fail('Finish or remove the open tasks first.')
  p.status = status
  audit(d, by, p.id, p.no, `Project ${status.toLowerCase()}`)
}
export function addTask(d: Data, p: { projectId: string; title: string; empId?: string; due: string; estHours: number }, by: string): ProjectTask {
  const pr = (d.projects ?? []).find(x => x.id === p.projectId) ?? fail('Choose the project.')
  if (pr.status !== 'Open') fail(`${pr.no} is ${pr.status.toLowerCase()}.`)
  if (!p.title.trim()) fail('Describe the task.')
  if (!(p.estHours >= 0)) fail('Estimated hours cannot be negative.')
  const t: ProjectTask = { id: uid('tsk'), no: nextNo(d, 'TASK'), projectId: p.projectId, title: p.title.trim(), empId: p.empId || undefined, due: p.due, estHours: p.estHours, status: 'To do' }
  d.tasks = [...(d.tasks ?? []), t]
  audit(d, by, pr.id, pr.no, 'Task added', t.title)
  return t
}
export function setTaskStatus(d: Data, id: string, status: ProjectTask['status'], by: string) {
  const t = (d.tasks ?? []).find(x => x.id === id) ?? fail('Task not found.')
  t.status = status
  audit(d, by, t.projectId, t.no, `Task ${status.toLowerCase()}`, t.title)
}

/* ---------------- timesheets ---------------- */
export function logTime(d: Data, p: { empId: string; projectId: string; taskId?: string; date: string; hours: number; billable: boolean; note: string }, by: string): TimeEntry {
  const emp = d.employees.find(e => e.id === p.empId) ?? fail('Choose the employee.')
  if (emp.status === 'Left') fail(`${emp.name} has left the company.`)
  const pr = (d.projects ?? []).find(x => x.id === p.projectId) ?? fail('Choose the project.')
  if (pr.status !== 'Open') fail(`${pr.no} is ${pr.status.toLowerCase()}: time can no longer be logged.`)
  if (!(p.hours > 0) || p.hours > 16) fail('Hours must be between 0 and 16.')
  if (p.date > today()) fail('Time cannot be logged for a future day.')
  if (p.date < pr.start) fail(`${pr.no} starts on ${pr.start}.`)
  const day = (d.timesheets ?? []).filter(t => t.empId === p.empId && t.date === p.date).reduce((s, t) => s + t.hours, 0)
  if (day + p.hours > 16) fail(`${emp.name} already has ${day} hours on ${p.date}. A day cannot exceed 16.`)
  if (p.taskId && !(d.tasks ?? []).some(t => t.id === p.taskId && t.projectId === p.projectId)) fail('That task belongs to another project.')
  const e: TimeEntry = { id: uid('ts'), empId: p.empId, projectId: p.projectId, taskId: p.taskId || undefined, date: p.date, hours: round2(p.hours), billable: p.billable, note: p.note.trim() }
  d.timesheets = [...(d.timesheets ?? []), e]
  const t = (d.tasks ?? []).find(x => x.id === p.taskId); if (t && t.status === 'To do') t.status = 'In progress'
  void by
  return e
}

/** Hours, costs, billing and margin of a project. Labour is costed at each person's hourly cost; materials are stock issued to it. */
export function projectSummary(idx: Index, id: string) {
  const d = idx.data
  const pr = (d.projects ?? []).find(x => x.id === id)!
  const ts = (d.timesheets ?? []).filter(t => t.projectId === id)
  const emp = new Map(d.employees.map(e => [e.id, e]))
  const hours = round2(ts.reduce((s, t) => s + t.hours, 0)), billableHours = round2(ts.filter(t => t.billable).reduce((s, t) => s + t.hours, 0))
  const unbilled = ts.filter(t => t.billable && !t.invoiceId)
  const unbilledHours = round2(unbilled.reduce((s, t) => s + t.hours, 0))
  const labour = round2(ts.reduce((s, t) => s + t.hours * hourlyCost(emp.get(t.empId)), 0))
  const steIds = new Set((d.stockEntries ?? []).filter(e => e.projectId === id && e.purpose === 'Material Issue').map(e => e.id))
  const materials = round2(idx.sorted.filter(m => steIds.has(m.docId)).reduce((s, m) => s + Math.abs(m.qty) * (idx.movCost.get(m.id) ?? 0), 0))
  const invoices = d.invoices.filter(i => i.projectId === id)
  const billed = round2(invoices.reduce((s, i) => s + i.net, 0))
  const cost = round2(labour + materials)
  const tasks = (d.tasks ?? []).filter(t => t.projectId === id)
  const done = tasks.filter(t => t.status === 'Done').length
  const estHours = tasks.reduce((s, t) => s + t.estHours, 0)
  const toBill = pr.billing === 'time' ? round2(unbilledHours * pr.rate) : round2(Math.max(0, pr.contractValue - billed))
  return { pr, hours, billableHours, unbilledHours, labour, materials, cost, billed, toBill, margin: round2(billed - cost), marginPct: billed ? (billed - cost) / billed : null,
    budgetUsed: pr.budgetCost ? cost / pr.budgetCost : null, progress: tasks.length ? done / tasks.length : 0, tasks: tasks.length, done, estHours, invoices, unbilled }
}

export function serviceInvoice(d: Data, p: { customerId: string; branchId: string; date: string; lines: { description: string; qty: number; price: number }[]; projectId?: string; serviceId?: string }): Invoice {
  const cust = d.customers.find(c => c.id === p.customerId) ?? fail('Customer not found.')
  assertVatOpen(d, p.date, 'The invoice')
  const net = round2(p.lines.reduce((s, l) => s + l.qty * l.price, 0))
  if (!(net > 0)) fail('Nothing to invoice.')
  const zero = cust.vatTreatment === 'zero'
  const vat = zero ? 0 : round2(net * VAT_RATE)
  const inv: Invoice = { id: uid('inv'), no: nextNo(d, 'INV'), date: p.date, dueDate: addDays(p.date, cust.creditDays), customerId: cust.id, branchId: p.branchId, net, vat, total: round2(net + vat), paid: 0,
    serviceLines: p.lines.map(l => ({ ...l, price: round2(l.price) })), ...(p.projectId ? { projectId: p.projectId } : {}), ...(p.serviceId ? { serviceId: p.serviceId } : {}), ...(zero ? { zeroRated: true } : {}), ...fxTag(d, cust, p.date) }
  d.invoices.push(inv)
  return inv
}
/** Time and materials: bill every unbilled billable hour at the project rate. Fixed price: bill a percentage of the contract. */
export function billProject(d: Data, id: string, p: { date?: string; percent?: number }, by: string): Invoice {
  const pr = (d.projects ?? []).find(x => x.id === id) ?? fail('Project not found.')
  const date = p.date ?? today()
  let inv: Invoice
  if (pr.billing === 'time') {
    const open = (d.timesheets ?? []).filter(t => t.projectId === id && t.billable && !t.invoiceId && t.date <= date)
    if (!open.length) fail('There are no unbilled billable hours.')
    const byTask = new Map<string, number>()
    for (const t of open) { const k = (d.tasks ?? []).find(x => x.id === t.taskId)?.title ?? 'General work'; byTask.set(k, (byTask.get(k) ?? 0) + t.hours) }
    inv = serviceInvoice(d, { customerId: pr.customerId, branchId: pr.branchId, date, projectId: id, lines: [...byTask].map(([k, h]) => ({ description: `${pr.name}: ${k} (hours)`, qty: round2(h), price: pr.rate })) })
    for (const t of open) t.invoiceId = inv.id
  } else {
    const billed = d.invoices.filter(i => i.projectId === id).reduce((s, i) => s + i.net, 0)
    const pct = p.percent ?? 0
    if (!(pct > 0 && pct <= 100)) fail('Enter the stage to bill as a percentage of the contract.')
    const amount = round2(pr.contractValue * pct / 100)
    if (amount > pr.contractValue - billed + 0.01) fail(`Only AED ${round2(pr.contractValue - billed).toFixed(2)} of the contract is left to bill.`)
    inv = serviceInvoice(d, { customerId: pr.customerId, branchId: pr.branchId, date, projectId: id, lines: [{ description: `${pr.name}: stage billing ${pct}% of contract`, qty: 1, price: amount }] })
  }
  audit(d, by, pr.id, pr.no, 'Project billed', `${inv.no} · AED ${inv.total.toFixed(2)}`)
  return inv
}

/* ---------------- shifts ---------------- */
export const SHIFT_TYPES = [
  { id: 'sh-am', name: 'Morning', start: '07:00', end: '15:00', color: 'amber' },
  { id: 'sh-pm', name: 'Evening', start: '15:00', end: '23:00', color: 'blue' },
  { id: 'sh-off', name: 'Office', start: '09:00', end: '18:00', color: 'teal' },
]
export function assignShift(d: Data, p: { empId: string; date: string; shiftId: string | '' }, by: string) {
  if (!d.employees.find(e => e.id === p.empId)) fail('Choose the employee.')
  const list = d.shifts ??= []
  const i = list.findIndex(s => s.empId === p.empId && s.date === p.date)
  if (!p.shiftId) { if (i >= 0) list.splice(i, 1); return }
  if (!(d.shiftTypes ?? SHIFT_TYPES).some(s => s.id === p.shiftId)) fail('Unknown shift.')
  if (d.leaves.some(l => l.empId === p.empId && l.status === 'Approved' && l.from <= p.date && l.to >= p.date)) fail('That person is on approved leave that day.')
  if (i >= 0) list[i].shiftId = p.shiftId; else list.push({ id: uid('sa'), empId: p.empId, date: p.date, shiftId: p.shiftId })
  void by
}
/** Copy one week's roster onto the next week. */
export function copyWeek(d: Data, weekStart: string, by: string) {
  const days = [...Array(7)].map((_, i) => addDays(weekStart, i))
  const src = (d.shifts ?? []).filter(s => days.includes(s.date))
  if (!src.length) fail('This week has no shifts to copy.')
  let n = 0
  for (const s of src) { try { assignShift(d, { empId: s.empId, date: addDays(s.date, 7), shiftId: s.shiftId }, by); n++ } catch { /* on leave */ } }
  audit(d, by, 'roster', `Week of ${addDays(weekStart, 7)}`, 'Roster copied', `${n} shifts`)
  return n
}

/* ---------------- service calls ---------------- */
export const SLA_HOURS: Record<ServicePriority, number> = { Urgent: 4, High: 24, Medium: 72, Low: 168 }
export const WARRANTY_MONTHS = 24
/** A serial sold within the warranty period is covered. Units come from stock tracking. */
export function warrantyFor(units: Unit[], serial?: string) {
  if (!serial) return { covered: false, note: 'No serial number: check the invoice' }
  const u = units.find(x => x.serial.toLowerCase() === serial.trim().toLowerCase())
  if (!u) return { covered: false, note: 'Serial number not found' }
  if (!u.out || u.out.kind !== 'ISSUE') return { covered: false, sku: u.sku, note: 'This unit has not been sold' }
  const until = addDays(u.out.date, WARRANTY_MONTHS * 30)
  return { covered: today() <= until, sku: u.sku, until, party: u.out.party, note: today() <= until ? `Under warranty until ${until}` : `Warranty ended ${until}` }
}
export function slaDue(c: ServiceCall) { return new Date(new Date(c.opened + 'T09:00:00').getTime() + SLA_HOURS[c.priority] * 3600000).toISOString().slice(0, 10) }
export function openServiceCall(d: Data, p: { customerId: string; issue: string; sku?: string; serial?: string; priority: ServicePriority; date?: string; warranty?: boolean }, by: string): ServiceCall {
  if (!d.customers.find(c => c.id === p.customerId)) fail('Choose the customer.')
  if (!p.issue.trim()) fail('Describe the problem.')
  const c: ServiceCall = { id: uid('svc'), no: nextNo(d, 'SVC'), customerId: p.customerId, opened: p.date ?? today(), issue: p.issue.trim(), sku: p.sku || undefined, serial: p.serial?.trim() || undefined, priority: p.priority, status: 'Open', warranty: p.warranty }
  d.serviceCalls = [...(d.serviceCalls ?? []), c]
  audit(d, by, c.id, c.no, 'Service call opened', `${c.priority} · ${c.issue}`)
  return c
}
export function scheduleVisit(d: Data, id: string, p: { empId: string; date: string }, by: string) {
  const c = (d.serviceCalls ?? []).find(x => x.id === id) ?? fail('Service call not found.')
  if (c.status === 'Resolved' || c.status === 'Closed') fail(`${c.no} is already ${c.status.toLowerCase()}.`)
  if (!d.employees.find(e => e.id === p.empId)) fail('Choose the technician.')
  if (p.date < c.opened) fail('The visit cannot be before the call was opened.')
  c.empId = p.empId; c.visitDate = p.date; c.status = 'Scheduled'
  audit(d, by, c.id, c.no, 'Visit scheduled', `${d.employees.find(e => e.id === p.empId)?.name} on ${p.date}`)
}
/** Resolve a call; outside warranty a visit charge is invoiced to the customer. */
export function resolveCall(d: Data, id: string, p: { resolution: string; charge: number; date?: string }, by: string) {
  const c = (d.serviceCalls ?? []).find(x => x.id === id) ?? fail('Service call not found.')
  if (c.status === 'Resolved' || c.status === 'Closed') fail(`${c.no} is already ${c.status.toLowerCase()}.`)
  if (!p.resolution.trim()) fail('Say what was done.')
  if (p.charge < 0) fail('The charge cannot be negative.')
  if (c.warranty && p.charge > 0) fail('The item is under warranty: no charge.')
  const date = p.date ?? today()
  c.status = 'Resolved'; c.resolution = p.resolution.trim(); c.resolvedOn = date; c.charge = round2(p.charge)
  if (p.charge > 0) {
    const emp = d.employees.find(e => e.id === c.empId)
    c.invoiceId = serviceInvoice(d, { customerId: c.customerId, branchId: emp?.branchId ?? d.branches[0].id, date, serviceId: c.id, lines: [{ description: `Service visit ${c.no}: ${c.issue}`, qty: 1, price: p.charge }] }).id
  }
  audit(d, by, c.id, c.no, 'Service call resolved', `${c.resolution}${p.charge ? ` · charged AED ${p.charge.toFixed(2)}` : ''}`)
  return c
}
export function closeCall(d: Data, id: string, by: string) {
  const c = (d.serviceCalls ?? []).find(x => x.id === id) ?? fail('Service call not found.')
  if (c.status !== 'Resolved') fail('Resolve the call before closing it.')
  c.status = 'Closed'
  audit(d, by, c.id, c.no, 'Service call closed')
}

/* ---------------- demo data ---------------- */
export function weekStart(date: string) { const d = new Date(date + 'T00:00:00Z'); const k = (d.getUTCDay() + 6) % 7; return addDays(date, -k) }
export function seedProjects(d: Data, T: string, units: Unit[], issue: (p: { sku: string; qty: number; projectId: string; date: string; reason: string }) => void) {
  d.projects = []; d.tasks = []; d.timesheets = []; d.serviceCalls = []; d.shiftTypes = SHIFT_TYPES.map(s => ({ ...s })); d.shifts = []
  const by = 'u1'
  const p1 = createProject(d, { name: 'Al Barsha villa lighting fit-out', customerId: 'c2', branchId: 'BR-DXB', manager: 'e6', start: addDays(T, -60), end: addDays(T, 25), billing: 'fixed', rate: 0, contractValue: 85000, budgetCost: 52000 }, by)
  const p2 = createProject(d, { name: 'Corniche towers lighting maintenance', customerId: 'c3', branchId: 'BR-AUH', manager: 'e7', start: addDays(T, -56), end: addDays(T, 300), billing: 'time', rate: 185, contractValue: 0, budgetCost: 30000 }, by)
  const p3 = createProject(d, { name: 'Sharjah warehouse LED retrofit', customerId: 'c6', branchId: 'BR-SHJ', manager: 'e3', start: addDays(T, -40), end: addDays(T, -5), billing: 'fixed', rate: 0, contractValue: 18500, budgetCost: 9000 }, by)
  const t = (pid: string, title: string, emp: string, due: number, est: number, status: ProjectTask['status']) => { const x = addTask(d, { projectId: pid, title, empId: emp, due: addDays(T, due), estHours: est }, by); x.status = status; return x }
  const a1 = t(p1.id, 'Site survey and lighting layout', 'e6', -50, 16, 'Done'), a2 = t(p1.id, 'First fix: cabling and back boxes', 'e8', -20, 60, 'Done'), a3 = t(p1.id, 'Second fix: fittings and drivers', 'e10', 10, 70, 'In progress'); t(p1.id, 'Testing, commissioning and handover', 'e6', 24, 12, 'To do')
  const b1 = t(p2.id, 'Monthly inspection rounds', 'e12', 300, 0, 'In progress'), b2 = t(p2.id, 'Emergency call-outs', 'e14', 300, 0, 'In progress')
  const c1 = t(p3.id, 'Remove old fittings', 'e10', -30, 40, 'Done'), c2 = t(p3.id, 'Install LED high bays', 'e3', -10, 60, 'In progress')
  const log = (pid: string, task: ProjectTask, emp: string, from: number, to: number, hours: number, billable = true) => {
    for (let k = from; k <= to; k++) { const day = addDays(T, -k); const wd = new Date(day + 'T00:00:00Z').getUTCDay(); if (wd === 0 || wd === 6) continue
      if ((k * 7 + emp.length) % 5 === 0) continue
      try { logTime(d, { empId: emp, projectId: pid, taskId: task.id, date: day, hours, billable, note: task.title }, by) } catch { /* outside the project dates */ } }
  }
  log(p1.id, a1, 'e6', 52, 58, 3); log(p1.id, a2, 'e8', 22, 45, 6); log(p1.id, a2, 'e9', 25, 40, 4); log(p1.id, a3, 'e10', 1, 20, 7)
  log(p2.id, b1, 'e12', 2, 55, 2.5); log(p2.id, b2, 'e14', 3, 50, 1.5); log(p2.id, b1, 'e7', 10, 30, 1, false)
  log(p3.id, c1, 'e10', 30, 38, 8); log(p3.id, c2, 'e3', 6, 28, 8); log(p3.id, c2, 'e14', 8, 26, 6)
  for (const [pid, sku, qty, days, why] of [[p1.id, 'LED-18', 24, 30, 'Downlights for Al Barsha villa'], [p1.id, 'SKT-13A', 40, 38, 'Sockets for Al Barsha villa'], [p3.id, 'FLD-50', 18, 20, 'High bays for Sharjah retrofit']] as [string, string, number, number, string][])
    try { issue({ sku, qty, projectId: pid, date: addDays(T, -days), reason: why }) } catch { /* not enough stock */ }
  // billing: 40% stage on the villa, and the maintenance hours to the end of last month
  try { billProject(d, p1.id, { date: addDays(T, -21), percent: 40 }, 'u2') } catch { /* */ }
  try { billProject(d, p2.id, { date: addDays(`${T.slice(0, 7)}-01`, -1) }, 'u2') } catch { /* */ }
  try { billProject(d, p3.id, { date: addDays(T, -12), percent: 50 }, 'u2') } catch { /* */ }
  // shift roster: warehouse and logistics on morning or evening shifts six days a week, the office five days
  const floor = d.employees.filter(e => (e.department === 'Warehouse' || e.department === 'Logistics') && e.status !== 'Left')
  const office = d.employees.filter(e => !floor.includes(e) && e.status !== 'Left')
  for (const w of [-7, 0]) {
    const ws = addDays(weekStart(T), w)
    for (let i = 0; i < 7; i++) {
      const day = addDays(ws, i), wd = new Date(day + 'T00:00:00Z').getUTCDay()
      floor.forEach((e, k) => { if (wd !== 0) try { assignShift(d, { empId: e.id, date: day, shiftId: (k + w / 7) % 2 === 0 ? 'sh-am' : 'sh-pm' }, by) } catch { /* on leave */ } })
      if (wd !== 0 && wd !== 6) office.forEach(e => { try { assignShift(d, { empId: e.id, date: day, shiftId: 'sh-off' }, by) } catch { /* on leave */ } })
    }
  }
  // service calls: under warranty, outside warranty and charged, urgent and late, closed
  const sold = units.filter(u => u.out?.kind === 'ISSUE')
  const cust = (u?: Unit) => d.customers.find(c => c.name === u?.out?.party)?.id ?? 'c1'
  const s1 = sold[0], s2 = sold[sold.length - 1]
  const k1 = openServiceCall(d, { customerId: cust(s1), issue: 'Distribution board tripping when the AC starts', sku: s1?.sku, serial: s1?.serial, priority: 'High', date: addDays(T, -2), warranty: true }, 'u4')
  scheduleVisit(d, k1.id, { empId: 'e8', date: addDays(T, 1) }, 'u1')
  openServiceCall(d, { customerId: 'c5', issue: 'Lobby chandelier flickering before an event tonight', priority: 'Urgent', date: addDays(T, -1) }, 'u4')
  const k3 = openServiceCall(d, { customerId: 'c7', issue: 'Three floodlights not switching on after storm', sku: 'FLD-50', priority: 'Medium', date: addDays(T, -9), warranty: false }, 'u4')
  scheduleVisit(d, k3.id, { empId: 'e14', date: addDays(T, -7) }, 'u1'); resolveCall(d, k3.id, { resolution: 'Replaced water-damaged drivers and resealed the housings', charge: 450, date: addDays(T, -7) }, 'u1')
  const k4 = openServiceCall(d, { customerId: cust(s2), issue: 'Breaker label missing on board', sku: s2?.sku, serial: s2?.serial, priority: 'Low', date: addDays(T, -20), warranty: true }, 'u4')
  scheduleVisit(d, k4.id, { empId: 'e10', date: addDays(T, -18) }, 'u1'); resolveCall(d, k4.id, { resolution: 'Labels printed and fixed', charge: 0, date: addDays(T, -18) }, 'u1'); closeCall(d, k4.id, 'u1')
  openServiceCall(d, { customerId: 'c9', issue: 'Quote for annual maintenance of classroom lighting', priority: 'Low', date: addDays(T, -4) }, 'u4')
}
