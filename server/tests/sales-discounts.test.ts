// Discounts worked out on the server (financial review, 9 Dec): the browser sends the line discount as a percentage and the
// document discount as an amount; the server turns them into fils with exact decimals, half up. Expected amounts are
// worked by hand in the comments, not taken from the code.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let SAL = '', FIN = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  SAL = await login(app, 'aisha@marwacoast.example')
  FIN = await login(app, 'arjun@marwacoast.example')
})
after(async () => teardown?.())
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
type L = { sku: string; discount: string; net: string; vat: string }
const order = async (body: object) => {
  const r = await send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', ...body }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  return (await get(`/api/sales-orders/${r.json().id}`, SAL)).json() as { subtotal: string; vat: string; total: string; lines: L[] }
}

test('a 10% line discount: 2 × 38 = 76.00, less 7.60 = 68.40, VAT 3.42, total 71.82', async () => {
  const o = await order({ lines: [{ sku: 'LED-12', qty: '2', unitPrice: '38', discountPct: '10' }] })
  assert.equal(o.lines[0]!.discount, '7.60')
  assert.equal(o.lines[0]!.net, '68.40')
  assert.deepEqual([o.subtotal, o.vat, o.total], ['68.40', '3.42', '71.82'])
})

test('rounding boundaries are half up on exact decimals: 3 × 3.335 = 10.005 → 10.01; 12.5% = 1.25125 → 1.25; VAT 0.438 → 0.44', async () => {
  const o = await order({ lines: [{ sku: 'LED-12', qty: '3', unitPrice: '3.335', discountPct: '12.5' }] })
  assert.deepEqual([o.lines[0]!.discount, o.lines[0]!.net, o.lines[0]!.vat], ['1.25', '8.76', '0.44'])
  assert.equal(o.total, '9.20')
})

test('a document discount is spread by each line net; the fils left go on the last line; the lines add up to the total', async () => {
  // nets 33.33 + 33.33 + 33.34 = 100.00; 10.00 off: 3.333 → 3.33, 3.33, and the last takes 10.00 − 6.66 = 3.34
  const o = await order({ docDiscount: '10', lines: [
    { sku: 'LED-12', qty: '1', unitPrice: '33.33' }, { sku: 'LED-06', qty: '1', unitPrice: '33.33' }, { sku: 'SWT-1G', qty: '1', unitPrice: '33.34' }] })
  assert.deepEqual(o.lines.map(l => l.discount), ['3.33', '3.33', '3.34'])
  assert.deepEqual(o.lines.map(l => l.net), ['30.00', '30.00', '30.00'])
  assert.deepEqual([o.subtotal, o.vat, o.total], ['90.00', '4.50', '94.50'])
})

test('a line % and a document discount together: line discount first, then the document share', async () => {
  // A: 4 × 25 = 100.00 less 15% = 85.00; B: 1 × 15 = 15.00; nets 100.00; 5.00 off: A 4.25, B 0.75 → 80.75 + 14.25 = 95.00
  const o = await order({ docDiscount: '5', lines: [{ sku: 'LED-12', qty: '4', unitPrice: '25', discountPct: '15' }, { sku: 'LED-06', qty: '1', unitPrice: '15' }] })
  assert.deepEqual(o.lines.map(l => [l.discount, l.net, l.vat]), [['19.25', '80.75', '4.04'], ['0.75', '14.25', '0.71']])
  assert.deepEqual([o.subtotal, o.vat, o.total], ['95.00', '4.75', '99.75'])
})

test('refused: a % and an amount on one line, a % over 100, a document discount above the total', async () => {
  const both = await send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10', discount: '1', discountPct: '5' }] }, SAL)
  assert.equal(both.statusCode, 400); assert.match(both.json().message, /percentage or as an amount, not both/)
  const big = await send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10', discountPct: '100.5' }] }, SAL)
  assert.equal(big.statusCode, 400)
  const over = await send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', docDiscount: '10.01', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '10' }] }, SAL)
  assert.equal(over.statusCode, 400); assert.match(over.json().message, /Document discount cannot exceed/)
})

test('the minimum price is checked after the document discount; the direct invoice posts the same amounts to the ledger', async () => {
  await owner.query(`UPDATE item SET min_price=45 WHERE company_id='marwa' AND sku='LED-18'`)
  // 2 × 48 = 96.00, 7.00 off = 89.00 → 44.50 a unit, under 45
  const low = await send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', docDiscount: '7', lines: [{ sku: 'LED-18', qty: '2', unitPrice: '48' }] }, SAL)
  assert.equal(low.statusCode, 409, low.body); assert.match(low.json().message, /cannot be sold below AED 45.00/)
  // 6.00 off = 90.00 → 45.00 a unit: allowed; VAT 4.50, total 94.50
  const ok = await send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', docDiscount: '6', lines: [{ sku: 'LED-18', qty: '2', unitPrice: '48' }] }, SAL)
  assert.equal(ok.statusCode, 200, ok.body)
  assert.equal(ok.json().total, '94.50')
  const inv = (await get(`/api/sales-invoices/${ok.json().id}`, FIN)).json()
  assert.deepEqual([inv.subtotal, inv.vat, inv.total], ['90.00', '4.50', '94.50'])
  assert.equal(inv.lines[0].discount, '6.00')
  await owner.query(`UPDATE item SET min_price=0 WHERE company_id='marwa' AND sku='LED-18'`)
})

test('a quotation takes the % too', async () => {
  const r = await send('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '38', discountPct: '10' }] }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  const q = (await get(`/api/quotations/${r.json().id}`, SAL)).json()
  assert.equal(q.total, '71.82')
})
