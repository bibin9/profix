import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* UAT 21 Dec: "One order from quotations" refused with "01 is listed twice" when two of the ticked quotations quoted the
   same item. The same item at the same price, tax code and unit now goes on one order line with the quantities added;
   the same item quoted differently is refused with a message that names the quotations and how they differ. */

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', SAL = '', HR = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'mariam', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; HR = c[2]!; FIN = c[3]!
})
after(async () => teardown?.())

type L = { sku: string; qty: string; unitPrice: string; discount: string; uom: string | null }
type Doc = { id: string; docNo: string; status: string; total: string; lines: L[] }
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as Doc }
const quote = async (lines: object[], who = SAL, customerId = 'c1') => {
  const q = await ok(req('POST', '/api/quotations', who, { customerId, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines, draft: true }))
  return ok(req('POST', `/api/quotations/${q.id}/submit`, who, {}))
}
const so = (id: string, who = SAL) => ok(req('GET', `/api/sales-orders/${id}`, who))
const SKU = `QCM-${Date.now().toString(36).toUpperCase()}`

test('setup: an item sold by the piece and by the box of 10', async () => {
  await ok(req('POST', '/api/items', OWN, { sku: SKU, name: `Copier paper ${SKU}`, uom: 'PCS', brand: 'Deli', salePrice: '6', stdCost: '3', units: [{ uom: 'BOX', factor: '10' }] }))
})

test('sales: two quotations with the same item at the same price make one order line with both quantities', async () => {
  const a = await quote([{ sku: 'LED-12', qty: 2, unitPrice: '38' }, { sku: 'MCB-32', qty: 1 }])
  const b = await quote([{ sku: 'LED-12', qty: 3, unitPrice: '38' }])
  const o = await ok(req('POST', '/api/quotations/convert-many', SAL, { ids: [a.id, b.id], wh: 'WH-DXB-MAIN' }))
  const s = await so(o.id)
  const led = s.lines.filter(l => l.sku === 'LED-12')
  assert.equal(led.length, 1)
  assert.equal(Number(led[0]!.qty), 5)
  assert.equal(Number(led[0]!.unitPrice), 38)
  assert.equal(s.lines.length, 2)
  // the order's total is the two quotations' totals together
  assert.equal(Number(s.total).toFixed(2), (Number(a.total) + Number(b.total)).toFixed(2))
  for (const q of [a, b]) assert.equal((await ok(req('GET', `/api/quotations/${q.id}`, SAL))).status, 'accepted')
})

test('owner: the same item in boxes on three quotations stays in boxes on one line; line discounts are added', async () => {
  const a = await quote([{ sku: SKU, qty: 10, unitPrice: '5', uom: 'BOX', discount: '1' }], OWN)
  const b = await quote([{ sku: SKU, qty: 20, unitPrice: '5', uom: 'BOX', discount: '2' }], OWN)
  const c = await quote([{ sku: 'LED-12', qty: 1 }], OWN)
  const o = await ok(req('POST', '/api/quotations/convert-many', OWN, { ids: [a.id, b.id, c.id], wh: 'WH-DXB-MAIN' }))
  const s = await so(o.id, OWN)
  const line = s.lines.filter(l => l.sku === SKU)
  assert.equal(line.length, 1)
  assert.equal(Number(line[0]!.qty), 30)
  assert.equal(line[0]!.uom, 'BOX')
  assert.equal(Number(line[0]!.discount), 3)
  assert.equal(Number(s.total).toFixed(2), [a, b, c].reduce((t, q) => t + Number(q.total), 0).toFixed(2))
})

test('the same item at another price, or in another unit, is refused with a clear message; nothing is accepted', async () => {
  const a = await quote([{ sku: 'LED-12', qty: 1, unitPrice: '38' }])
  const b = await quote([{ sku: 'LED-12', qty: 1, unitPrice: '36' }])
  const r = await req('POST', '/api/quotations/convert-many', SAL, { ids: [a.id, b.id], wh: 'WH-DXB-MAIN' })
  assert.equal(r.statusCode, 400)
  assert.match(r.json().message, new RegExp(`LED-12 is quoted at 38.00 SR on ${a.docNo} and at 36.00 SR on ${b.docNo}`))
  assert.match(r.json().message, /make the order from these quotations separately, or edit one so they match/)
  for (const q of [a, b]) assert.equal((await ok(req('GET', `/api/quotations/${q.id}`, SAL))).status, 'ready')
  const box = await quote([{ sku: SKU, qty: 10, unitPrice: '5', uom: 'BOX' }])
  const pcs = await quote([{ sku: SKU, qty: 10, unitPrice: '5' }])
  const r2 = await req('POST', '/api/quotations/convert-many', SAL, { ids: [box.id, pcs.id], wh: 'WH-DXB-MAIN' })
  assert.equal(r2.statusCode, 400)
  assert.match(r2.json().message, /per BOX on/)
})

test('roles: HR and Finance cannot make an order from quotations', async () => {
  const a = await quote([{ sku: 'LED-12', qty: 1 }])
  const b = await quote([{ sku: 'LED-12', qty: 1 }])
  for (const who of [HR, FIN]) assert.ok([403, 404].includes((await req('POST', '/api/quotations/convert-many', who, { ids: [a.id, b.id], wh: 'WH-DXB-MAIN' })).statusCode))
})
