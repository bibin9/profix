import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, any>
const daysAgo = (n: number) => new Date(Date.now() + 4 * 3600000 - n * 86400000).toISOString().slice(0, 10) // Dubai date
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

/** A purchase order dated `ago` days back, expected 7 days later, received `after` days after the order. */
async function buy(supplierId: string, ago: number, price: string, qty: number, receive: { after: number; qty?: number; close?: boolean } | null) {
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId, wh: 'WH-DXB-MAIN', date: daysAgo(ago), expectedDate: daysAgo(ago - 7), lines: [{ sku: 'LED-12', qty, unitPrice: price }] }, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  if (receive) {
    await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, { date: daysAgo(ago - receive.after), lines: [{ lineNo: 1, qty: receive.qty ?? qty }] }, OWN))
    if (receive.close) await ok(send('POST', `/api/purchase-orders/${po.id}/close`, {}, OWN))
  }
  return po.id as string
}
/** A credit sale dated `ago` days back, delivered the same day. */
async function sell(customerId: string, ago: number, qty: number) {
  const v = await ok(send('POST', '/api/sales-invoices', { customerId, wh: 'WH-DXB-MAIN', date: daysAgo(ago), lines: [{ sku: 'LED-12', qty }] }, OWN))
  await ok(send('POST', `/api/sales-invoices/${v.id}/deliver`, { date: daysAgo(ago) }, OWN))
  return v as Row
}
const pay = (customerId: string, ago: number, inv: Row) =>
  ok(send('POST', '/api/customer-receipts', { customerId, date: daysAgo(ago), bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] }, FIN))

test('the credit-risk policy is a company setting only an administrator changes', async () => {
  assert.equal((await get('/api/settings/ratings', SAL)).json().customerRiskPolicy, 'warn')
  assert.equal((await send('PUT', '/api/settings/ratings', { customerRiskPolicy: 'block' }, SAL)).statusCode, 403)
  assert.equal((await send('PUT', '/api/settings/ratings', { customerRiskPolicy: 'maybe' }, OWN)).statusCode, 400)
  // History is entered with the policy and the 60-day freeze off, as a company loading its past would.
  assert.equal((await send('PUT', '/api/settings/customer-freeze', { freezeAfterDays: 0 }, OWN)).statusCode, 200)
  assert.equal((await send('PUT', '/api/settings/ratings', { customerRiskPolicy: 'off' }, OWN)).statusCode, 200)
})

test('suppliers are rated on delivery time, full deliveries and price; the best supplier for an item is suggested', async () => {
  // Coralline (s2): cheaper, always on time and in full.
  for (const ago of [200, 170, 140]) await buy('s2', ago, '21', 100, { after: 5 })
  // Northgate (s3): dearer, late, short, and one order never arrived.
  await buy('s3', 195, '24', 100, { after: 20 })
  await buy('s3', 165, '24', 100, { after: 15, qty: 80, close: true })
  await buy('s3', 135, '24', 100, null)
  const good = await ok(get('/api/suppliers/s2/rating', OWN))
  assert.equal(good.grade, 'A'); assert.equal(good.score, 100)
  assert.deepEqual([good.stats.onTimeRate, good.stats.fillRate, good.stats.avgLeadDays, good.stats.orders], [1, 1, 5, 3])
  assert.ok(good.stats.priceIndex < 1)
  const bad = await ok(get('/api/suppliers/s3/rating', OWN))
  assert.equal(bad.grade, 'D', JSON.stringify(bad))
  assert.equal(bad.stats.onTimeRate, 0); assert.equal(bad.stats.fillRate, 0.6)
  assert.match(bad.reasons.join(' '), /Delivered 0% of orders by the expected date/)
  assert.match(bad.reasons.join(' '), /Delivered 60% of the quantity ordered/)
  assert.match(bad.reasons.join(' '), /Prices 7% above the average/)
  assert.match(bad.advice, /Prefer another supplier/)
  // Every part adds up to the score, so the rating can be explained.
  assert.equal(Math.round(bad.parts.reduce((s: number, p: Row) => s + p.points, 0)), bad.score)
  // A supplier never ordered from is new, not poor.
  assert.equal((await ok(get('/api/suppliers/s4/rating', OWN))).grade, 'NEW')
  // Buying LED-12: Coralline is recommended, cheaper and reliable.
  const opt = await ok(get('/api/items/LED-12/supplier-options', WH))
  assert.deepEqual(opt.rows.map((r: Row) => [r.supplierId, r.recommended, r.lastPrice]), [['s2', true, '21.0000'], ['s3', false, '24.0000']])
  assert.match(opt.rows[0].why, /Lowest last price/)
  // The list puts the best first.
  const list = await ok(get('/api/insights/suppliers', FIN))
  assert.equal(list.rows[0].supplierId, 's2'); assert.equal(list.counts.A, 1); assert.equal(list.counts.D, 1)
  // Sales and HR do not see supplier ratings; an unknown item is not found.
  assert.equal((await get('/api/suppliers/s2/rating', SAL)).statusCode, 403)
  assert.equal((await get('/api/insights/suppliers', HR)).statusCode, 403)
  assert.equal((await get('/api/items/NOPE/supplier-options', OWN)).statusCode, 404)
})

test('customers are rated on paying on time, overdue now, profit, returns and how often they buy', async () => {
  // Gulf Spark (c1, 30 days): buys monthly and pays within 20 days.
  for (const ago of [120, 90, 60, 30]) await pay('c1', ago - 20, await sell('c1', ago, 10))
  // Qasba (c8, 45 days): paid one invoice 40 days late, two are long overdue, and a quarter of one came back.
  const q1 = await sell('c8', 150, 10), q2 = await sell('c8', 130, 10), q3 = await sell('c8', 110, 20)
  await pay('c8', 150 - 45 - 40, q1)
  await ok(send('POST', `/api/sales-invoices/${q3.id}/credit-note`, { date: daysAgo(100), reason: 'Damaged panels returned', lines: [{ lineNo: 1, qty: 5, returnQty: 5 }] }, FIN))
  assert.ok(q2)

  const good = await ok(get('/api/customers/c1/rating', SAL))
  assert.equal(good.grade, 'A', JSON.stringify(good)); assert.ok(good.score >= 90)
  assert.deepEqual([good.stats.invoices, good.stats.settledInvoices, good.stats.onTimeRate, good.stats.avgDaysLate, good.stats.avgDaysToPay, good.stats.overdue], [4, 4, 1, 0, 20, '0.00'])
  assert.ok(good.stats.marginPct > 35 && good.stats.marginPct < 45, String(good.stats.marginPct)) // sells at 38, bought at 21 to 24
  assert.match(good.advice, /Safe to give credit/)

  const bad = await ok(get('/api/customers/c8/rating', SAL))
  assert.equal(bad.grade, 'D', JSON.stringify(bad)); assert.ok(bad.score < 50)
  assert.equal(bad.stats.onTimeRate, 0); assert.equal(bad.stats.avgDaysLate, 40); assert.equal(bad.stats.maxDaysOverdue, 85)
  assert.equal(bad.stats.returnRate, 0.125)
  assert.match(bad.reasons[0], /overdue now, the oldest by 85 days/)
  assert.match(bad.reasons.join(' '), /on average 40 days late/)
  assert.match(bad.reasons.join(' '), /13% of sales came back as credit notes/)
  assert.match(bad.advice, /Sell for cash/)
  assert.equal(Math.round(bad.parts.reduce((s: number, p: Row) => s + p.points, 0)), bad.score)
  // No history: new, not poor.
  assert.equal((await ok(get('/api/customers/c10/rating', SAL))).grade, 'NEW')
  // Worst first in the list, for management; HR does not see it.
  const list = await ok(get('/api/insights/customers', FIN))
  assert.equal(list.rows[0].customerId, 'c8'); assert.equal(list.counts.A, 1); assert.equal(list.counts.D, 1)
  assert.deepEqual((await ok(get('/api/insights/customers?grade=D', SAL))).rows.map((r: Row) => r.customerId), ['c8'])
  assert.equal((await get('/api/insights/customers', HR)).statusCode, 403)
  assert.equal((await get('/api/customers/nope/rating', SAL)).statusCode, 404)
  assert.equal((await send('PUT', '/api/settings/ratings', { customerRiskPolicy: 'warn' }, OWN)).statusCode, 200)
})

test('a salesman selling on credit to a poorly rated customer is told why and must give a reason; management sees it', async () => {
  const body = (extra: object = {}) => ({ customerId: 'c8', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }], ...extra })
  const stop = await send('POST', '/api/sales-invoices', body(), SAL)
  assert.equal(stop.statusCode, 409); assert.equal(stop.json().error, 'customer_risk')
  assert.match(stop.json().message, /Qasba Retail Fit-Out is rated D \(Poor, score \d+ of 100\)\. .*overdue now.*give a reason/)
  assert.equal((await send('POST', '/api/sales-invoices', body({ riskReason: 'ok' }), SAL)).statusCode, 400) // a real reason
  // Paid in full at the counter: no risk, no question.
  const cash = await send('POST', '/api/sales-invoices', body({ saleType: 'cash', payment: { bankAccount: '1120', amount: '79.80' } }), SAL)
  assert.equal(cash.statusCode, 200, cash.body); assert.equal(cash.json().riskWarning, undefined)
  // With a reason the sale goes through, says so, and is logged.
  const go = await send('POST', '/api/sales-invoices', body({ riskReason: 'Owner promised to clear the overdue invoices on Thursday' }), SAL)
  assert.equal(go.statusCode, 200, go.body); assert.match(go.json().riskWarning.message, /Reason given: Owner promised/)
  // A good customer is never asked.
  const fine = await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, SAL)
  assert.equal(fine.statusCode, 200); assert.equal(fine.json().riskWarning, undefined)
  // A sales order is checked when it is confirmed.
  const so = await ok(send('POST', '/api/sales-orders', body(), SAL))
  const c1 = await send('POST', `/api/sales-orders/${so.id}/confirm`, {}, SAL)
  assert.equal(c1.statusCode, 409); assert.equal(c1.json().error, 'customer_risk')
  assert.equal((await ok(get(`/api/sales-orders/${so.id}`, SAL))).status, 'draft') // nothing changed
  const c2 = await send('POST', `/api/sales-orders/${so.id}/confirm`, { riskReason: 'Bank guarantee received for this order' }, SAL)
  assert.equal(c2.statusCode, 200, c2.body); assert.equal(c2.json().status, 'confirmed'); assert.ok(c2.json().riskWarning)
  // Management sees both overrides; the salesman's own alerts do not include them.
  const fin = (await ok(get('/api/alerts', FIN))).filter((a: Row) => a.type === 'risky_credit_sale')
  assert.equal(fin.length, 2)
  assert.match(fin.map((a: Row) => a.message).join(' | '), /Aisha Karim gave AED 79\.80 credit to Qasba Retail Fit-Out \(rated D\) on sales invoice\. Reason: Owner promised/)
  assert.ok((await ok(get('/api/alerts', SAL))).every((a: Row) => a.type !== 'risky_credit_sale'))
})

test('under the block policy only a finance manager or the owner can give credit to a customer rated D', async () => {
  assert.equal((await send('PUT', '/api/settings/ratings', { customerRiskPolicy: 'block' }, OWN)).statusCode, 200)
  const body = (extra: object = {}) => ({ customerId: 'c8', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }], ...extra })
  const no = await send('POST', '/api/sales-invoices', body({ riskReason: 'Customer insists, will pay soon' }), SAL)
  assert.equal(no.statusCode, 409); assert.match(no.json().message, /Credit is stopped for customers rated D/)
  // Cash in full is still fine.
  assert.equal((await send('POST', '/api/sales-invoices', body({ saleType: 'cash', payment: { bankAccount: '1120', amount: '39.90' } }), SAL)).statusCode, 200)
  // The owner still needs to give a reason.
  assert.equal((await send('POST', '/api/sales-invoices', body(), OWN)).statusCode, 409)
  assert.equal((await send('POST', '/api/sales-invoices', body({ riskReason: 'Approved by owner: settlement plan signed' }), OWN)).statusCode, 200)
  // Off: the rating is only shown.
  assert.equal((await send('PUT', '/api/settings/ratings', { customerRiskPolicy: 'off' }, OWN)).statusCode, 200)
  assert.equal((await send('POST', '/api/sales-invoices', body(), SAL)).statusCode, 200)
})
