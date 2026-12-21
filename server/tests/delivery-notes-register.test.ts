import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import { type Db } from '../src/db.js'

/* Report step 2 (20 Dec): the Delivery Notes register reads delivery notes the order, invoice and "deliver without an
   order" flows already make. An order delivered in two parts has two notes, and each shows what is left. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
const OWNER = 'layla@marwacoast.example', SALES = 'aisha@marwacoast.example', HR = 'mariam@marwacoast.example', WH = 'yousuf@marwacoast.example'
before(async () => ({ app, db, owner, teardown } = await setup()))
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

let so: Row, first: Row, second: Row
test('an order delivered in two parts: two notes, each showing ordered, delivered so far and left', async () => {
  const OWN = await login(app, OWNER)
  so = await ok(send('/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '50' }] }, OWN))
  await ok(send(`/api/sales-orders/${so.id}/confirm`, {}, OWN))
  first = await ok(send(`/api/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN))
  second = await ok(send(`/api/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] }, OWN))
  const list = await ok(get('/api/delivery-notes', OWN)) as { total: number; rows: Row[] }
  const mine = list.rows.filter(r => (r.orders ?? []).some((o: Row) => o.id === so.id))
  assert.equal(mine.length, 2, 'both part deliveries are listed')
  for (const r of mine) { assert.equal(r.status, 'To invoice'); assert.equal(r.customerId, 'c2'); assert.equal(r.lines, 1) }
  assert.deepEqual(mine.map(r => Number(r.qty)).sort(), [3, 4])
  const dnId = mine.find(r => Number(r.qty) === 3)!.id
  const d = await ok(get(`/api/delivery-notes/${dnId}`, OWN))
  assert.equal(d.lines.length, 1)
  assert.equal(Number(d.lines[0].qty), 3); assert.equal(Number(d.lines[0].ordered), 10); assert.equal(Number(d.lines[0].delivered), 7); assert.equal(Number(d.lines[0].remaining), 3)
  assert.equal(d.orders[0].docNo, so.docNo)
})

test('invoicing the order moves its notes to Invoiced; filters by status, customer and text', async () => {
  const OWN = await login(app, OWNER)
  await ok(send(`/api/sales-orders/${so.id}/invoice`, {}, OWN))
  const list = await ok(get('/api/delivery-notes?customerId=c2', OWN)) as { rows: Row[] }
  const mine = list.rows.filter(r => (r.orders ?? []).some((o: Row) => o.id === so.id))
  assert.ok(mine.length === 2 && mine.every(r => r.status !== 'To invoice'), JSON.stringify(mine.map(r => r.status)))
  assert.ok(list.rows.every(r => r.customerId === 'c2'))
  const toInv = await ok(get('/api/delivery-notes?status=To%20invoice', OWN)) as { rows: Row[] }
  assert.ok(toInv.rows.every(r => r.status === 'To invoice'))
  const byNo = await ok(get(`/api/delivery-notes?q=${encodeURIComponent(so.docNo)}`, OWN)) as { rows: Row[] }
  assert.ok(byNo.rows.length >= 2)
  assert.equal((await ok(get('/api/delivery-notes?q=%25zz_none', OWN))).total, 0)
})

test('a note delivered without an order is listed too', async () => {
  const OWN = await login(app, OWNER)
  const r = await ok(send('/api/delivery-notes', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '50' }] }, OWN))
  const d = await ok(get(`/api/delivery-notes/${r.id}`, OWN))
  assert.equal(d.docNo, r.docNo); assert.equal(d.status, 'To invoice'); assert.equal(Number(d.lines[0].qty), 2)
})

test('roles and branches: Sales may read it, HR may not; a branch user sees only their branch', async () => {
  const S = await login(app, SALES)
  assert.equal((await get('/api/delivery-notes', S)).statusCode, 200)
  assert.equal((await get('/api/delivery-notes', await login(app, HR))).statusCode, 403)
  const W = await login(app, WH)
  const r = await get('/api/delivery-notes', W)
  if (r.statusCode === 200) {
    const me = (await ok(get('/api/auth/me', W))).user
    if (me.branches !== 'all') assert.ok((r.json().rows as Row[]).every(x => me.branches.includes(x.branchId)))
    assert.equal((await get(`/api/delivery-notes/${first.id}`, W)).statusCode, me.branches === 'all' || me.branches.includes('BR-DXB') ? 200 : 404)
  } else assert.equal(r.statusCode, 403)
})

test('another company sees none of these notes', async () => {
  const { createCompany } = await import('../src/company.js')
  await createCompany(owner, { id: 'dnother', name: 'Other DN Trading', owner: { email: 'boss@dnother.example', name: 'Boss', password: PW },
    branches: [{ code: 'DXB', name: 'Other Dubai', city: 'Dubai', warehouses: [{ code: 'DO-1', name: 'Other WH' }] }] })
  const c = await login(app, 'boss@dnother.example')
  assert.equal((await ok(get('/api/delivery-notes', c))).total, 0)
  assert.equal((await get(`/api/delivery-notes/${second.id}`, c)).statusCode, 404)
  void db
})
