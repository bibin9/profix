import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { type Db } from '../src/db.js'

/* Report step 10 (20 Dec): checks the review could not test by reading screens. Most rules were already enforced; these
   tests pin the ones that had no test, and the one gap found: two orders confirmed at the same moment could both pass
   the credit limit, because the customer's open balance was read without a lock. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', SALES = 'aisha@marwacoast.example'
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const sql = (q: string, p: unknown[] = []) => owner.query(q, p)

test('credit limit: two orders confirmed at the same moment cannot together go over the limit', async () => {
  const S = await login(app, SALES)
  // c4 owes nothing; its limit fits one order of 20 x LED-06 (AED 504 with VAT) and not two
  await sql(`UPDATE party SET credit_limit=600, on_stop=false WHERE company_id='marwa' AND id='c4'`)
  const a = await ok(send('POST', '/api/sales-orders', { customerId: 'c4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 20 }] }, S))
  const b = await ok(send('POST', '/api/sales-orders', { customerId: 'c4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 20 }] }, S))
  const [x, y] = await Promise.all([send('POST', `/api/sales-orders/${a.id}/confirm`, {}, S), send('POST', `/api/sales-orders/${b.id}/confirm`, {}, S)])
  const codes = [x.statusCode, y.statusCode].sort()
  assert.deepEqual(codes, [200, 409], `one confirms, the other is held: ${x.body} | ${y.body}`)
  assert.match((x.statusCode === 409 ? x : y).json().message, /over their credit limit/)
})

test('duplicate barcode on a new item is refused, naming the item that has it', async () => {
  const O = await login(app, OWNER)
  const r = await send('POST', '/api/items', { brand: 'Generic', sku: 'VAL-BC-1', name: 'Barcode check', barcode: '100002', uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', salePrice: '10', reorderLevel: '1' }, O)
  assert.equal(r.statusCode, 409, r.body)
  assert.match(r.json().message, /Barcode 100002 already belongs to/)
})

test('a receipt cannot allocate more than an invoice owes, or more than was received', async () => {
  const O = await login(app, OWNER), F = await login(app, FIN)
  const inv = await ok(send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, O))
  const over = await send('POST', '/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '1000', allocations: [{ invoiceId: inv.id, amount: '1000' }] }, F)
  assert.equal(over.statusCode, 409, over.body); assert.match(over.json().message, /outstanding; you allocated/)
  const more = await send('POST', '/api/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '5', allocations: [{ invoiceId: inv.id, amount: '10' }] }, F)
  assert.ok([400, 409].includes(more.statusCode), more.body); assert.match(more.json().message, /more than the amount received/)
  // nothing was posted by either refusal
  const v = await ok(get(`/api/sales-invoices/${inv.id}`, F)) as Row
  assert.equal(Number(v.paid), 0)
})
