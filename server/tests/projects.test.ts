import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Projects on the server (full test 9 Dec): projects, tasks, timesheets, billing by the hour or by stage, branch scope, cost only for pay/books roles.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = ''
let CUST = '', BR_DXB = '', BR_SHJ = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!; HR = c[4]!
  CUST = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' AND credit_limit=0 ORDER BY id LIMIT 1`)).rows[0]?.id
    ?? (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' ORDER BY credit_limit DESC LIMIT 1`)).rows[0].id
  const br = (await owner.query(`SELECT id, name FROM branch WHERE company_id='marwa' ORDER BY code`)).rows as { id: string; name: string }[]
  BR_DXB = br.find(b => /dubai/i.test(b.name))!.id; BR_SHJ = br.find(b => /sharjah/i.test(b.name))!.id
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10) // Dubai date, as the server checks it

let tm = '', fx = '', task = ''
test('Sales starts a time and materials project in its branch; another branch is refused; the rate is required', async () => {
  assert.equal((await send('/api/projects', { name: 'X', customerId: CUST, branchId: BR_DXB, start: day(-30), end: day(30), billing: 'time', rate: 0 }, SAL)).statusCode, 400)
  assert.equal((await send('/api/projects', { name: 'Sharjah job', customerId: CUST, branchId: BR_SHJ, start: day(-30), end: day(30), billing: 'time', rate: 150 }, SAL)).statusCode, 403)
  const p = await ok(send('/api/projects', { name: 'Office lighting, JLT', customerId: CUST, branchId: BR_DXB, start: day(-30), end: day(30), billing: 'time', rate: 180, budgetCost: 5000 }, SAL)); tm = p.id
  assert.match(p.no, /^PRJ-/)
  const f = await ok(send('/api/projects', { name: 'Warehouse racking, fixed', customerId: CUST, branchId: BR_DXB, start: day(-30), end: day(60), billing: 'fixed', contractValue: 20000 }, OWN)); fx = f.id
})

test('tasks and time: a task moves to in progress with its first hours; 16 hours a day at most; no future days', async () => {
  task = (await ok(send(`/api/projects/${tm}/tasks`, { title: 'Second-fix wiring', empId: 'e4', due: day(7), estHours: 20 }, SAL))).id
  await ok(send('/api/timesheets', { projectId: tm, taskId: task, empId: 'e4', date: day(-2), hours: 8, billable: true }, SAL))
  assert.equal((await send('/api/timesheets', { projectId: tm, empId: 'e4', date: day(-3), hours: 1 }, WH)).statusCode, 404) // a Dubai project is out of a Sharjah role's reach
  await ok(send('/api/timesheets', { projectId: tm, empId: 'e4', date: day(-1), hours: 2.5, billable: false, note: 'site meeting' }, SAL))
  assert.equal((await send('/api/timesheets', { projectId: tm, empId: 'e4', date: day(-2), hours: 9, billable: true }, SAL)).statusCode, 409)
  assert.equal((await send('/api/timesheets', { projectId: tm, empId: 'e4', date: day(1), hours: 1, billable: true }, SAL)).statusCode, 400)
  assert.equal((await send('/api/timesheets', { projectId: tm, taskId: task, empId: 'e4', date: day(-40), hours: 1 }, SAL)).statusCode, 400) // before the start
  const l = await ok(get('/api/projects', SAL))
  const row = l.rows.find((r: { id: string }) => r.id === tm)
  assert.equal(row.hours, '10.50'); assert.equal(row.unbilledHours, '8.00'); assert.equal(row.toBill, '1440.00')
  assert.equal(l.tasks.find((t: { id: string }) => t.id === task).status, 'In progress')
  assert.equal(row.labour, null); assert.equal(l.seesCost, false) // Sales does not see pay
  assert.ok(!row.actions.includes('bill')) // billing is Finance
  const f = await ok(get('/api/projects', FIN))
  assert.ok(Number(f.rows.find((r: { id: string }) => r.id === tm).labour) > 0)
  assert.ok(f.rows.find((r: { id: string }) => r.id === tm).actions.includes('bill'))
})

test('Finance bills the unbilled hours once: an invoice to the customer with VAT; the hours are marked billed', async () => {
  assert.equal((await send(`/api/projects/${tm}/bill`, {}, SAL)).statusCode, 403)
  const b = await ok(send(`/api/projects/${tm}/bill`, {}, FIN))
  assert.match(b.invoiceNo, /^INV-/); assert.equal(b.total, '1512.00'); assert.equal(b.hours, '8.00')
  assert.equal((await send(`/api/projects/${tm}/bill`, {}, FIN)).statusCode, 409)
  const row = (await ok(get('/api/projects', FIN))).rows.find((r: { id: string }) => r.id === tm)
  assert.equal(row.billed, '1440.00'); assert.equal(row.unbilledHours, '0.00'); assert.ok(!row.actions.includes('bill'))
  const j = (await owner.query(`SELECT sum(debit) d, sum(credit) c FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id WHERE j.company_id='marwa' AND j.source_id=$1`, [b.invoiceId])).rows[0]
  assert.equal(Number(j.d), 1512); assert.equal(Number(j.c), 1512)
})

test('fixed price bills stages up to the contract; completing waits for open tasks', async () => {
  assert.equal((await send(`/api/projects/${fx}/bill`, { percent: 0 }, FIN)).statusCode, 400)
  await ok(send(`/api/projects/${fx}/bill`, { percent: 60 }, FIN))
  assert.equal((await send(`/api/projects/${fx}/bill`, { percent: 50 }, FIN)).statusCode, 409)
  await ok(send(`/api/projects/${fx}/bill`, { percent: 40 }, FIN))
  const row = (await ok(get('/api/projects', FIN))).rows.find((r: { id: string }) => r.id === fx)
  assert.equal(row.toBill, '0.00'); assert.ok(!row.actions.includes('bill'))
  assert.equal((await send(`/api/projects/${tm}/status`, { status: 'Completed' }, FIN)).statusCode, 409) // task still open
  await ok(send(`/api/project-tasks/${task}/status`, { status: 'Done' }, SAL))
  await ok(send(`/api/projects/${tm}/status`, { status: 'Completed' }, FIN))
  assert.equal((await send('/api/timesheets', { projectId: tm, empId: 'e4', date: day(0), hours: 1 }, SAL)).statusCode, 409)
  assert.equal((await send(`/api/projects/${tm}/tasks`, { title: 'late', due: day(1) }, SAL)).statusCode, 409)
})

test('HR sees projects and cost; Warehouse (Sharjah only) does not see Dubai projects', async () => {
  const h = await ok(get('/api/projects', HR)); assert.equal(h.seesCost, true)
  const w = await ok(get('/api/projects', WH)); assert.ok(!w.rows.some((r: { id: string }) => r.id === tm))
})

test('a project saved from the form with the cost budget (and the unused rate) left blank is created; HR, who may start a project, gets the customers to choose from', async () => {
  const p = await ok(send('/api/projects', { name: 'Clinic lighting, blank budget', customerId: CUST, branchId: BR_DXB, start: day(0), end: day(20), billing: 'fixed', rate: '', contractValue: '9000', budgetCost: '' }, OWN))
  assert.match(p.no, /^PRJ-/)
  assert.equal((await send('/api/projects', { name: 'Blank rate', customerId: CUST, branchId: BR_DXB, start: day(0), end: day(20), billing: 'time', rate: '' }, OWN)).statusCode, 400)
  const hr = await ok(get('/api/projects', HR))
  assert.equal(hr.canCreate, true); assert.ok(hr.customers.some((c: { id: string }) => c.id === CUST))
  assert.deepEqual((await ok(get('/api/projects', FIN))).customers, [])
})

/* Edit on branches, warehouses, projects and timesheets (25 Dec) */
const change = (method: 'PUT' | 'PATCH', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const proj = async (id: string, cookie: string) => (await ok(get('/api/projects', cookie))).rows.find((r: { id: string }) => r.id === id)
const entry = async (id: string, cookie: string) => (await ok(get('/api/projects', cookie))).entries.find((r: { id: string }) => r.id === id)
const form = (r: any) => ({ rev: r.rev, name: r.name, customerId: r.customerId, branchId: r.branchId, managerId: r.managerId ?? undefined, start: r.start, end: r.end, billing: r.billing, rate: r.rate, contractValue: r.contractValue }) // eslint-disable-line @typescript-eslint/no-explicit-any
const line = (e: any) => ({ rev: e.rev, projectId: e.projectId, taskId: e.taskId ?? undefined, empId: e.empId, date: e.date, hours: e.hours, billable: e.billable, note: e.note }) // eslint-disable-line @typescript-eslint/no-explicit-any

test('a branch and a warehouse are renamed by the Owner only; codes stay and a cost centre made with it before 29 Dec follows the name', async () => {
  await owner.query(`INSERT INTO list_value (company_id, list, code, name, made_for) VALUES ('marwa','cost_centre','SHJ',(SELECT name FROM branch WHERE company_id='marwa' AND id=$1),'branch') ON CONFLICT DO NOTHING`, [BR_SHJ])
  const cc = async () => (await owner.query(`SELECT v.name FROM list_value v JOIN branch b ON b.company_id=v.company_id AND v.code=upper(b.code) WHERE v.company_id='marwa' AND v.list='cost_centre' AND b.id=$1`, [BR_SHJ])).rows[0].name
  await ok(change('PATCH', `/api/branches/${BR_SHJ}`, { name: 'Sharjah' }, OWN))
  const own = await cc() === 'Sharjah'
  for (const c of [FIN, SAL, WH, HR]) assert.equal((await change('PATCH', `/api/branches/${BR_SHJ}`, { name: 'X' }, c)).statusCode, 403)
  await ok(change('PATCH', `/api/branches/${BR_SHJ}`, { name: 'Sharjah Industrial', city: 'Sharjah' }, OWN))
  const b = (await ok(get('/api/branches', OWN))).find((x: { id: string }) => x.id === BR_SHJ)
  assert.equal(b.name, 'Sharjah Industrial'); assert.equal(b.code, 'SHJ'); if (own) assert.equal(await cc(), 'Sharjah Industrial')
  await owner.query(`UPDATE list_value SET name='Own name' WHERE company_id='marwa' AND list='cost_centre' AND code='SHJ'`)
  await ok(change('PATCH', `/api/branches/${BR_SHJ}`, { name: 'Sharjah' }, OWN)); assert.equal(await cc(), 'Own name')
  assert.equal((await ok(get('/api/branches', OWN))).find((x: { id: string }) => x.id === BR_SHJ).city, 'Sharjah') // not wiped when only the name is sent
  const w = b.warehouses[0]
  for (const c of [FIN, SAL, WH, HR]) assert.equal((await change('PATCH', `/api/warehouses/${w.id}`, { name: 'X' }, c)).statusCode, 403)
  assert.equal((await change('PATCH', `/api/warehouses/${w.id}`, { name: ' ' }, OWN)).statusCode, 400)
  assert.equal((await change('PATCH', '/api/warehouses/none', { name: 'X' }, OWN)).statusCode, 404)
  await ok(change('PATCH', `/api/warehouses/${w.id}`, { name: 'Sharjah Store 2' }, OWN))
  const w2 = (await ok(get('/api/branches', OWN))).find((x: { id: string }) => x.id === BR_SHJ).warehouses[0]
  assert.deepEqual(w2, { ...w, name: 'Sharjah Store 2' })
})

test('an open project is edited; an older copy, another branch and a role without create are refused; the hidden budget is kept', async () => {
  const id = (await ok(send('/api/projects', { name: 'Edit me', customerId: CUST, branchId: BR_DXB, start: day(-10), end: day(30), billing: 'time', rate: 100, budgetCost: 5000 }, OWN))).id
  const r = await proj(id, SAL); assert.ok(r.actions.includes('edit')); assert.equal(r.budgetCost, null); assert.deepEqual(r.locks, [])
  assert.ok(!(await proj(id, FIN)).actions.includes('edit')); assert.equal((await change('PUT', `/api/projects/${id}`, form(r), FIN)).statusCode, 403)
  await ok(change('PUT', `/api/projects/${id}`, { ...form(r), name: 'Edited', rate: 120, budgetCost: 1 }, SAL))
  const a = await proj(id, OWN); assert.equal(a.name, 'Edited'); assert.equal(a.rate, '120.00'); assert.equal(a.budgetCost, '5000.00'); assert.equal(a.no, r.no)
  assert.equal((await change('PUT', `/api/projects/${id}`, form(r), OWN)).statusCode, 409) // an older copy
  assert.equal((await change('PUT', `/api/projects/${id}`, { ...form(a), branchId: BR_SHJ }, SAL)).statusCode, 403)
  assert.equal((await change('PUT', `/api/projects/${id}`, { ...form(a), end: day(-20) }, OWN)).statusCode, 400)
  await ok(send('/api/timesheets', { projectId: id, empId: 'e4', date: day(-9), hours: 1 }, SAL))
  assert.equal((await change('PUT', `/api/projects/${id}`, { ...form(a), start: day(-8) }, OWN)).statusCode, 400) // time already logged before
  await ok(change('PUT', `/api/projects/${id}`, { ...form(a), billing: 'fixed', contractValue: 1000, budgetCost: 400 }, OWN))
  const fixed = await proj(id, OWN); assert.equal(fixed.rate, '0.00'); assert.equal(fixed.budgetCost, '400.00')
  await ok(send(`/api/projects/${id}/bill`, { percent: 40 }, FIN))
  const billed = await proj(id, OWN); assert.deepEqual(billed.locks, ['customer', 'branch', 'billing'])
  assert.equal((await change('PUT', `/api/projects/${id}`, { ...form(billed), billing: 'time', rate: 5 }, OWN)).statusCode, 409)
  assert.equal((await change('PUT', `/api/projects/${id}`, { ...form(billed), contractValue: 399 }, OWN)).statusCode, 409)
  await ok(change('PUT', `/api/projects/${id}`, { ...form(billed), contractValue: 1200 }, OWN))
  await ok(send(`/api/projects/${id}/status`, { status: 'On hold' }, OWN)); assert.ok((await proj(id, OWN)).actions.includes('edit'))
  await ok(send(`/api/projects/${id}/status`, { status: 'Open' }, OWN)); await ok(send(`/api/projects/${id}/status`, { status: 'Completed' }, OWN))
  const done = await proj(id, OWN); assert.ok(!done.actions.includes('edit')); assert.equal((await change('PUT', `/api/projects/${id}`, form(done), OWN)).statusCode, 409)
})

test('hours are corrected until invoiced: 16 a day still holds, a moved line needs an open project, muster hours stay', async () => {
  const mk = async (name: string) => (await ok(send('/api/projects', { name, customerId: CUST, branchId: BR_DXB, start: day(-10), end: day(30), billing: 'time', rate: 100 }, OWN))).id as string
  const one = await mk('Time one'), two = await mk('Time two')
  const log = async (hours: number, date = day(-6)) => (await ok(send('/api/timesheets', { projectId: one, empId: 'e4', date, hours, note: 'first' }, SAL))).id as string
  const t1 = await log(8), t2 = await log(6)
  const e = await entry(t1, SAL); assert.equal(e.canEdit, true); assert.equal((await entry(t1, FIN)).canEdit, false)
  assert.equal((await change('PUT', `/api/timesheets/${t1}`, line(e), FIN)).statusCode, 403); assert.equal((await change('PUT', `/api/timesheets/${t1}`, line(e), WH)).statusCode, 404)
  assert.equal((await change('PUT', `/api/timesheets/${t1}`, { ...line(e), hours: 10.5 }, SAL)).statusCode, 409) // 6 + 10.5
  assert.equal((await change('PUT', `/api/timesheets/${t1}`, { ...line(e), date: day(1) }, SAL)).statusCode, 400)
  await ok(change('PUT', `/api/timesheets/${t1}`, { ...line(e), hours: 7.5, projectId: two, note: 'fixed' }, SAL))
  const m = await entry(t1, SAL); assert.equal(m.hours, '7.50'); assert.equal(m.projectId, two); assert.equal(m.note, 'fixed')
  assert.equal((await change('PUT', `/api/timesheets/${t1}`, line(e), SAL)).statusCode, 409) // an older copy
  await ok(send(`/api/projects/${one}/status`, { status: 'On hold' }, OWN))
  assert.equal((await entry(t2, SAL)).canEdit, false); assert.equal((await change('PUT', `/api/timesheets/${t1}`, { ...line(m), projectId: one }, SAL)).statusCode, 409)
  await owner.query(`INSERT INTO checkin (company_id, id, emp_id, work_date, time_in, time_out, source, time_entry_id) VALUES ('marwa','chk-edit','e4',$1,'08:00','15:30','Manual',$2)`, [day(-6), t1])
  const c = await entry(t1, SAL); assert.equal(c.source, 'checkin'); assert.equal((await change('PUT', `/api/timesheets/${t1}`, { ...line(c), date: day(-5) }, SAL)).statusCode, 409)
  await ok(change('PUT', `/api/timesheets/${t1}`, { ...line(c), hours: 7 }, SAL))
  await ok(send(`/api/projects/${two}/bill`, {}, FIN))
  const b = await entry(t1, SAL); assert.equal(b.canEdit, false); assert.equal((await change('PUT', `/api/timesheets/${t1}`, line(b), SAL)).statusCode, 409)
})
