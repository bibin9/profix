import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BR-103: fixed customer prices. One price per customer, item and unit on any date; overlaps refused; below cost refused
   as on a price list; every change in the history; ending and removing; Excel import all or nothing; who may set, see
   and use them; the alert 7 days before the last day. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const code = async (r: ReturnType<typeof req>) => (await r).statusCode
const sku = `CP${Date.now() % 100000}`
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
let first: R

test('setup: a pen at 6.00 (cost 3.00), sold in PCS and in boxes of 10', async () => {
  await ok(req('POST', '/api/items', OWN, { sku, name: `Deli Pen ${sku}`, uom: 'PCS', brand: 'Deli', salePrice: '6', stdCost: '3', units: [{ uom: 'BOX', factor: '10' }] }))
})

test('the Owner sets a price for 90 days; it is current and kept with who set it; sales staff and the warehouse (who see sales documents) see it, HR does not', async () => {
  first = await ok(req('POST', '/api/customer-prices', OWN, { customerId: 'c1', sku, price: '4.50', validFrom: day(-10), validTo: day(80), note: 'Contract 2027' }))
  assert.deepEqual([first.uom, first.currency, first.price, first.validTo, first.setByName != null], ['PCS', 'AED', '4.5000', day(80), true])
  const list = await ok(req('GET', `/api/customer-prices?customerId=c1&sku=${sku}&status=current`, SAL))
  assert.equal(list.length, 1)
  assert.equal(list[0].status, 'active')
  assert.equal(await code(req('GET', '/api/customer-prices', WH)), 200)
  assert.equal(await code(req('GET', '/api/customer-prices', HR)), 403)
})

test('one price per customer, item and unit on any date: an overlap is refused with the dates; a box price and a later price are fine', async () => {
  const clash = await req('POST', '/api/customer-prices', FIN, { customerId: 'c1', sku, price: '4.80', validFrom: day(30) })
  assert.equal(clash.statusCode, 409)
  assert.match(clash.json().message, /already has a price .* AED 4\.50/)
  // open-ended before it, reaching into it: refused too
  assert.equal(await code(req('POST', '/api/customer-prices', FIN, { customerId: 'c1', sku, price: '4.80', validFrom: day(-40), validTo: day(-10) })), 409)
  await ok(req('POST', '/api/customer-prices', FIN, { customerId: 'c1', sku, uom: 'BOX', price: '42', validFrom: day(-10) }))
  const later = await ok(req('POST', '/api/customer-prices', FIN, { customerId: 'c1', sku, price: '4.70', validFrom: day(81) }))
  assert.equal(later.validTo, null)
  // a unit the item is not sold in, and a price below cost (3.00 a PCS, 30.00 a BOX)
  assert.equal(await code(req('POST', '/api/customer-prices', FIN, { customerId: 'c2', sku, uom: 'KG', price: '5', validFrom: day(0) })), 400)
  const low = await req('POST', '/api/customer-prices', FIN, { customerId: 'c2', sku, uom: 'BOX', price: '25', validFrom: day(0) })
  assert.equal(low.statusCode, 400)
  assert.match(low.json().message, /below the cost .* 30\.00 a BOX/)
  // to before from
  assert.equal(await code(req('POST', '/api/customer-prices', FIN, { customerId: 'c2', sku, price: '5', validFrom: day(5), validTo: day(1) })), 400)
})

test('a change keeps the old and new price, who and when; a stale version is refused', async () => {
  const ch = await ok(req('PUT', `/api/customer-prices/${first.id}`, SAL, { price: '4.40', version: first.version }))
  assert.equal(ch.price, '4.4000')
  assert.equal(await code(req('PUT', `/api/customer-prices/${first.id}`, OWN, { price: '4.30', version: first.version })), 409)
  // stretching it into the later price is refused
  assert.equal(await code(req('PUT', `/api/customer-prices/${first.id}`, OWN, { validTo: day(90), version: ch.version })), 409)
  const h = await ok(req('GET', `/api/customer-prices/${first.id}/history`, SAL))
  assert.deepEqual(h.map((x: R) => x.action), ['changed', 'set'])
  assert.deepEqual([h[0].oldPrice, h[0].newPrice], ['4.5000', '4.4000'])
  assert.ok(h[0].userName && h[0].at)
  first = ch
})

test('warehouse and HR cannot set prices', async () => {
  assert.equal(await code(req('POST', '/api/customer-prices', WH, { customerId: 'c2', sku, price: '5', validFrom: day(0) })), 403)
  assert.equal(await code(req('POST', '/api/customer-prices', HR, { customerId: 'c2', sku, price: '5', validFrom: day(0) })), 403)
})

test('ending a price: it applies to its last day; it shows in the alerts within 7 days for sales staff; then it is ended', async () => {
  const p = await ok(req('POST', '/api/customer-prices', OWN, { customerId: 'c2', sku, price: '5.00', validFrom: day(-3), validTo: day(30) }))
  const ended = await ok(req('POST', `/api/customer-prices/${p.id}/end`, OWN, { lastDay: day(5), version: p.version }))
  assert.equal(ended.validTo, day(5))
  const h = await ok(req('GET', `/api/customer-prices/${p.id}/history`, OWN))
  assert.equal(h[0].action, 'ended')
  const a = await ok(req('GET', '/api/smart-alerts?rule=customerPrices', SAL))
  const al = a.alerts.find((x: R) => x.id === 'customerPrices')
  assert.ok(al, `sales staff see the ending price: ${JSON.stringify(a)}`)
  assert.ok(al.rows.some((r: R) => r.key === p.id && /ends .* in 5 days/.test(r.sub)))
  // the c1 PCS price ends in 80 days, followed by the next one: not an alert
  assert.ok(!al.rows.some((r: R) => r.key === first.id))
  // the warehouse and HR do not sell: no price alert
  for (const who of [WH, HR]) assert.ok(!(await ok(req('GET', '/api/smart-alerts', who))).alerts.some((x: R) => x.id === 'customerPrices'))
  // a price that has not started cannot be ended before its start: removed instead, with its history kept
  const fut = await ok(req('POST', '/api/customer-prices', OWN, { customerId: 'c2', sku, price: '5.10', validFrom: day(40) }))
  assert.equal(await code(req('POST', `/api/customer-prices/${fut.id}/end`, OWN, { lastDay: day(1), version: fut.version })), 400)
  await ok(req('DELETE', `/api/customer-prices/${fut.id}`, OWN))
  assert.equal((await ok(req('GET', `/api/customer-prices/${fut.id}/history`, OWN)))[0].action, 'removed')
})

test('import from Excel: all or nothing, each wrong row named by its sheet row; then the good sheet saves', async () => {
  const bad = await ok(req('POST', '/api/customer-prices/import', FIN, { rows: [
    { customer: 'C-002', sku, price: '5.20', validFrom: '01/03/2027', validTo: '31 Mar 2027' },
    { customer: 'Nobody Trading', sku, price: '5', validFrom: '2027-03-01' },
    { customer: 'C-002', sku: 'NO-SUCH', price: '5', validFrom: '2027-03-01' },
  ] }))
  assert.equal(bad.ok, false)
  assert.deepEqual(bad.errors.map((e: R) => e.row), [3, 4])
  assert.equal((await ok(req('GET', `/api/customer-prices?customerId=c2&sku=${sku}&status=all`, FIN))).filter((r: R) => r.validFrom === '2027-03-01').length, 0, 'nothing saved')
  const good = await ok(req('POST', '/api/customer-prices/import', FIN, { rows: [
    { customer: 'Desert Rose Interiors', sku, price: '5.20', validFrom: '01/03/2027', validTo: '31 Mar 2027', note: 'Imported' },
    { customer: 'Desert Rose Interiors', sku, uom: 'BOX', price: '50', validFrom: '2027-03-01' },
  ] }))
  assert.deepEqual([good.ok, good.saved], [true, 2])
  const rows = (await ok(req('GET', `/api/customer-prices?customerId=c2&sku=${sku}`, FIN))).filter((r: R) => r.validFrom === '2027-03-01')
  assert.deepEqual(rows.map((r: R) => [r.uom, r.validTo]).sort(), [['BOX', null], ['PCS', '2027-03-31']])
  assert.equal((await ok(req('GET', `/api/customer-prices/${rows[0].id}/history`, FIN)))[0].action, 'imported')
  assert.equal(await code(req('POST', '/api/customer-prices/import', SAL, { rows: [] })), 400)
})
