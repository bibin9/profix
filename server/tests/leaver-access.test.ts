import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/* 29 Dec: the final settlement closed the employee's record but left their sign-in working, and they could still be picked
   as a salesman. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', HR = '', CO = '', OID = ''
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, cookie: string, payload?: object) => app.inject({ method, url: '/api' + url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const T = today(), settle = { lastDay: T, reason: 'Resignation', bankAccount: '1110' }
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; HR = c[3]!
  CO = (await owner.query(`SELECT company_id FROM app_user WHERE id='aisha'`)).rows[0].company_id
  OID = (await owner.query(`SELECT id FROM app_user WHERE email='layla@marwacoast.example'`)).rows[0].id
})
after(async () => teardown?.())

let so = '', cust: any, item: any
const order = (over: object) => ({ customerId: cust.id, wh: 'WH-DXB', date: T, lines: [{ sku: item.sku, qty: '1', unitPrice: '10' }], ...over })
test('before leaving: Aisha signs in, sells under her own name and has a customer', async () => {
  const cs = await ok(req('GET', '/customers', OWN)); cust = (cs.rows ?? cs)[0]
  const it = await ok(req('GET', '/items', OWN)); item = (it.rows ?? it)[0]
  const wh = (await owner.query(`SELECT id FROM warehouse WHERE company_id=$1 ORDER BY id LIMIT 1`, [CO])).rows[0].id
  so = (await ok(req('POST', '/sales-orders', OWN, order({ wh, salesmanId: 'aisha' })))).id
  await owner.query(`UPDATE party SET salesman_id='aisha' WHERE company_id=$1 AND id=$2`, [CO, cust.id])
  assert.equal((await ok(req('GET', '/salesmen', FIN))).find((s: any) => s.id === 'aisha').active, true)
  assert.equal((await ok(req('GET', `/employees/e2/settlement?lastDay=${T}`, FIN))).signsInAs, 'Aisha Karim')
  assert.equal((await ok(req('GET', `/employees/e4/settlement?lastDay=${T}`, FIN))).signsInAs, null)
})
test('the final settlement ends her sessions, switches her sign-in off and takes her off the salesmen', async () => {
  const r = await ok(req('POST', '/employees/e2/settle', FIN, settle))
  assert.equal(r.accessClosed, true)
  assert.equal((await req('GET', '/salesmen', SAL)).statusCode, 401) // the session she had open
  await assert.rejects(login(app, 'aisha@marwacoast.example'))
  assert.equal((await ok(req('GET', '/salesmen', FIN))).find((s: any) => s.id === 'aisha').active, false)
  const wh = (await owner.query(`SELECT wh FROM sales_order WHERE company_id=$1 AND id=$2`, [CO, so])).rows[0].wh
  const x = await req('POST', '/sales-orders', OWN, order({ wh, salesmanId: 'aisha' }))
  assert.equal(x.statusCode, 400); assert.match(x.body, /active salesman/)
  const log = (await owner.query(`SELECT after FROM audit_log WHERE company_id=$1 AND entity='user' AND entity_id='aisha' ORDER BY id DESC LIMIT 1`, [CO])).rows[0].after
  assert.equal(log.employeeLeft, 'EMP-002')
})
test('what she already sold keeps her name and can still be edited', async () => {
  const cur = await ok(req('GET', `/sales-orders/${so}`, OWN))
  await ok(req('PUT', `/sales-orders/${so}`, OWN, order({ wh: cur.wh, salesmanId: 'aisha', version: cur.version })))
  assert.equal((await ok(req('GET', `/sales-orders/${so}`, OWN))).salesmanId, 'aisha')
})
test('an employee without a sign-in settles as before', async () => {
  assert.equal((await ok(req('POST', '/employees/e4/settle', FIN, settle))).accessClosed, false)
})
test('switched off under Users & Roles is off as a salesman too, and back on when an administrator switches it on', async () => {
  await owner.query(`INSERT INTO salesman_profile (company_id, user_id) VALUES ($1,'yousuf') ON CONFLICT DO NOTHING`, [CO])
  const active = async () => (await ok(req('GET', '/salesmen', FIN))).find((s: any) => s.id === 'yousuf').active
  assert.equal(await active(), true)
  await ok(req('PATCH', '/users/yousuf', OWN, { active: false })); assert.equal(await active(), false)
  assert.equal((await req('PUT', '/salesmen/yousuf', OWN, { active: true })).statusCode, 400)
  await ok(req('PATCH', '/users/yousuf', OWN, { active: true })); assert.equal(await active(), true)
})
test('Finance cannot close an Owner\'s access, and the last Owner cannot be settled', async () => {
  await owner.query(`UPDATE employee SET user_id=$2 WHERE company_id=$1 AND id='e1'`, [CO, OID])
  await owner.query(`UPDATE app_user SET active=false WHERE company_id=$1 AND role_id='owner' AND id<>$2`, [CO, OID])
  assert.equal((await req('POST', '/employees/e1/settle', FIN, settle)).statusCode, 403)
  const x = await req('POST', '/employees/e1/settle', OWN, settle)
  assert.equal(x.statusCode, 409); assert.match(x.body, /only active Owner/)
  assert.equal((await owner.query(`SELECT status FROM employee WHERE company_id=$1 AND id='e1'`, [CO])).rows[0].status, 'Active')
})
test('people settled before this: the migration switches them off, but never an Owner', async () => {
  await owner.query(`UPDATE employee SET status='Left' WHERE company_id=$1 AND id IN ('e1','e6')`, [CO])
  await owner.query(readFileSync(new URL('../migrations/332_leavers_access.sql', import.meta.url), 'utf8'))
  const on = Object.fromEntries((await owner.query(`SELECT id, active FROM app_user WHERE company_id=$1`, [CO])).rows.map((u: any) => [u.id, u.active]))
  assert.equal(on.mariam, false); assert.equal(on[OID], true); assert.equal(on.arjun, true)
  assert.equal((await req('GET', '/employees', HR)).statusCode, 401)
})
