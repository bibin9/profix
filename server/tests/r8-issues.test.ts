// Round 8 (issues): phone numbers kept without the trunk 0 after the calling code, and an invoice made from a sales order
// carrying the order's salesman (Not tagged included) instead of the user who posts it.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { nationalPhone } from '../src/phone.js'
import { orderInvoiceSalesman } from '../src/routes/sales.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  OWN = await login(app, 'layla@marwacoast.example')
})
after(async () => teardown?.())

const send = (url: string, payload: object, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie: OWN } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

test('item 2: the number is kept without the 0 after the calling code; 00 and a number with no code are left alone', () => {
  assert.equal(nationalPhone('0507770072', '+971'), '507770072')
  assert.equal(nationalPhone('+971 0507770072', '+971'), '507770072')
  assert.equal(nationalPhone('00971507770072', '+971'), '00971507770072')
  assert.equal(nationalPhone('0507770072', null), '0507770072')
})

test('item 2: a new or edited customer is saved without the trunk 0', async () => {
  const c = await ok(send('/api/customers', { name: 'Round Eight Phone LLC', city: 'Dubai', phoneCode: '+971', phone: '0507770072', creditDays: 30 }))
  const phone = async () => (await owner.query('SELECT phone FROM party WHERE id=$1', [c.id])).rows[0].phone
  assert.equal(await phone(), '507770072')
  const cur = (await app.inject({ method: 'GET', url: `/api/customers/${c.id}`, headers: { cookie: OWN } }))
  const body = cur.statusCode === 200 ? cur.json() : {}
  await ok(send(`/api/customers/${c.id}`, { ...body, name: 'Round Eight Phone LLC', city: 'Dubai', phoneCode: '+971', phone: '+971 0551234567', creditDays: 30 }, 'PUT'))
  assert.equal(await phone(), '551234567')
})

test('item 5: the invoice salesman rule: given wins, then the order\'s own choice (none included), then as before', () => {
  assert.equal(orderInvoiceSalesman('aisha', { salesmanSet: true, salesmanId: null }, 'layla'), 'aisha')
  assert.equal(orderInvoiceSalesman(null, { salesmanSet: true, salesmanId: 'aisha' }, 'layla'), null)
  assert.equal(orderInvoiceSalesman(undefined, { salesmanSet: true, salesmanId: null }, 'layla'), null, 'Not tagged on the order is kept')
  assert.equal(orderInvoiceSalesman(undefined, { salesmanSet: true, salesmanId: 'aisha' }, 'layla'), 'aisha')
  // an order saved before round 8 (no choice recorded): the creator, as before
  assert.equal(orderInvoiceSalesman(undefined, { salesmanSet: false, salesmanId: null, createdBy: 'aisha' }, 'layla'), 'aisha')
  assert.equal(orderInvoiceSalesman(undefined, undefined, 'layla'), 'layla')
})

const orderAndInvoice = async (so: Record<string, unknown>) => {
  const o = await ok(send('/api/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }], ...so }))
  await ok(send(`/api/sales-orders/${o.id}/confirm`, {}))
  const inv = await ok(send(`/api/sales-orders/${o.id}/invoice`, { date: today, deliver: true }))
  return { o, sm: (await owner.query('SELECT salesman_id FROM sales_invoice WHERE id=$1', [inv.id])).rows[0].salesman_id as string | null }
}

test('item 5: an order made with the salesman Not tagged gives an invoice with no salesman, not the user who posts it', async () => {
  const { o, sm } = await orderAndInvoice({ salesmanId: null })
  assert.equal(sm, null)
  const row = (await owner.query('SELECT salesman_id, salesman_set FROM sales_order WHERE id=$1', [o.id])).rows[0]
  assert.deepEqual([row.salesman_id, row.salesman_set], [null, true])
})

test('item 5: an order made with a salesman gives the invoice that salesman', async () => {
  assert.equal((await orderAndInvoice({ salesmanId: 'aisha' })).sm, 'aisha')
})

test('item 5: an order that left the salesman out keeps the rule from before (the user who made it)', async () => {
  const { o, sm } = await orderAndInvoice({})
  assert.equal(sm, (await owner.query('SELECT created_by FROM sales_order WHERE id=$1', [o.id])).rows[0].created_by)
  assert.ok(sm)
})
