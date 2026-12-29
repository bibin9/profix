import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { type Db, withCompany } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10)
import { leaversSweep } from '../src/people.js'

/* 29 Dec: one Employee master. The employee record gives the sign-in and marks the sales representative; the existing
   salesmen are matched to employees by a person; ids never change, so invoices, targets and commission stay where they were. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, db: Db
let OWN = '', FIN = '', SAL = '', HR = ''
const CO = 'marwa', T = today(), PW = 'Harbour-Lights-2026'
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, cookie: string, payload?: object) => app.inject({ method, url: '/api' + url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<R>, code: number, m: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.body, m) }
const base = (name: string, over: object = {}) => ({ name, nationality: 'Indian', department: 'Sales', designation: 'Sales Executive', branchId: 'BR-DXB', joinDate: '2026-01-05', basic: '4000', visaType: 'Employment', payMethod: 'cash', docsLater: true, leaveBalance: 0, ...over })
const lg = (over: object = {}) => ({ on: true, email: '', username: '', roleId: 'sales', branches: ['BR-DXB'], password: PW, ...over })
/** the record as the form sends it back */
const form = async (id: string, over: object = {}) => {
  const e = await ok(req('GET', `/employees/${id}`, HR))
  return { ...Object.fromEntries(['name', 'nationality', 'department', 'designation', 'branchId', 'joinDate', 'email', 'phone', 'basic', 'housing', 'transport', 'other', 'visaType', 'visaExpiry', 'eidNo', 'eidExpiry', 'passportNo', 'passportExpiry', 'laborCardNo', 'payMethod', 'bankName', 'iban', 'routingCode', 'userId', 'version', 'managerId', 'lastDay'].map(k => [k, e[k]])), leaveBalance: Number(e.leaveBalance), docsLater: true, ...over }
}
const sm = async (id: string) => (await ok(req('GET', '/salesmen', OWN))).find((s: any) => s.id === id)
before(async () => {
  const s = await setup(); ({ app, owner, teardown } = s); db = app.db
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; HR = c[3]!
})
after(async () => teardown?.())

let nour = '', nourUser = ''
test('HR adds one record: pay, sign-in, role, branch and sales setup; the person signs in and can be chosen on a sale', async () => {
  nour = (await ok(req('POST', '/employees', HR, base('Nour Haddad', { phone: '+971501112233', managerId: 'e1', login: lg({ email: 'nour@marwacoast.example', username: 'nour.h' }), sales: { on: true, area: 'Deira', target: '50000', branchId: 'BR-DXB' } })))).id
  const e = await ok(req('GET', `/employees/${nour}`, HR)); nourUser = e.userId
  assert.equal(e.login.roleId, 'sales'); assert.deepEqual(e.login.branches, ['BR-DXB']); assert.equal(e.sales.on, true); assert.match(e.sales.code, /^SM-\d{3}$/); assert.equal(e.managerName, 'Rashid Al Mansoori')
  await login(app, 'nour@marwacoast.example', PW)
  assert.equal((await owner.query(`SELECT must_change_pw AS m FROM app_user WHERE id=$1`, [nourUser])).rows[0].m, true)
  const s = await sm(nourUser); assert.equal(s.name, 'Nour Haddad'); assert.equal(s.active, true); assert.equal(s.empName, 'Nour Haddad'); assert.equal(s.agent, false)
  const users = await ok(req('GET', '/users', OWN)); assert.equal(users.filter((u: any) => u.name === 'Nour Haddad').length, 1)
})
test('the employee name is the one name: login, salesman and CRM follow it', async () => {
  await owner.query(`INSERT INTO lead_routing (company_id, mode, owners) VALUES ($1,'round-robin','["Nour Haddad","Aisha Karim"]') ON CONFLICT (company_id) DO UPDATE SET owners='["Nour Haddad","Aisha Karim"]'`, [CO])
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { name: 'Nour Al Haddad' })))
  assert.equal((await sm(nourUser)).name, 'Nour Al Haddad')
  assert.deepEqual((await owner.query(`SELECT owners FROM lead_routing WHERE company_id=$1`, [CO])).rows[0].owners, ['Nour Al Haddad', 'Aisha Karim'])
  assert.equal((await sm(nourUser)).code, (await ok(req('GET', `/employees/${nour}`, HR))).sales.code) // the setup is untouched
})
test('what HR may give: not Owner, not a role that manages settings, not their own; branches only of their own', async () => {
  const roles = (await ok(req('GET', '/employees', HR))).roles.map((r: any) => r.id)
  assert.ok(roles.includes('sales') && roles.includes('finance')); assert.ok(!roles.includes('owner') && !roles.includes('user_admin'))
  assert.ok((await ok(req('GET', '/employees', OWN))).roles.some((r: any) => r.id === 'owner'))
  await no(req('POST', '/employees', HR, base('Bad One', { login: lg({ username: 'bad.one', roleId: 'owner' }) })), 403, /cannot give that role/)
  await no(req('POST', '/employees', HR, base('Bad One', { login: lg({ username: 'bad.one', roleId: 'user_admin' }) })), 403, /cannot give that role/)
  assert.equal((await owner.query(`SELECT 1 FROM employee WHERE name='Bad One'`)).rowCount, 0) // nothing half saved
  await no(req('PUT', '/employees/e6', HR, await form('e6', { login: lg({ email: 'mariam@marwacoast.example', roleId: 'finance', branches: 'all', password: '' }) })), 403, /your own/)
  await no(req('POST', '/employees', SAL, base('X Y')), 403, /cannot/)
  await no(req('POST', '/employees', FIN, base('X Y')), 403, /cannot/)
  await owner.query(`UPDATE app_user SET all_branches=false WHERE id='mariam'`); await owner.query(`INSERT INTO user_branch VALUES ($1,'mariam','BR-DXB')`, [CO])
  await no(req('POST', '/employees', HR, base('Bad Two', { login: lg({ username: 'bad.two', branches: 'all' }) })), 403, /only the branches/)
  await no(req('POST', '/employees', HR, base('Bad Two', { login: lg({ username: 'bad.two', branches: ['BR-SHJ'] }) })), 403, /only the branches/)
  await owner.query(`DELETE FROM user_branch WHERE user_id='mariam'`); await owner.query(`UPDATE app_user SET all_branches=true WHERE id='mariam'`)
})
test('a sign-in needs a name to sign in with, a role, a branch and a good, new password', async () => {
  const bad = (l: object, m: RegExp, code = 400) => no(req('POST', '/employees', HR, base('Tala Said', { login: lg({ username: 'tala', ...l }) })), code, m)
  await bad({ username: '' }, /email or a username/); await bad({ roleId: '' }, /Choose the role/); await bad({ branches: [] }, /Choose the branches/)
  await bad({ password: '' }, /starting password/); await bad({ password: 'short' }, /./); await bad({ username: 'nour.h' }, /taken/); await bad({ email: 'nour@marwacoast.example' }, /already signs in/, 409)
})
test('role, branches and a new password change on the record; a wrong save changes nothing', async () => {
  const c = await login(app, 'nour@marwacoast.example', PW)
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { login: lg({ email: 'nour@marwacoast.example', username: 'nour.h', branches: ['BR-DXB', 'BR-SHJ'], password: '' }) })))
  assert.deepEqual((await ok(req('GET', `/employees/${nour}`, HR))).login.branches, ['BR-DXB', 'BR-SHJ'])
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { login: lg({ email: 'nour@marwacoast.example', username: 'nour.h', branches: ['BR-DXB', 'BR-SHJ'], password: 'Quiet-Desert-2027' }) })))
  assert.equal((await req('GET', '/salesmen', c)).statusCode, 401) // the old password's session ended
  await login(app, 'nour.h', 'Quiet-Desert-2027')
})
test('an employee who sells but does not sign in: selectable, linked, and gets a sign-in later on the same id', async () => {
  const id = (await ok(req('POST', '/employees', HR, base('Omar Zaki', { sales: { on: true } })))).id
  const u = (await ok(req('GET', `/employees/${id}`, HR))).userId
  assert.equal((await sm(u)).active, true); assert.equal((await ok(req('GET', `/employees/${id}`, HR))).login, null)
  assert.ok(!(await ok(req('GET', '/users', OWN))).some((x: any) => x.id === u))
  await ok(req('PUT', `/employees/${id}`, HR, await form(id, { login: lg({ username: 'omar.z' }) })))
  assert.equal((await ok(req('GET', `/employees/${id}`, HR))).userId, u); await login(app, 'omar.z', PW)
  await ok(req('PUT', `/employees/${id}`, HR, await form(id, { sales: { on: false } })))
  assert.equal((await sm(u)).active, false); await login(app, 'omar.z', PW) // still signs in
})
test('reporting manager: no loops, and approvals use the same one as Process Setup', async () => {
  await no(req('PUT', '/employees/e1', HR, await form('e1', { managerId: nour })), 400, /already reports/)
  await no(req('PUT', `/employees/${nour}`, HR, await form(nour, { managerId: nour })), 400, /themselves/)
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { managerId: 'e2', department: 'Key Accounts' })))
  const u = async () => (await owner.query(`SELECT manager_user_id AS m, department AS d FROM app_user WHERE id=$1`, [nourUser])).rows[0]
  assert.deepEqual(await u(), { m: 'aisha', d: 'Key Accounts' })
  await ok(req('PUT', '/process/people', OWN, { users: [{ id: nourUser, department: 'Sales', managerId: 'yousuf' }] }))
  const e = await ok(req('GET', `/employees/${nour}`, HR)); assert.equal(e.managerId, 'e3'); assert.equal(e.department, 'Sales')
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { managerId: null }))); assert.equal((await u()).m, null)
})
test('Sales adds a representative; HR completes the record; the sales history stays theirs', async () => {
  await no(req('POST', '/salesmen', SAL, { name: 'Rami Aziz' }), 403, /manager/)
  const s = await ok(req('POST', '/salesmen', OWN, { name: 'Rami Aziz', phone: '0509998877', branchId: 'BR-DXB', staff: true }))
  const l = await ok(req('GET', '/employees/unmatched', HR)); assert.equal(l.people[0].id, s.id); assert.equal(l.people[0].kind, 'staff')
  const id = (await ok(req('POST', '/employees', HR, base('Rami Aziz', { userId: s.id })))).id
  const e = await ok(req('GET', `/employees/${id}`, HR)); assert.equal(e.userId, s.id); assert.equal(e.sales.code, s.code)
  assert.ok(!(await ok(req('GET', '/employees/unmatched', HR))).people.some((x: any) => x.id === s.id))
})
test('outside agents: added by HR, listed apart, never on the payroll or to be matched', async () => {
  const s = await ok(req('POST', '/salesmen', HR, { name: 'Gulf Agents LLC' }))
  const l = await ok(req('GET', '/employees', HR)); assert.ok(l.agents.some((a: any) => a.id === s.id)); assert.ok(!l.rows.some((r: any) => r.name === 'Gulf Agents LLC'))
  assert.ok(!(await ok(req('GET', '/employees/unmatched', HR))).people.some((x: any) => x.id === s.id))
  await ok(req('PUT', `/salesmen/${s.id}`, HR, { code: s.code, area: 'Ajman', active: true })); assert.equal((await sm(s.id)).area, 'Ajman')
  await no(req('PUT', '/salesmen/aisha', HR, { area: 'Ajman' }), 403, /manager/) // a user's targets stay with the sales manager
})
test('matching: suggested by email, phone and name; a person decides; customers and open orders follow the login, posted invoices stay as they were', async () => {
  // Yousuf was also typed as a salesman, and sold under that name
  const dup = await ok(req('POST', '/salesmen', OWN, { name: 'Yousuf Rahman', staff: true, target: '7000' }))
  const line = { sku: 'LED-12', qty: '1', unitPrice: '50' }
  const so = await ok(req('POST', '/sales-orders', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', date: T, salesmanId: dup.id, lines: [line] }))
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c3', wh: 'WH-DXB-MAIN', date: T, saleType: 'credit', salesmanId: dup.id, lines: [line] }))
  await ok(req('PUT', '/salesman-targets', OWN, { salesmanId: dup.id, month: T.slice(0, 7), amount: '900' }))
  const total = async () => (await owner.query(`SELECT count(*)::int AS n, sum(total)::text AS t FROM sales_invoice WHERE company_id=$1`, [CO])).rows[0]
  const was = await total()
  await owner.query(`UPDATE party SET salesman_id=$1 WHERE id='c5'`, [dup.id])
  const x = (await ok(req('GET', '/employees/unmatched', HR))).people.find((p: any) => p.id === dup.id)
  assert.equal(x.suggestions[0].empId, 'e3'); assert.deepEqual(x.suggestions[0].why, ['name']); assert.equal(x.invoices, 1)
  assert.equal((await owner.query(`SELECT user_id FROM employee WHERE id='e3'`)).rows[0].user_id, 'yousuf') // only suggested
  const r = await ok(req('POST', `/employees/unmatched/${dup.id}`, HR, { as: 'employee', empId: 'e3' })); assert.equal(r.joined, true)
  const who = async (t: string, id: string) => (await owner.query(`SELECT salesman_id AS s FROM ${t} WHERE company_id=$1 AND id=$2`, [CO, id])).rows[0].s
  assert.equal(await who('sales_order', so.id), 'yousuf'); assert.equal(await who('sales_invoice', inv.id ?? inv.invoice?.id), dup.id)
  assert.deepEqual(await total(), was); assert.equal(await who('party', 'c5'), 'yousuf')
  assert.equal((await owner.query(`SELECT user_id FROM salesman_target WHERE company_id=$1 AND month=$2 AND amount=900`, [CO, T.slice(0, 7)])).rows[0].user_id, 'yousuf')
  assert.equal((await sm(dup.id)).active, false); const y = await sm('yousuf'); assert.equal(y.active, true); assert.equal(Number(y.target), 7000)
  await login(app, 'yousuf@marwacoast.example')
  await no(req('POST', `/employees/unmatched/yousuf`, HR, { as: 'other' }), 409, /already linked/)
})
test('matching: two people with sign-ins are not joined; targets of the same month stop the join; others are set aside', async () => {
  const p = (await ok(req('GET', '/employees/unmatched', HR))).people; const arjun = p.find((x: any) => x.id === 'arjun'); assert.ok(arjun)
  await no(req('POST', '/employees/unmatched/arjun', HR, { as: 'employee', empId: 'e2' }), 409, /already signs in/)
  await no(req('POST', '/employees/unmatched/arjun', HR, { as: 'agent' }), 400, /does not sign in/)
  await ok(req('POST', '/employees/unmatched/arjun', HR, { as: 'other' })); assert.ok(!(await ok(req('GET', '/employees/unmatched', HR))).people.some((x: any) => x.id === 'arjun'))
  const d = await ok(req('POST', '/salesmen', OWN, { name: 'Aisha Karim K', staff: true }))
  for (const s of [d.id, 'aisha']) await ok(req('PUT', '/salesman-targets', OWN, { salesmanId: s, month: T.slice(0, 7), amount: '100' }))
  await no(req('POST', `/employees/unmatched/${d.id}`, HR, { as: 'employee', empId: 'e2' }), 409, /both have a target/)
  assert.equal((await sm(d.id)).active, true) // nothing moved
  await no(req('GET', '/employees/unmatched', FIN), 403, /cannot/)
})
test('the last working day: access lasts that day and goes off the day after; Stop access now does it at once', async () => {
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { lastDay: T })))
  await withCompany(db, CO, tx => leaversSweep(tx, CO)); await login(app, 'nour.h', 'Quiet-Desert-2027')
  await owner.query(`UPDATE employee SET last_day=$2 WHERE id=$1`, [nour, addDays(T, -1)])
  assert.deepEqual((await owner.query('SELECT leavers_companies_due() AS id')).rows, [{ id: CO }])
  await withCompany(db, CO, tx => leaversSweep(tx, CO)); await assert.rejects(login(app, 'nour.h', 'Quiet-Desert-2027'))
  assert.equal((await sm(nourUser)).active, false); assert.equal((await owner.query('SELECT leavers_companies_due() AS id')).rowCount, 0)
  // still on the record until the final settlement, and saving it again does not switch the access back on
  await ok(req('PUT', `/employees/${nour}`, HR, await form(nour, { login: lg({ username: 'nour.h', email: 'nour@marwacoast.example', password: '' }) }))); await assert.rejects(login(app, 'nour.h', 'Quiet-Desert-2027'))
  const e = await ok(req('GET', '/employees/e2', HR)); assert.ok(e.actions.includes('stop_access'))
  await no(req('POST', '/employees/e2/stop-access', FIN), 403, /cannot/)
  await ok(req('POST', '/employees/e2/stop-access', HR)); await assert.rejects(login(app, 'aisha@marwacoast.example'))
  assert.ok(!(await ok(req('GET', '/employees/e2', HR))).actions.includes('stop_access'))
  await no(req('POST', '/employees/e6/stop-access', HR), 403, /your own/)
})
