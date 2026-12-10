import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Supplier quotes from a sales order (10 Dec): a trading company has no material requests, so the order that is short
   of stock asks suppliers for quotes itself. The RFQ remembers the order; ?soId= lists the order's quotes. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)

let so: { id: string; docNo: string }, rfq: Record<string, any>
test('an order Sharjah cannot cover: Finance asks two suppliers for quotes from it; the RFQ remembers the order', async () => {
  const s = await ok(send('/api/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 30 }] }, OWN))
  so = await ok(send(`/api/sales-orders/${s.id}/confirm`, {}, OWN))
  rfq = await ok(send('/api/rfqs', { wh: 'WH-SHJ', dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 24 }], soId: so.id }, FIN))
  assert.equal(rfq.soId, so.id); assert.equal(rfq.soNo, so.docNo); assert.equal(rfq.mrId, null)
  assert.equal(Number(rfq.lines[0].qty), 24); assert.deepEqual(rfq.actions, ['offer', 'award', 'cancel'])
  // the order's quotes, and only those
  const mine = await ok(get(`/api/rfqs?soId=${so.id}`, FIN))
  assert.deepEqual(mine.rows.map((r: any) => r.id), [rfq.id])
  assert.ok((await ok(get('/api/rfqs', FIN))).rows.some((r: any) => r.id === rfq.id && r.soNo === so.docNo))
  // the history of the RFQ says which order it came from
  const h = await ok(get(`/api/history/rfq/${rfq.id}`, FIN))
  assert.ok(JSON.stringify(h).includes(so.docNo), JSON.stringify(h).slice(0, 400))
})

test('the comparison and award work the same as from a material request', async () => {
  await ok(send(`/api/rfqs/${rfq.id}/offers`, { supplierId: 's2', sku: 'LED-12', price: '21', leadDays: 4 }, FIN))
  await ok(send(`/api/rfqs/${rfq.id}/offers`, { supplierId: 's3', sku: 'LED-12', price: '19.5', leadDays: 8 }, FIN))
  const aw = await ok(send(`/api/rfqs/${rfq.id}/award`, { supplierId: 's3', reason: '' }, FIN))
  assert.equal(aw.rfq.status, 'Awarded'); assert.match(aw.po.docNo, /^PO-/)
  assert.equal((await ok(get(`/api/rfqs?soId=${so.id}`, FIN))).rows[0].poNo, aw.po.docNo)
})

test('refused: an unknown order, an order not confirmed yet, and roles that do not buy', async () => {
  const body = (soId: string, wh = 'WH-SHJ') => ({ wh, dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 2 }], soId })
  assert.equal((await send('/api/rfqs', body('no-such-order'), FIN)).statusCode, 404)
  assert.equal((await send('/api/rfqs', body(so.id), SAL)).statusCode, 403) // Sales does not buy
  assert.equal((await send('/api/rfqs', body(so.id), WH)).statusCode, 403)  // nor does the storekeeper
  // an order still in draft is not an open order yet
  const d = await ok(send('/api/sales-orders', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  assert.equal((await send('/api/rfqs', body(d.id, 'WH-DXB-MAIN'), OWN)).statusCode, 409)
  // an RFQ without an order still works as before
  const plain = await ok(send('/api/rfqs', { wh: 'WH-SHJ', supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 2 }] }, FIN))
  assert.equal(plain.soId, null)
  assert.ok(!(await ok(get(`/api/rfqs?soId=${so.id}`, FIN))).rows.some((r: any) => r.id === plain.id))
})
