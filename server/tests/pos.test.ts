import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Point of sale on the server: a till for a store, a shift with a float, sales in cash, card and split (each a delivered
   cash invoice to the walk-in customer), then the count: takings banked and any difference to cash over / short. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const bal = async (code: string) => {
  const r = (await ok(get('/api/trial-balance', FIN))).rows.find((x: { code: string }) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}
const onHand = async (sku: string, wh: string) => {
  const r = await ok(get(`/api/stock?sku=${sku}`, OWN))
  const rows = Array.isArray(r) ? r : r.rows
  const x = rows.find((y: { sku: string; wh: string }) => y.sku === sku && y.wh === wh)
  return x ? Number(x.onHand ?? x.qty ?? x.on_hand) : 0
}

let till = '', shift = '', shjTill = ''
test('tills: the owner or Finance sets one up for a store; sales, HR and the warehouse cannot', async () => {
  for (const c of [SAL, HR, WH]) assert.equal((await send('/api/pos/terminals', { name: 'Al Quoz showroom till', wh: 'WH-DXB-AQZ' }, c)).statusCode, 403)
  assert.equal((await send('/api/pos/terminals', { name: '', wh: 'WH-DXB-AQZ' }, OWN)).statusCode, 400)
  const t = await ok(send('/api/pos/terminals', { name: 'Al Quoz showroom till', wh: 'WH-DXB-AQZ' }, OWN))
  till = t.id
  assert.equal((await send('/api/pos/terminals', { name: 'al quoz showroom till', wh: 'WH-DXB-AQZ' }, FIN)).statusCode, 409, 'same name twice')
  shjTill = (await ok(send('/api/pos/terminals', { name: 'Sharjah counter', wh: 'WH-SHJ' }, FIN))).id
  const pos = await ok(get('/api/pos', SAL))
  assert.ok(pos.terminals.some((x: { id: string }) => x.id === till))
  assert.ok(!pos.terminals.some((x: { id: string }) => x.id === shjTill), 'aisha (Dubai and Abu Dhabi) does not see the Sharjah till')
  assert.equal((await send('/api/pos/shifts', { terminalId: shjTill, float: 100 }, SAL)).statusCode, 403, 'nor open a shift on it')
})

test('shift: opens with a float; one open shift per till; HR cannot open one', async () => {
  assert.equal((await send('/api/pos/shifts', { terminalId: till, float: 500 }, HR)).statusCode, 403)
  assert.equal((await send('/api/pos/shifts', { terminalId: till, float: -1 }, SAL)).statusCode, 400)
  const s = await ok(send('/api/pos/shifts', { terminalId: till, float: '500' }, SAL))
  shift = s.id
  assert.match(s.no, /^SHIFT-/)
  assert.equal((await send('/api/pos/shifts', { terminalId: till, float: 300 }, OWN)).statusCode, 409)
})

let cashTaken = 0
test('cash sale with change: a delivered cash invoice to the walk-in customer; stock leaves the store; cash stays in the till', async () => {
  const till0 = await bal('1130'), stock0 = await onHand('BLB-09', 'WH-DXB-AQZ')
  // 6 × 9.00 + 1 × 24.00 at 10% off (21.60) = 75.60 net, VAT 3.78, total 79.38; customer gives 100
  const s = await ok(send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 6, price: 9 }, { sku: 'LED-06', qty: 1, price: 24, discPct: 10 }], cash: 100, card: 0 }, SAL))
  assert.equal(Number(s.total), 79.38)
  assert.equal(Number(s.change), 20.62)
  cashTaken += 79.38
  const v = await ok(get(`/api/sales-invoices/${s.invoiceId}`, SAL))
  assert.equal(v.customerId, 'c-walkin'); assert.equal(v.saleType, 'cash'); assert.equal(Number(v.outstanding), 0)
  assert.ok(v.lines.every((l: { toDeliver: string }) => Number(l.toDeliver) === 0), 'delivered at the counter')
  assert.equal(await bal('1130') - till0, 79.38)
  assert.equal(stock0 - await onHand('BLB-09', 'WH-DXB-AQZ'), 6)
})

test('card and split payments: card to the bank with the approval code; cash part to the till', async () => {
  const bank0 = await bal('1110'), till0 = await bal('1130')
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 2, price: 9 }], cash: 0, card: 18.9 }, SAL)).statusCode, 400, 'no approval code')
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 2, price: 9 }], cash: 0, card: 18.9, cardRef: '12' }, SAL)).statusCode, 400, 'code too short')
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 2, price: 9 }], cash: 0, card: 25, cardRef: '4711' }, SAL)).statusCode, 400, 'card above the bill')
  await ok(send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 2, price: 9 }], cash: 0, card: 18.9, cardRef: '4711' }, SAL))
  assert.equal(Math.round((await bal('1110') - bank0) * 100) / 100, 18.9)
  // split: 4 × 9 = 36 + 1.80 VAT = 37.80; 20 on card, 20 cash, change 2.20
  const s = await ok(send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 4, price: 9 }], cash: 20, card: 20, cardRef: '998877' }, SAL))
  assert.equal(Number(s.change), 2.2)
  cashTaken += 17.8
  assert.equal(Math.round((await bal('1130') - till0) * 100) / 100, 17.8)
})

test('refusals: short payment, discount above 15%, more than the store holds, unknown item; nothing is posted', async () => {
  const till0 = await bal('1130')
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 1, price: 9 }], cash: 5, card: 0 }, SAL)).statusCode, 400)
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 1, price: 9, discPct: 20 }], cash: 50 }, SAL)).statusCode, 409)
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'LED-12', qty: 1, price: 38 }], cash: 50 }, SAL)).statusCode, 409, 'LED-12 has no stock in Al Quoz')
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'NOPE-1', qty: 1, price: 1 }], cash: 50 }, SAL)).statusCode, 404)
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [], cash: 50 }, SAL)).statusCode, 400)
  assert.equal(await bal('1130'), till0)
})

test('a service (non-stock) line sells with a stock line; only the stock line is delivered', async () => {
  await ok(send('/api/items', { sku: 'SRV-FIT', name: 'Fitting at the counter', uom: 'PCS', kind: 'service', salePrice: '10' }, OWN))
  const s = await ok(send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'SRV-FIT', qty: 1, price: 10 }, { sku: 'BLB-09', qty: 1, price: 9 }], cash: 19.95 }, SAL))
  assert.equal(Number(s.total), 19.95)
  cashTaken += 19.95
  const v = await ok(get(`/api/sales-invoices/${s.invoiceId}`, SAL))
  assert.equal(v.lines.length, 2)
  const pos = await ok(get('/api/pos', SAL))
  assert.equal(pos.sales.filter((x: { shiftId: string }) => x.shiftId === shift).length, 4)
})

test('close: a big gap needs a note; short by 3 books cash short; takings banked; the shift cannot sell or close again', async () => {
  const expected = Math.round((500 + cashTaken) * 100) / 100
  assert.equal((await send(`/api/pos/shifts/${shift}/close`, { counted: expected - 60 }, SAL)).statusCode, 400, 'short by 60 needs a note')
  assert.equal((await send(`/api/pos/shifts/${shift}/close`, { counted: '' }, SAL)).statusCode, 400)
  const bank0 = await bal('1110'), till0 = await bal('1130'), os0 = await bal('6610'), petty0 = await bal('1120')
  const c = await ok(send(`/api/pos/shifts/${shift}/close`, { counted: (expected - 3).toFixed(2) }, SAL))
  assert.equal(Number(c.expected), expected)
  assert.equal(Number(c.variance), -3)
  assert.ok(c.journal)
  assert.equal(Math.round((await bal('1110') - bank0) * 100) / 100, Math.round((cashTaken - 3) * 100) / 100, 'counted less the float is banked')
  assert.equal(Math.round((till0 - await bal('1130')) * 100) / 100, Math.round((cashTaken + 500) * 100) / 100, 'the till is cleared of the cash sales and the float')
  assert.equal(await bal('1130'), 0, 'nothing is left in the till account once the drawer is emptied')
  assert.equal(await bal('1120') - petty0, 500, 'the float goes back to petty cash')
  assert.equal(await bal('6610') - os0, 3)
  assert.equal((await send(`/api/pos/shifts/${shift}/close`, { counted: 500 }, SAL)).statusCode, 409)
  assert.equal((await send('/api/pos/sales', { shiftId: shift, lines: [{ sku: 'BLB-09', qty: 1, price: 9 }], cash: 10 }, SAL)).statusCode, 409)
  const pos = await ok(get('/api/pos', OWN))
  const z = pos.shifts.find((x: { id: string }) => x.id === shift)
  assert.equal(z.status, 'Closed'); assert.equal(z.variance, -3)
  // a new shift can open now; its float is booked out of petty cash and, with no sales and an exact count, only goes back
  const petty1 = await bal('1120')
  const s2 = await ok(send('/api/pos/shifts', { terminalId: till, float: 200 }, SAL))
  assert.ok(s2.journal)
  assert.equal(await bal('1120') - petty1, -200)
  assert.equal(await bal('1130'), 200)
  const c2 = await ok(send(`/api/pos/shifts/${s2.id}/close`, { counted: 200 }, SAL))
  assert.ok(c2.journal)
  assert.equal(await bal('1120'), petty1)
  assert.equal(await bal('1130'), 0)
  // a shift with no float posts nothing at either end
  const s3 = await ok(send('/api/pos/shifts', { terminalId: till, float: 0 }, SAL))
  assert.equal(s3.journal, null)
  assert.equal((await ok(send(`/api/pos/shifts/${s3.id}/close`, { counted: 0 }, SAL))).journal, null)
  // the warehouse role (Sharjah only) sees the Sharjah till and not the Dubai one
  const w = await ok(get('/api/pos', WH))
  assert.deepEqual(w.terminals.map((x: { id: string }) => x.id), [shjTill])
})

test('industry and features are kept for the company on the server: the owner ticks Retail; sales cannot change them; bad keys are refused', async () => {
  const before = await ok(get('/api/company', SAL))
  assert.equal(before.features, null, 'not chosen yet: the screens keep their defaults')
  const put = (payload: object, cookie: string) => app.inject({ method: 'PUT', url: '/api/company/features', payload, headers: { cookie } })
  assert.equal((await put({ industries: ['retail'] }, SAL)).statusCode, 403)
  assert.equal((await put({ industries: [] }, OWN)).statusCode, 400)
  assert.equal((await put({ industries: ['trading'], hiddenPages: ['<script>'] }, OWN)).statusCode, 400)
  const f = await ok(put({ industries: ['trading', 'retail', 'retail'], hiddenPages: ['projects:estimates'], hiddenModules: ['manufacturing'], edition: 'business' }, OWN))
  assert.deepEqual(f.industries, ['trading', 'retail'])
  const after = await ok(get('/api/company', SAL))
  assert.deepEqual(after.features, { industries: ['trading', 'retail'], hiddenPages: ['projects:estimates'], hiddenModules: ['manufacturing'], edition: 'business' })
})
