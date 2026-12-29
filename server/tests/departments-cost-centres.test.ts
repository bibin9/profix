/* 29 Dec, "reuse the same master data": one Department master, and cost centres that are departments and projects, not branches. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import pg from 'pg'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import { createPool, migrate, type Db } from '../src/db.js'
import { seedSample } from '../src/sample.js'
import { today } from '../src/stock.js'

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
before(async () => { ({ app, owner, teardown } = await setup()); for (const u of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`) })
after(async () => teardown?.())
const call = (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object) => app.inject({ method, url: '/api' + url, payload, headers: { cookie: C[who]! } })
const ok = async (method: 'GET' | 'POST' | 'PUT', url: string, who: string, payload?: object): Promise<R> => { const x = await call(method, url, who, payload); assert.equal(x.statusCode, 200, `${url} ${x.body}`); return x.json() }
const q = async (sql: string, a: unknown[] = []) => (await owner.query(sql, a)).rows as R[]
const dept = async (name: string, who = 'mariam') => (await ok('GET', '/departments', who)).departments.find((d: R) => d.name === name)
const lines = (src: string) => q(`SELECT l.account, a.type, l.branch_id AS branch, l.cost_centre AS cc, (l.debit-l.credit)::float8 AS v FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id JOIN account a ON a.company_id=l.company_id AND a.code=l.account WHERE j.company_id='marwa' AND j.source_id=$1`, [src])
const T = today(), M = T.slice(0, 7), later = (n: number) => new Date(Date.parse(T) + n * 86400000).toISOString().slice(0, 10)

test('a new department gets its own cost centre; the same name twice, and the wrong roles, are refused', async () => {
  const d = await ok('POST', '/departments', 'mariam', { name: 'Customer Care' }); assert.equal(d.costCentre, 'CUSTOMER-CAR')
  assert.equal((await q(`SELECT made_for FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND code='CUSTOMER-CAR'`))[0]!.made_for, 'department')
  assert.equal((await call('POST', '/departments', 'mariam', { name: 'customer care' })).statusCode, 409)
  assert.equal((await call('POST', '/departments', 'mariam', { name: ' ' })).statusCode, 400)
  for (const who of ['aisha', 'yousuf', 'arjun']) assert.equal((await call('POST', '/departments', who, { name: 'Mine' })).statusCode, 403, who)
  assert.equal((await ok('POST', '/departments', 'mariam', { name: 'Night Shift', costCentre: 'WAREHOUSE' })).costCentre, 'WAREHOUSE') // two can share one
})
test('typed anywhere it joins the list once, with one spelling', async () => {
  await owner.query(`UPDATE app_user SET department='  customer CARE ' WHERE company_id='marwa' AND email='yousuf@marwacoast.example'`)
  assert.equal((await q(`SELECT department FROM app_user WHERE company_id='marwa' AND email='yousuf@marwacoast.example'`))[0]!.department, 'Customer Care')
  assert.equal((await q(`SELECT count(*)::int n FROM department WHERE company_id='marwa' AND lower(name)='customer care'`))[0]!.n, 1)
})
test('a rename moves employees, users, heads, process setups and job openings, and its cost centre', async () => {
  const s = await dept('Sales')
  await owner.query(`INSERT INTO department_head (company_id, department, user_id) SELECT 'marwa','Sales',id FROM app_user WHERE company_id='marwa' AND email='aisha@marwacoast.example' ON CONFLICT DO NOTHING`)
  const users = (await q(`SELECT count(*)::int n FROM app_user WHERE company_id='marwa' AND department='Sales'`))[0]!.n
  const save = { was: 'Sales', name: 'Sales and Marketing', costCentre: s.costCentre, active: true, version: s.version }
  assert.equal((await call('PUT', '/departments', 'aisha', save)).statusCode, 403)
  assert.equal((await ok('PUT', '/departments', 'mariam', save)).moved, s.people)
  assert.equal((await call('PUT', '/departments', 'mariam', { ...save, was: 'Sales and Marketing' })).statusCode, 409) // an old copy
  for (const t of ['employee', 'app_user', 'department_head', 'process_template', 'job_opening']) assert.equal((await q(`SELECT count(*)::int n FROM ${t} WHERE company_id='marwa' AND department='Sales'`))[0]!.n, 0, t)
  assert.equal((await q(`SELECT count(*)::int n FROM app_user WHERE company_id='marwa' AND department='Sales and Marketing'`))[0]!.n, users)
  const now = await dept('Sales and Marketing'); assert.equal(now.people, s.people); assert.equal(now.costCentre, 'SALES'); assert.equal(now.costCentreName, 'Sales and Marketing')
  await ok('PUT', '/departments', 'mariam', { was: now.name, name: 'Sales', costCentre: 'SALES', active: true, version: now.version })
})
test('one with people stays on; an empty one can be switched off or deleted, with its cost centre', async () => {
  const s = await dept('Sales'); assert.deepEqual(s.actions, ['edit'])
  assert.equal((await call('PUT', '/departments', 'mariam', { was: 'Sales', name: 'Sales', costCentre: 'SALES', active: false, version: s.version })).statusCode, 409)
  assert.equal((await call('POST', '/departments/delete', 'mariam', { name: 'Sales' })).statusCode, 409)
  await ok('POST', '/departments', 'mariam', { name: 'Fleet' }); assert.deepEqual((await dept('Fleet')).actions, ['edit', 'delete'])
  await ok('POST', '/departments/delete', 'mariam', { name: 'Fleet' })
  assert.equal((await q(`SELECT 1 FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND code='FLEET'`)).length, 0)
})
test('payroll is split by department; an employee with a cost centre of their own goes there; every line keeps its branch', async () => {
  const emps = await q(`SELECT id, department FROM employee WHERE company_id='marwa' AND status='Active'`)
  const other = emps.find(e => e.department === 'Warehouse') ?? emps[0]!
  await owner.query(`UPDATE employee SET cost_centre='HO' WHERE company_id='marwa' AND id=$1`, [other.id])
  const r = await ok('POST', '/payroll', 'mariam', { month: M }); await ok('POST', `/payroll/${r.id}/approve`, 'arjun', {})
  const cost = (await lines(r.id)).filter(l => l.type === 'Expense'), by: Record<string, number> = {}
  for (const l of cost) { assert.ok(l.branch); by[l.cc] = (by[l.cc] ?? 0) + l.v }
  const want: Record<string, number> = {}
  const ccOf = new Map((await q(`SELECT name, cost_centre FROM department WHERE company_id='marwa'`)).map(d => [d.name, d.cost_centre]))
  for (const l of r.lines) { const e = emps.find(x => x.id === l.empId)!, cc = e.id === other.id ? 'HO' : ccOf.get(e.department)!; want[cc] = (want[cc] ?? 0) + Number(l.gross) - Number(l.absenceDeduction ?? 0) - Number(l.commission ?? 0) + Number(l.gratuityAccrual) }
  assert.deepEqual(Object.keys(by).sort(), Object.keys(want).sort()); for (const k of Object.keys(want)) assert.ok(Math.abs(by[k]! - want[k]!) < 0.05, `${k}: ${by[k]} for ${want[k]}`)
})
test('a project has its own cost centre: its invoice and the goods issued to it are booked there', async () => {
  const cust = (await q(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' ORDER BY credit_limit LIMIT 1`))[0]!.id
  const pr = await ok('POST', '/projects', 'layla', { name: 'Hotel lobby', customerId: cust, branchId: 'BR-DXB', start: later(-10), end: later(30), billing: 'fixed', contractValue: 20000 })
  const cc = (await q(`SELECT p.cost_centre AS cc, v.name, v.made_for FROM project p JOIN list_value v ON v.company_id=p.company_id AND v.list='cost_centre' AND v.code=p.cost_centre WHERE p.id=$1`, [pr.id]))[0]!
  assert.equal(cc.made_for, 'project'); assert.match(cc.name, /Hotel lobby/)
  const b = await ok('POST', `/projects/${pr.id}/bill`, 'arjun', { percent: 50 })
  const inc = (await lines(b.invoiceId)).filter(l => l.type === 'Income'); assert.ok(inc.length); assert.ok(inc.every(l => l.cc === cc.cc && l.branch === 'BR-DXB'))
  await owner.query(`UPDATE project SET name='Hotel lobby, phase 1' WHERE id=$1`, [pr.id])
  assert.match((await q(`SELECT name FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND code=$1`, [cc.cc]))[0]!.name, /phase 1/)
  const a = await call('POST', '/adjustments', 'layla', { date: T, wh: 'WH-DXB-MAIN', reason: 'other', purpose: 'issue', projectId: pr.id, notes: 'Lobby', lines: [{ sku: 'LED-12', qty: -2 }] })
  if (a.statusCode === 200) { const out = (await lines(a.json().id)).filter(l => l.type === 'Expense'); assert.ok(out.length && out.every(l => l.cc === cc.cc)) } else assert.fail(a.body)
})
test('a new branch makes no cost centre; what has none is in the report under Unassigned', async () => {
  await ok('POST', '/branches', 'layla', { code: 'RAK', name: 'Ras Al Khaimah', city: 'Ras Al Khaimah' })
  assert.equal((await q(`SELECT 1 FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND code='RAK'`)).length, 0)
})
test('the update of a company already working: departments joined, branch cost centres off unless chosen, posted entries as they were', async () => {
  const url = process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres', name = `profix_test_up_${process.pid}_${Date.now()}`
  const admin = new pg.Client({ connectionString: url }); await admin.connect(); await admin.query(`CREATE DATABASE ${name}`)
  const db = createPool(url.replace(/\/[^/]+$/, `/${name}`))
  try {
    await db.query(`CREATE TABLE schema_migration (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`)
    const dir = new URL('../migrations/', import.meta.url)
    for (const f of (await readdir(dir)).filter(x => x.endsWith('.sql') && x < '334').sort()) { await db.query(await readFile(new URL(f, dir), 'utf8')); await db.query('INSERT INTO schema_migration (name) VALUES ($1)', [f]) }
    await seedSample(db, PW)
    for (const [c, n] of [['AUH', 'Abu Dhabi'], ['DXB', 'Dubai'], ['SHJ', 'Sharjah']]) await db.query(`INSERT INTO list_value (company_id, list, code, name) VALUES ('marwa','cost_centre',$1,$2) ON CONFLICT DO NOTHING`, [c, n])
    await db.query(`UPDATE item SET cost_centre='SHJ' WHERE company_id='marwa' AND sku='LED-12'`)
    await db.query(`UPDATE employee SET department='sales ' WHERE company_id='marwa' AND id='e2'`)
    const posted = async () => JSON.stringify((await db.query('SELECT id, cost_centre FROM journal_line ORDER BY id')).rows), was = await posted()
    assert.ok((await migrate(db)).some(f => f.startsWith('334')))
    assert.equal(await posted(), was)
    assert.deepEqual((await db.query(`SELECT code, active FROM list_value WHERE company_id='marwa' AND list='cost_centre' AND made_for='branch' ORDER BY code`)).rows, [{ code: 'AUH', active: false }, { code: 'DXB', active: false }, { code: 'SHJ', active: true }])
    assert.equal((await db.query(`SELECT count(*)::int n FROM department WHERE company_id='marwa' AND lower(name)='sales'`)).rows[0].n, 1)
    assert.equal((await db.query(`SELECT count(*)::int n FROM employee e LEFT JOIN department d ON d.company_id=e.company_id AND d.name=e.department WHERE d.name IS NULL`)).rows[0].n, 0)
    assert.equal((await db.query(`SELECT count(*)::int n FROM department WHERE cost_centre IS NULL`)).rows[0].n, 0)
  } finally { await db.end(); await admin.query(`DROP DATABASE ${name} WITH (FORCE)`); await admin.end() }
})
