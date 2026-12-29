import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/* 27 Dec (client): every entry screen has Edit and Delete. Each kind of record that had no Delete can be deleted by the role that
   may create it, in its own branch, while nothing was made from it; otherwise it is kept with its reason. Audited each time. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
let CUST = '', EMP = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  CUST = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' ORDER BY id LIMIT 1`)).rows[0].id
  EMP = (await owner.query(`SELECT id FROM employee WHERE company_id='marwa' AND status='Active' AND branch_id='BR-DXB' ORDER BY id LIMIT 1`)).rows[0].id
})
after(async () => teardown?.())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object, status = 200): Promise<Row> => {
  const r = await app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) }); assert.equal(r.statusCode, status, `${method} ${url} as ${who}: ${r.body}`); return r.json() }
const post = (url: string, who: string, body: object = {}) => call('POST', url, who, body)
const check = (type: string, id: string, who: string) => call('GET', `/records/${type}/${id}/dependents`, who)
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const month = (back: number) => { const [y, m] = today().split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) - back; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const left = async (table: string, id: string) => (await owner.query(`SELECT 1 FROM ${table} WHERE company_id='marwa' AND id=$1`, [id])).rowCount
/** Deleted by who, refused (403) to each of not, and not found by each of hidden; the audit trail keeps a note. */
const goes = async (type: string, table: string, id: string, who: string, not: string[] = [], hidden: string[] = []) => {
  for (const x of not) { assert.equal((await check(type, id, x)).allowed, false, `${type} is offered to ${x}`); await call('DELETE', `/records/${type}/${id}`, x, undefined, 403) }
  for (const x of hidden) await call('DELETE', `/records/${type}/${id}`, x, undefined, 404)
  const c = await check(type, id, who); assert.equal(c.deletable, true, JSON.stringify(c))
  await call('DELETE', `/records/${type}/${id}`, who); assert.equal(await left(table, id), 0)
  assert.equal((await owner.query(`SELECT 1 FROM audit_log WHERE company_id='marwa' AND action='delete' AND entity_id=$1`, [id])).rowCount, 1, `${type}: no audit note`)
}
/** Kept: not offered as a step, says why, and the server refuses it. */
const stays = async (type: string, table: string, id: string, who: string, why: RegExp) => {
  const c = await check(type, id, who); assert.equal(c.deletable, false); assert.match(String(c.reason), why); assert.doesNotMatch(String(c.reason), /undefined|null/)
  await call('DELETE', `/records/${type}/${id}`, who, undefined, 409); assert.equal(await left(table, id), 1)
}

test('a branch nothing uses, with the cost centre made with it before 29 Dec; one in use stays', async () => {
  const b = await post('/branches', 'layla', { code: 'FUJ', name: 'Fujairah', city: 'Fujairah' })
  assert.equal((await owner.query(`SELECT 1 FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND code='FUJ'`)).rowCount, 0) // none is made any more
  await owner.query(`INSERT INTO list_value (company_id, list, code, name, made_for) VALUES ('marwa','cost_centre','FUJ','Fujairah','branch')`)
  await goes('branch', 'branch', b.id, 'layla', ['arjun', 'mariam'], ['aisha', 'yousuf'])
  assert.equal((await owner.query(`SELECT 1 FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND code='FUJ'`)).rowCount, 0)
  const c = await check('branch', 'BR-DXB', 'layla'); assert.equal(c.deletable, false); assert.ok(c.blockers.length)
  await call('DELETE', '/records/branch/BR-DXB', 'layla', undefined, 409)
})

test('an employee just added; one with a claim stays', async () => {
  const e = await post('/employees', 'mariam', { name: 'Typed Twice', branchId: 'BR-DXB', joinDate: day(-5), basic: '3000', payMethod: 'cash', docsLater: true })
  await goes('employee', 'employee', e.id, 'mariam', ['arjun'], ['yousuf'])
  await post('/expense-claims', 'mariam', { empId: EMP, lines: [{ account: '6100', description: 'Parking', amount: '20' }] })
  const c = await check('employee', EMP, 'mariam'); assert.equal(c.deletable, false); assert.ok(c.blockers.length); await call('DELETE', `/records/employee/${EMP}`, 'mariam', undefined, 409)
})

test('leads, follow-ups, complaints, campaigns and contacts', async () => {
  const lead = async () => post('/leads', 'aisha', { name: `Lead ${Math.random().toString(36).slice(2, 8)}`, source: 'Website', phone: `+97150${Math.floor(1e6 + Math.random() * 8e6)}`, items: [{ sku: (await owner.query(`SELECT sku FROM item WHERE company_id='marwa' AND active ORDER BY sku LIMIT 1`)).rows[0].sku, qty: 2 }] })
  await goes('lead', 'crm_lead', (await lead()).id, 'aisha')
  const l = await lead(), act = (more: object = {}) => post('/activities', 'aisha', { type: 'Call', subject: 'Ring back', due: day(1), related: { kind: 'lead', id: l.id }, ...more })
  const a = await act(); await stays('lead', 'crm_lead', l.id, 'aisha', /./)
  await goes('activity', 'crm_activity', a.id, 'aisha')
  const done = await act(); await post(`/activities/${done.id}/complete`, 'aisha', { outcome: 'Spoke' }); await stays('activity', 'crm_activity', done.id, 'aisha', /done/)

  const tk = () => post('/tickets', 'aisha', { customerId: CUST, subject: 'Lamp broken', category: 'faulty', priority: 'High', branchId: 'BR-DXB' })
  const t = await tk(); await post(`/tickets/${t.id}/notes`, 'aisha', { body: 'Photo asked' }); await goes('ticket', 'crm_ticket', t.id, 'aisha')
  const t2 = await tk(); await post(`/tickets/${t2.id}/visit`, 'aisha'); await stays('ticket', 'crm_ticket', t2.id, 'aisha', /./)

  const cb = { name: 'Expo stand', channel: 'Exhibition', start: day(0), end: day(5), budget: 1000 }
  await goes('campaign', 'crm_campaign', (await post('/campaigns', 'aisha', cb)).id, 'aisha')
  const spent = await post('/campaigns', 'aisha', { ...cb, name: 'Expo two' }); await post(`/campaigns/${spent.id}/spend`, 'aisha', { amount: 50 }); await stays('campaign', 'crm_campaign', spent.id, 'aisha', /spent/)
  const k = await post('/contacts', 'aisha', { name: 'Wrong Person', partyId: CUST, phone: '+971501239876' }); await goes('contact', 'crm_contact', k.id, 'aisha')
})

test('projects, tasks, hours, service calls and estimates', async () => {
  const pr = () => post('/projects', 'aisha', { name: 'Fit-out', customerId: CUST, branchId: 'BR-DXB', start: day(-2), end: day(20), billing: 'time', rate: '100' })
  await goes('project', 'project', (await pr()).id, 'aisha', ['arjun'], ['yousuf'])
  const p = await pr(), t = await post(`/projects/${p.id}/tasks`, 'aisha', { title: 'Wiring', due: day(3) })
  const h = await post('/timesheets', 'aisha', { projectId: p.id, taskId: t.id, empId: EMP, date: today(), hours: 3 })
  await stays('project', 'project', p.id, 'aisha', /./); await stays('project_task', 'project_task', t.id, 'aisha', /./)
  await goes('time_entry', 'time_entry', h.id, 'aisha', ['arjun'], ['yousuf']); await goes('project_task', 'project_task', t.id, 'aisha', ['arjun'], ['yousuf']); await goes('project', 'project', p.id, 'aisha')
  const call1 = () => post('/service-calls', 'aisha', { customerId: CUST, issue: 'Flickers', priority: 'Low' })
  await goes('service_call', 'service_call', (await call1()).id, 'aisha', ['arjun'])
  const s = await call1(); await post(`/service-calls/${s.id}/resolve`, 'aisha', { resolution: 'Reset', charge: 0 }); await stays('service_call', 'service_call', s.id, 'aisha', /work was done/)
  await goes('estimate', 'estimate', (await post('/estimates', 'aisha', { customerId: CUST, title: 'Villa', trade: 'mep', branchId: 'BR-DXB' })).id, 'aisha', ['arjun'], ['yousuf'])
})

test('assets, prepaid schedules, recurring documents and expense claims: gone while nothing is in the books', async () => {
  const ab = { name: 'Forklift', category: 'Equipment', account: '1500', branchId: 'BR-DXB', purchaseDate: `${month(3)}-10`, cost: '12600', salvage: '600', lifeMonths: 60 }
  await goes('fixed_asset', 'fixed_asset', (await post('/assets', 'arjun', ab)).id, 'arjun', ['aisha', 'mariam'], ['yousuf'])
  const a = await post('/assets', 'arjun', ab); await post('/assets/depreciate', 'arjun', { month: month(1) }); await stays('fixed_asset', 'fixed_asset', a.id, 'arjun', /Depreciation is posted/)
  const mb = { name: 'Rent', expenseAccount: '6100', amount: '1200', start: month(1), months: 6, costCentre: 'BR-DXB' }
  await goes('amortization', 'amortization', (await post('/amortizations', 'arjun', mb)).id, 'arjun', ['aisha', 'mariam'], ['yousuf'])
  const paid = await post('/amortizations', 'arjun', { ...mb, paidFrom: '1110' }); await stays('amortization', 'amortization', paid.id, 'arjun', /payment is posted/)
  const rb = { name: 'Monthly rent', kind: 'journal', frequency: 'Monthly', start: day(0), branchId: 'BR-DXB', journal: [{ account: '6100', debit: '100' }, { account: '1110', credit: '100' }] }
  await goes('recurring', 'recurring_profile', (await post('/recurring', 'arjun', rb)).id, 'arjun', ['aisha', 'mariam'], ['yousuf'])
  const r = await post('/recurring', 'arjun', rb); await post(`/recurring/${r.id}/run`, 'arjun', { mode: 'now' }); await stays('recurring', 'recurring_profile', r.id, 'arjun', /Stop it for good/)
  const claim = () => post('/expense-claims', 'mariam', { empId: EMP, lines: [{ account: '6100', description: 'Taxi', amount: '40' }] })
  await goes('expense_claim', 'expense_claim', (await claim()).id, 'mariam', ['aisha'])
  const c = await claim(); await post(`/expense-claims/${c.id}/reject`, 'layla', { note: 'No receipt' }); await stays('expense_claim', 'expense_claim', c.id, 'mariam', /rejected/)
})

test('job openings and applicants', async () => {
  const jb = { title: 'Driver', department: 'Warehouse', branchId: 'BR-DXB', positions: 1, payMin: '2000', payMax: '3000', minYears: 1, skills: ['Licence'], description: '' }
  const j = await post('/job-openings', 'mariam', jb), a = await post(`/job-openings/${j.id}/applicants`, 'mariam', { name: 'Ali Raza', phone: '+971501112233' })
  await stays('job_opening', 'job_opening', j.id, 'mariam', /./)
  await goes('job_applicant', 'job_applicant', a.id, 'mariam', ['aisha']); await goes('job_opening', 'job_opening', j.id, 'mariam', ['aisha'])
})

test('the database refuses what is in the books, and the application has no direct right to it', async () => {
  const one = async (sql: string) => (await owner.query(sql)).rows[0].id as string
  const as = async (sql: string, args: unknown[]) => { const c = await owner.connect(); try { await c.query('BEGIN'); await c.query(`SELECT set_config('app.company_id','marwa',true)`); await c.query(sql, args) } finally { await c.query('ROLLBACK'); c.release() } }
  const run = (type: string, id: string) => as('SELECT delete_open_record($1,$2)', [type, id])
  await assert.rejects(run('fixed_asset', await one('SELECT asset_id AS id FROM asset_depreciation LIMIT 1')), /cannot be deleted/)
  await assert.rejects(run('amortization', await one('SELECT id FROM amortization WHERE open_journal_no IS NOT NULL LIMIT 1')), /cannot be deleted/)
  await assert.rejects(run('recurring_profile', await one('SELECT profile_id AS id FROM recurring_run LIMIT 1')), /foreign key/)
  await assert.rejects(run('expense_claim', await one(`SELECT id FROM expense_claim WHERE status<>'Submitted' LIMIT 1`)), /not decided/)
  await assert.rejects(run('journal', 'x'), /not deleted here/)
  await assert.rejects(owner.query('UPDATE expense_claim_line SET description=description'), /append-only/)
  for (const t of ['fixed_asset', 'amortization', 'recurring_profile', 'expense_claim', 'expense_claim_line']) assert.equal((await owner.query(`SELECT has_table_privilege('profix_app',$1,'DELETE') AS ok`, [t])).rows[0].ok, false, t)
})
