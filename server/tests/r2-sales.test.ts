// Round 2, sales screens: an invoice with no salesman chosen stores none; a lead becomes a customer through quotation, order and invoice.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  OWN = await login(app, 'layla@marwacoast.example'); SAL = await login(app, 'aisha@marwacoast.example')
})
after(async () => teardown?.())

const send = (url: string, payload: object, cookie = OWN) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
// the business day in Dubai, as the server dates documents (UTC is a day behind from 8 PM to midnight Dubai time)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

test('a direct invoice posted with the salesman left as Not tagged has no salesman, not the user who posted it', async () => {
  const inv = await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', salesmanId: null, lines: [{ sku: 'LED-06', qty: 1 }], deliver: true }))
  assert.equal(inv.salesmanId, null); assert.equal(inv.salesmanName, null)
  assert.equal((await owner.query('SELECT salesman_id FROM sales_invoice WHERE id=$1', [inv.id])).rows[0].salesman_id, null)
  // a salesman chosen is kept; a request that leaves the field out keeps crediting the user who posts it, as before
  assert.equal((await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', salesmanId: 'aisha', lines: [{ sku: 'LED-06', qty: 1 }] }))).salesmanId, 'aisha')
  assert.equal((await ok(send('/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }] }, SAL))).salesmanId, 'aisha')
})

test('a lead becomes a customer through an accepted quotation, its order and the invoice; Not tagged on the order\'s invoice stores no salesman', async () => {
  const c = await ok(send('/api/customers', { name: 'Round Two Lead LLC', stage: 'Lead', city: 'Dubai', creditDays: 30 }))
  const q = await ok(send('/api/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }))
  const so = await ok(send(`/api/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' }))
  await ok(send(`/api/sales-orders/${so.id}/confirm`, {}))
  const stage = async () => (await owner.query('SELECT stage FROM party WHERE id=$1', [c.id])).rows[0].stage
  assert.equal(await stage(), 'Lead', 'a quotation or an order alone does not make them a customer')
  const inv = await ok(send(`/api/sales-orders/${so.id}/invoice`, { date: today, deliver: true, salesmanId: null }))
  assert.equal(await stage(), 'Customer', 'the first invoice does')
  assert.equal((await owner.query('SELECT salesman_id FROM sales_invoice WHERE id=$1', [inv.id])).rows[0].salesman_id, null)
})
