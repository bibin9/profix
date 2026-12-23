import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* Found in the persona walk-throughs: bill-and-deliver is one step, credit holds can be released, and an item's kind is kept. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })

test('bill and deliver in one step: short stock refuses the whole sale and leaves no invoice; with stock it invoices and delivers', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const n0 = (await owner.query(`SELECT count(*)::int AS n FROM sales_invoice`)).rows[0].n
  const r = await send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 500 }] }, o)
  assert.equal(r.statusCode, 409, r.body)
  assert.match(r.json().message, /Not enough stock/)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM sales_invoice`)).rows[0].n, n0, 'nothing left half done')
  const ok = await send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 2 }] }, o)
  assert.equal(ok.statusCode, 200, ok.body)
  assert.match(ok.json().delivery.docNo, /^DN-/)
  // without deliver: goods to follow, as before
  const later = await send('POST', '/api/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] }, o)
  assert.equal(later.statusCode, 200); assert.equal(later.json().delivery, undefined)
})

test('an order over the credit limit stays on credit hold with the credit_limit code; sales cannot release it, finance releases it with a reason', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const c = await send('POST', '/api/customers', { name: 'Hold Test Trading', city: 'Dubai', creditDays: 30, creditLimit: '500' }, o)
  assert.equal(c.statusCode, 200, c.body)
  const s = await login(app, 'aisha@marwacoast.example')
  const so = await send('POST', '/api/sales-orders', { customerId: c.json().id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 30 }] }, s)
  assert.equal(so.statusCode, 200, so.body)
  const cf = await send('POST', `/api/sales-orders/${so.json().id}/confirm`, {}, s)
  assert.equal(cf.statusCode, 409); assert.equal(cf.json().error, 'credit_limit')
  assert.equal((await send('POST', `/api/sales-orders/${so.json().id}/confirm`, { release: 'Owner said yes' }, s)).statusCode, 403)
  const f = await login(app, 'arjun@marwacoast.example')
  assert.equal((await send('POST', `/api/sales-orders/${so.json().id}/confirm`, { release: 'ok' }, f)).statusCode, 400, 'a reason of 5 characters or more')
  const rel = await send('POST', `/api/sales-orders/${so.json().id}/confirm`, { release: 'Post-dated cheque received' }, f)
  assert.equal(rel.statusCode, 200, rel.body); assert.equal(rel.json().status, 'confirmed')
  const a = await owner.query(`SELECT after FROM audit_log WHERE action='credit_release' AND entity_id=$1`, [so.json().id])
  assert.equal(a.rows[0].after.reason, 'Post-dated cheque received')
})

test('a service item is kept as a service on edit; an item with stock cannot change kind', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const mk = await send('POST', '/api/items', { brand: 'Generic', sku: 'SVC-FIT', name: 'Fitting labour', uom: 'PCS', kind: 'service', salePrice: '80' }, o)
  assert.equal(mk.statusCode, 200, mk.body)
  const cur = (await get('/api/items/SVC-FIT', o)).json()
  assert.equal(cur.kind, 'service')
  const ed = await send('PUT', '/api/items/SVC-FIT', { name: 'Fitting labour (per hour)', uom: 'PCS', kind: 'service', salePrice: '85', version: cur.version }, o)
  assert.equal(ed.statusCode, 200, ed.body)
  assert.equal((await get('/api/items/SVC-FIT', o)).json().kind, 'service')
  const led = (await get('/api/items/LED-12', o)).json()
  const bad = await send('PUT', '/api/items/LED-12', { name: led.name, uom: 'PCS', kind: 'nonstock', reorderLevel: '0', version: led.version }, o)
  assert.equal(bad.statusCode, 409); assert.match(bad.json().message, /has stock/)
})

test('UAT review F03: a quotation keeps its ship-from warehouse and the order follows it; a warehouse of another branch is refused', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const bad = await send('POST', '/api/quotations', { customerId: 'c4', branchId: 'BR-DXB', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '2' }] }, o)
  assert.equal(bad.statusCode, 400, bad.body)
  const q = await send('POST', '/api/quotations', { customerId: 'c4', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '38', discount: '7.60' }] }, o)
  assert.equal(q.statusCode, 200, q.body)
  assert.equal(q.json().wh, 'WH-DXB-MAIN')
  const so = await send('POST', `/api/quotations/${q.json().id}/convert`, {}, o)
  assert.equal(so.statusCode, 200, so.body)
  assert.equal(so.json().wh, 'WH-DXB-MAIN')
  assert.equal(so.json().subtotal, '68.40', 'the line discount carries over')
})

test('UAT review F05: a bill matched to a PO is listed with its PO and the PO\'s branch', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const po = await send('POST', '/api/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '4', unitPrice: '22' }] }, o)
  assert.equal(po.statusCode, 200, po.body)
  await send('POST', `/api/purchase-orders/${po.json().id}/confirm`, {}, o)
  const full = (await get(`/api/purchase-orders/${po.json().id}`, o)).json()
  assert.equal((await send('POST', `/api/purchase-orders/${po.json().id}/receive`, { lines: [{ lineNo: full.lines[0].lineNo, qty: '2' }] }, o)).statusCode, 200)
  const bill = await send('POST', '/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'F05-TEST', poId: po.json().id, lines: [{ poLineNo: full.lines[0].lineNo, qty: '2' }] }, o)
  assert.equal(bill.statusCode, 200, bill.body)
  const listed = (await get('/api/purchase-bills', o)).json().find((b: { supplierInvoiceNo: string }) => b.supplierInvoiceNo === 'F05-TEST')
  assert.equal(listed.poId, po.json().id)
  assert.equal(listed.branchId, 'BR-SHJ')
})

test('UAT review F07: a customer keeps its own salesman; only an active user can be set, and null clears it', async () => {
  const o = await login(app, 'layla@marwacoast.example')
  const c = await send('POST', '/api/customers', { name: 'Salesman Test LLC', phone: '+971 4 000 0000', city: 'Dubai', creditDays: 30, salesmanId: 'aisha' }, o)
  assert.equal(c.statusCode, 200, c.body)
  assert.equal((await get(`/api/customers/${c.json().id}`, o)).json().salesmanId, 'aisha')
  assert.equal((await send('POST', '/api/customers', { name: 'Salesman Test 2', phone: '0501234567', city: 'Dubai', salesmanId: 'nobody' }, o)).statusCode, 400)
  const cur = (await get(`/api/customers/${c.json().id}`, o)).json()
  const u = await send('PUT', `/api/customers/${c.json().id}`, { ...cur, salesmanId: null }, o)
  assert.equal(u.statusCode, 200, u.body)
  assert.equal((await get(`/api/customers/${c.json().id}`, o)).json().salesmanId, null)
})
