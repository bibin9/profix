import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Smart item preview (client, 21 Dec). Read when an item is previewed: sales shows the last 5 suppliers and sales to this
   customer, a suggested rate with its reason and the margin (cost roles only); purchase shows stock, on order, 30-day
   demand, the suggested quantity for the planning period (Settings) and the best supplier with its reason. Each figure is
   worked out here by hand from the documents the test makes. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const sku = `II${Date.now() % 100000}`
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)

test('setup: an item with stock, two suppliers (one cheaper and faster) and sales in the last 30 days', async () => {
  await ok(req('POST', '/api/items', OWN, { sku, name: `Insight Lamp ${sku}`, uom: 'PCS', brand: 'Philips', salePrice: '20', stdCost: '10',
    openingStock: { qty: '30', unitCost: '10', stores: [{ wh: 'WH-DXB-MAIN', qty: '30' }] } }))
  // supplier s2 at 11, received 6 days after ordering; supplier s3 at 9, received 2 days after
  for (const [sup, price, ordered, got] of [['s2', '11', -20, -14], ['s3', '9', -10, -8]] as const) {
    const po = await ok(req('POST', '/api/purchase-orders', OWN, { supplierId: sup, wh: 'WH-DXB-MAIN', date: day(ordered), lines: [{ sku, qty: 10, unitPrice: price }] }))
    await ok(req('POST', `/api/purchase-orders/${po.id}/confirm`, OWN, {}))
    await ok(req('POST', `/api/purchase-orders/${po.id}/receive`, OWN, { date: day(got), lines: [{ lineNo: 1, qty: 10 }] }))
  }
  // an open order still bringing 5
  const open = await ok(req('POST', '/api/purchase-orders', OWN, { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 5, unitPrice: '11' }] }))
  await ok(req('POST', `/api/purchase-orders/${open.id}/confirm`, OWN, {}))
  // 30 sold in the last 30 days: 20 to c2 (latest at 22), 10 to c1
  await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c2', wh: 'WH-DXB-MAIN', date: day(-5), deliver: true, lines: [{ sku, qty: '12', unitPrice: '21' }] }))
  await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c2', wh: 'WH-DXB-MAIN', date: day(-2), deliver: true, lines: [{ sku, qty: '8', unitPrice: '22' }] }))
  await ok(req('POST', '/api/sales-invoices', OWN, { customerId: 'c1', wh: 'WH-DXB-MAIN', date: day(-3), deliver: true, lines: [{ sku, qty: '10', unitPrice: '20' }] }))
})

test('sales: last 5 suppliers, sales to this customer only, the suggested rate is their last rate, margin for cost roles', async () => {
  const r = await ok(req('GET', `/api/item-insight?sku=${sku}&mode=sales&party=c2`, OWN))
  // s2's open order (today, not billed) is its latest; s3's latest is its order received 8 days ago
  assert.deepEqual(r.suppliers.map((s: R) => s.supplierId), ['s2', 's3'], 'newest first, one row per supplier')
  assert.equal(r.latestCost, '11.0000')
  assert.deepEqual(r.sales.map((s: R) => s.customerId), ['c2', 'c2'])
  assert.equal(r.suggestedRate, '22.00')
  assert.match(r.rateReason, /last rate/)
  assert.equal(typeof r.margin, 'number')
  assert.equal(r.available, '20.0000', '30 opening + 20 received - 30 delivered')
  // sales staff: no suppliers, no cost, no margin; never another customer's sales
  const s = await ok(req('GET', `/api/item-insight?sku=${sku}&mode=sales&party=c2`, SAL))
  assert.deepEqual([s.suppliers.length, s.latestCost, s.margin, s.costBasis], [0, null, null, null])
  assert.equal(s.sales.length, 2)
  // no customer chosen: no sales history, the item's selling price
  const none = await ok(req('GET', `/api/item-insight?sku=${sku}&mode=sales`, SAL))
  assert.deepEqual([none.sales.length, none.suggestedRate], [0, '20.00'])
})

test('purchase: demand, on order, suggested quantity for the planning period, and the best supplier with its reason', async () => {
  const r = await ok(req('GET', `/api/item-insight?sku=${sku}&mode=purchase&party=s2`, FIN))
  assert.equal(r.sold30, '30.0000')
  assert.equal(r.inbound, '5.0000')
  assert.equal(r.planningDays, 14)
  // 1 a day for 14 days = 14, less 20 available and 5 on order: nothing to order; 20 days of cover
  assert.equal(r.suggestQty, 0)
  assert.equal(r.coverDays, 20)
  assert.equal(r.best.supplierId, 's3')
  assert.match(r.best.reason, /lowest/)
  assert.match(r.best.reason, /shortest/)
  assert.equal(r.sales.length, 3, 'the last sales to anyone')
  const s3 = r.suppliers.find((s: R) => s.supplierId === 's3')
  assert.equal(s3.leadDays, 2)
  // a longer planning period: 60 days = 60, less 20 available and 5 on order: order 35
  await ok(req('PUT', '/api/company/planning-days', OWN, { days: 60 }))
  const r60 = await ok(req('GET', `/api/item-insight?sku=${sku}&mode=purchase`, FIN))
  assert.deepEqual([r60.planningDays, r60.suggestQty], [60, 35])
  assert.match(r60.qtyReason, /60 days of demand \(60\) less 20 available and 5 on order/)
  await ok(req('PUT', '/api/company/planning-days', OWN, { days: 14 }))
})

test('who may: sales staff no purchase view, a storekeeper no sales or purchase view, HR nothing; only settings admins set the period', async () => {
  assert.equal((await req('GET', `/api/item-insight?sku=${sku}&mode=purchase`, SAL)).statusCode, 403)
  assert.equal((await req('GET', `/api/item-insight?sku=${sku}&mode=sales`, HR)).statusCode, 403)
  assert.equal((await req('GET', `/api/item-insight?sku=${sku}&mode=purchase`, HR)).statusCode, 403)
  assert.equal((await req('PUT', '/api/company/planning-days', SAL, { days: 30 })).statusCode, 403)
  assert.equal((await req('PUT', '/api/company/planning-days', OWN, { days: 0 })).statusCode, 400)
  assert.equal((await req('GET', `/api/item-insight?sku=NOPE-${sku}&mode=sales`, OWN)).statusCode, 404)
  void WH
})
