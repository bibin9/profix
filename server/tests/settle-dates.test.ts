// Money and credits cannot settle a document dated after them (financial review, 9 Dec). Money that came first is
// kept as an advance and applied once the invoice or bill exists; the advance application is dated then.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  OWN = await login(app, 'layla@marwacoast.example'); FIN = await login(app, 'arjun@marwacoast.example')
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)

test('a receipt dated before the invoice cannot settle it; the early money is accepted as an advance', async () => {
  const inv = (await send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: day(-2), lines: [{ sku: 'LED-12', qty: 1 }] }, OWN)).json()
  assert.ok(inv.id, JSON.stringify(inv))
  const early = await send('/api/customer-receipts', { customerId: 'c5', date: day(-3), bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] }, FIN)
  assert.equal(early.statusCode, 400, early.body); assert.match(early.json().message, /dated .* after this receipt/)
  // same day as the invoice: fine
  const ok = await send('/api/customer-receipts', { customerId: 'c5', date: day(-2), bankAccount: '1110', amount: '1', allocations: [{ invoiceId: inv.id, amount: '1' }] }, FIN)
  assert.equal(ok.statusCode, 200, ok.body)
  // the early money as an advance (no allocation) is accepted
  const adv = await send('/api/customer-receipts', { customerId: 'c5', date: day(-3), bankAccount: '1110', amount: '5', branchId: 'BR-DXB' }, FIN)
  assert.equal(adv.statusCode, 200, adv.body)
})

test('a supplier payment dated before the bill cannot settle it', async () => {
  const bill = await send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `SD-${Date.now() % 100000}`, date: day(-1), lines: [{ account: '6200', unitPrice: '100' }], branchId: 'BR-DXB' }, FIN)
  assert.equal(bill.statusCode, 200, bill.body)
  const b = bill.json()
  const early = await send('/api/supplier-payments', { supplierId: 's3', date: day(-2), bankAccount: '1110', amount: '10', allocations: [{ billId: b.id, amount: '10' }] }, FIN)
  assert.equal(early.statusCode, 400, early.body); assert.match(early.json().message, /after this payment/)
  const ok = await send('/api/supplier-payments', { supplierId: 's3', date: day(-1), bankAccount: '1110', amount: '10', allocations: [{ billId: b.id, amount: '10' }] }, FIN)
  assert.equal(ok.statusCode, 200, ok.body)
})

test('a credit note cannot be dated before its invoice', async () => {
  const inv = (await send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: day(-2), lines: [{ sku: 'LED-12', qty: 2 }] }, OWN)).json()
  const early = await send(`/api/sales-invoices/${inv.id}/credit-note`, { date: day(-3), reason: 'Returned', lines: [{ lineNo: 1, qty: 1 }] }, FIN)
  assert.equal(early.statusCode, 400, early.body); assert.match(early.json().message, /cannot be dated before invoice/)
  const ok = await send(`/api/sales-invoices/${inv.id}/credit-note`, { date: day(-2), reason: 'Returned', lines: [{ lineNo: 1, qty: 1 }] }, FIN)
  assert.equal(ok.statusCode, 200, ok.body)
  assert.equal((await get(`/api/sales-invoices/${inv.id}`, FIN)).statusCode, 200)
})
