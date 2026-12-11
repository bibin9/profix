import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

// UAT 11 Dec: the purchase bill panel shows the bill's own lines, as the invoice panel does
let app: FastifyInstance, teardown: () => Promise<void>
let FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; WH = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
type Row = Record<string, string | null>

test('a bill for part of an order lists its item lines with quantity, the supplier\'s price, net and VAT', async () => {
  const po = (await send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '17.50' }, { sku: 'SWT-1G', qty: 4, unitPrice: '6.00' }] }, FIN)).json()
  assert.equal((await send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN)).statusCode, 200)
  const grn = await send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 6 }] }, WH)
  assert.equal(grn.statusCode, 200, grn.body)
  const bill = await send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'BL-LINES-1', poId: po.id, lines: [{ poLineNo: 1, qty: 6, unitPrice: '18.00' }] }, FIN)
  assert.equal(bill.statusCode, 200, bill.body)
  const r = await get(`/api/purchase-bills/${bill.json().id}/lines`, FIN)
  assert.equal(r.statusCode, 200, r.body)
  const lines = r.json() as Row[]
  assert.equal(lines.length, 1)
  assert.equal(lines[0]!.sku, 'MCB-32'); assert.ok(lines[0]!.itemName)
  assert.equal(Number(lines[0]!.qty), 6); assert.equal(Number(lines[0]!.unitPrice), 18)
  assert.equal(lines[0]!.net, '108.00'); assert.equal(lines[0]!.vat, '5.40')
  assert.ok('receiptNo' in lines[0]!) // set when the bill is raised from a goods receipt
  // the sum of the lines is the bill
  assert.equal(bill.json().subtotal, '108.00')
})

test('an expense bill lists its account line; a role without finance cannot read the lines; an unknown bill is not found', async () => {
  const bill = await send('/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'BL-LINES-2', branchId: 'BR-DXB', lines: [{ account: '6100', description: 'Warehouse rent', unitPrice: '1000' }] }, FIN)
  assert.equal(bill.statusCode, 200, bill.body)
  const lines = (await get(`/api/purchase-bills/${bill.json().id}/lines`, FIN)).json() as Row[]
  assert.equal(lines.length, 1)
  assert.equal(lines[0]!.sku, null); assert.equal(lines[0]!.account, '6100'); assert.ok(lines[0]!.accountName)
  assert.equal(lines[0]!.description, 'Warehouse rent'); assert.equal(lines[0]!.net, '1000.00'); assert.equal(lines[0]!.vat, '50.00')
  assert.equal((await get(`/api/purchase-bills/${bill.json().id}/lines`, SAL)).statusCode, 403)
  assert.equal((await get('/api/purchase-bills/no-such-bill/lines', FIN)).statusCode, 404)
})
