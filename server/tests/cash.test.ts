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
type Row = Record<string, string>
const daysAgo = (n: number) => new Date(Date.now() + 4 * 3600000 - n * 86400000).toISOString().slice(0, 10) // Dubai date

test('the allowed days for collecting a cash sale is a company setting only an administrator changes', async () => {
  assert.equal((await get('/api/settings/cash-collection', SAL)).json().cashCollectDays, 1)
  assert.equal((await send('PUT', '/api/settings/cash-collection', { cashCollectDays: 5 }, SAL)).statusCode, 403)
  assert.equal((await send('PUT', '/api/settings/cash-collection', { cashCollectDays: 2 }, OWN)).statusCode, 200)
  assert.equal((await get('/api/settings/cash-collection', FIN)).json().cashCollectDays, 2)
})

let paidNow = '', unpaid = '', late = ''
test('a cash sale paid at the counter is settled the same day; it is due on the day of sale', async () => {
  const r = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', saleType: 'cash', lines: [{ sku: 'LED-06', qty: 2 }],
    payment: { bankAccount: '1120', amount: '50.40' } }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  paidNow = r.json().id
  assert.equal(r.json().saleType, 'cash'); assert.equal(r.json().salesmanId, 'aisha'); assert.equal(r.json().salesmanName, 'Aisha Karim')
  assert.equal(r.json().dueDate, r.json().date); assert.equal(r.json().outstanding, '0.00')
  assert.ok(!r.json().actions.includes('receive_payment'))
  const over = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', saleType: 'cash', lines: [{ sku: 'LED-06', qty: 1 }], payment: { bankAccount: '1120', amount: '30' } }, SAL)
  assert.equal(over.statusCode, 400)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', saleType: 'cash', lines: [{ sku: 'LED-06', qty: 1 }], payment: { bankAccount: '4000', amount: '25.20' } }, SAL)).statusCode, 400)
  assert.equal((await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', saleType: 'cash', salesmanId: 'ghost', lines: [{ sku: 'LED-06', qty: 1 }] }, SAL)).statusCode, 400)
})

test('a "cash" sale that was not paid still counts against the credit limit; paid in full it does not', async () => {
  await owner.query(`UPDATE party SET credit_limit=100 WHERE company_id='marwa' AND id='c2'`)
  const body = (payment?: object) => ({ customerId: 'c2', wh: 'WH-DXB-MAIN', saleType: 'cash', lines: [{ sku: 'LED-12', qty: 5 }], ...(payment ? { payment } : {}) })
  assert.equal((await send('POST', '/api/sales-invoices', body(), SAL)).statusCode, 409) // 199.50 unpaid > 100
  assert.equal((await send('POST', '/api/sales-invoices', body({ bankAccount: '1120', amount: '199.50' }), SAL)).statusCode, 200)
})

test('cash sales booked but collected weeks later are tracked: days to collect, late and overdue', async () => {
  // Aisha books a cash sale 20 days ago and nothing has come in.
  const a = await send('POST', '/api/sales-invoices', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: daysAgo(20), saleType: 'cash', lines: [{ sku: 'BLB-09', qty: 40 }] }, SAL)
  assert.equal(a.statusCode, 200, a.body); unpaid = a.json().id
  // Layla's cash sale 10 days ago; the money reached finance 3 days ago: 7 days to collect, allowed 2.
  const b = await send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', date: daysAgo(10), saleType: 'cash', lines: [{ sku: 'FLD-50', qty: 2 }] }, OWN)
  assert.equal(b.statusCode, 200, b.body); late = b.json().id
  assert.equal((await send('POST', '/api/customer-receipts', { customerId: 'c3', date: daysAgo(3), bankAccount: '1110', amount: b.json().total, allocations: [{ invoiceId: late, amount: b.json().total }] }, FIN)).statusCode, 200)
  // A credit sale is not part of this report.
  await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }] }, SAL)

  const r = (await get('/api/sales/cash-collection', FIN)).json()
  assert.equal(r.allowedDays, 2)
  const byId = new Map((r.rows as Row[]).map(x => [x.invoiceId, x]))
  assert.equal(byId.get(paidNow)!.status, 'collected'); assert.equal(byId.get(paidNow)!.daysToCollect, 0)
  assert.equal(byId.get(unpaid)!.status, 'overdue'); assert.equal(byId.get(unpaid)!.daysOpen, 20)
  assert.equal(byId.get(late)!.status, 'collected_late'); assert.equal(byId.get(late)!.daysToCollect, 7)
  assert.equal((r.rows as Row[]).length, 4)
  const aisha = r.salesmen.find((s: Row) => s.salesmanId === 'aisha'), layla = r.salesmen.find((s: Row) => s.salesmanName === 'Layla Haddad')
  assert.equal(aisha.cashSales, 3); assert.equal(aisha.overdue, 1); assert.equal(aisha.overdueAmount, '378.00'); assert.equal(aisha.avgDaysToCollect, '0.0')
  assert.equal(layla.collectedLate, 1); assert.equal(layla.avgDaysToCollect, '7.0')
  assert.equal(r.salesmen[0].salesmanId, 'aisha') // most overdue first
  // A salesperson sees only their own cash sales.
  const mine = (await get('/api/sales/cash-collection', SAL)).json()
  assert.ok((mine.rows as Row[]).every(x => x.salesmanId === 'aisha'))
  assert.equal((await get('/api/sales/cash-collection', HR)).statusCode, 403)
})

test('alerts flag uncollected cash sales to management and to the salesperson who made them', async () => {
  const fin = (await get('/api/alerts', FIN)).json() as Row[]
  assert.equal(fin.length, 1); assert.equal(fin[0]!.invoiceId, unpaid); assert.equal(fin[0]!.severity, 'high')
  assert.match(fin[0]!.message!, /not collected after 20 days/)
  assert.equal(((await get('/api/alerts', SAL)).json() as Row[]).length, 1)
  assert.deepEqual((await get('/api/alerts', WH)).json(), []) // not their sales
  assert.deepEqual((await get('/api/alerts', HR)).json(), [])
  // Once the money is in, the alert goes and the sale shows as collected late.
  assert.equal((await send('POST', '/api/customer-receipts', { customerId: 'c7', bankAccount: '1120', amount: '378', allocations: [{ invoiceId: unpaid, amount: '378' }] }, FIN)).statusCode, 200)
  assert.deepEqual((await get('/api/alerts', FIN)).json(), [])
  const row = ((await get('/api/sales/cash-collection', FIN)).json().rows as Row[]).find(x => x.invoiceId === unpaid)!
  assert.equal(row.status, 'collected_late'); assert.equal(row.daysToCollect, 20)
})

test('the sale type and salesman cannot be changed after posting, even in the database', async () => {
  await assert.rejects(owner.query(`UPDATE sales_invoice SET sale_type='credit' WHERE company_id='marwa' AND id=$1`, [unpaid]))
  await assert.rejects(owner.query(`UPDATE sales_invoice SET salesman_id='arjun' WHERE company_id='marwa' AND id=$1`, [unpaid]))
})

test('31 Dec: how a cash sale was paid is kept on its receipt, for a direct invoice and for several orders on one', async () => {
  const body = (payment: object) => ({ customerId: 'c5', wh: 'WH-DXB-MAIN', saleType: 'cash', lines: [{ sku: 'LED-06', qty: 1 }], payment })
  for (const method of ['card', 'bank_transfer', 'cheque', 'cash']) {
    const r = await send('POST', '/api/sales-invoices', body({ bankAccount: method === 'cash' ? '1120' : '1110', amount: '25.20', method, reference: 'R-1' }), SAL)
    assert.equal(r.statusCode, 200, r.body)
    const v = (await get(`/api/sales-invoices/${r.json().id}`, SAL)).json()
    assert.equal(v.outstanding, '0.00'); assert.ok(v.settled.some((s: Row) => s.method === method), JSON.stringify(v.settled))
  }
  assert.equal((await send('POST', '/api/sales-invoices', body({ bankAccount: '1110', amount: '25.20', method: 'barter' }), SAL)).statusCode, 400)
  const orders: Row[] = []
  for (let i = 0; i < 2; i++) {
    const o = (await send('POST', '/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: '1' }] }, OWN)).json()
    assert.equal((await send('POST', `/api/sales-orders/${o.id}/confirm`, {}, OWN)).statusCode, 200); orders.push(o)
  }
  const many = await send('POST', '/api/sales-orders/invoice-many', { orders: orders.map(o => ({ soId: o.id, lines: [{ lineNo: 1, qty: '1' }] })), saleType: 'cash', payment: { bankAccount: '1110', amount: '50.40', method: 'card' }, deliver: true }, OWN)
  assert.equal(many.statusCode, 200, many.body)
  assert.equal((await owner.query(`SELECT count(*)::int n FROM customer_receipt WHERE company_id='marwa' AND pay_method='card'`)).rows[0].n, 2)
  const tb = await owner.query(`SELECT COALESCE(sum(debit)-sum(credit),0)::numeric d FROM journal_line WHERE company_id='marwa'`)
  assert.equal(Number(tb.rows[0].d), 0)
})
