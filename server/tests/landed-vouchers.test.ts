import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// The "Add landed cost" screen on the server: charges from one forwarder on one goods receipt, after the goods came in.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const bal = async (code: string) => {
  const r = (await get('/api/trial-balance', FIN)).json().rows.find((x: Row) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}
const avg = async (sku: string) => Number((await owner.query(`SELECT avg_cost FROM item_cost WHERE company_id='marwa' AND sku=$1`, [sku])).rows[0].avg_cost)
const owed = async (supplierId: string) => ((await get('/api/payables', FIN)).json().rows as Row[]).find(r => r.supplierId === supplierId)?.outstanding

let forwarder = '', po = '', grn = '', grnNo = ''
test('setup: a forwarder, and an order received in Sharjah', async () => {
  forwarder = (await send('POST', '/api/suppliers', { name: 'Seabridge Freight LLC', city: 'Dubai', creditDays: 30 }, FIN)).json().id
  po = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 100, unitPrice: '17.50' }, { sku: 'DB-12W', qty: 10, unitPrice: '145' }] }, FIN)).json().id
  assert.equal((await send('POST', `/api/purchase-orders/${po}/confirm`, {}, FIN)).statusCode, 200)
  const r = await send('POST', `/api/purchase-orders/${po}/receive`, {}, WH)
  assert.equal(r.statusCode, 200, r.body)
  grn = r.json().receipt.id; grnNo = r.json().receipt.docNo
})

test('the receipt is offered for a landed cost to warehouse and owner; sales cannot see the screen', async () => {
  assert.ok(((await get('/api/landed-costs/receipts', WH)).json() as Row[]).some(r => r.id === grn))
  assert.ok(((await get('/api/landed-costs/receipts', OWN)).json() as Row[]).some(r => r.id === grn && r.docNo === grnNo && r.poId === po))
  assert.equal((await get('/api/landed-costs/receipts', SAL)).statusCode, 403)
  assert.equal((await get('/api/landed-costs', SAL)).statusCode, 403)
})

test('sales may not add a landed cost; HR has no procurement access at all', async () => {
  assert.equal((await get('/api/landed-costs', FIN)).statusCode, 200)
  const body = { receiptId: grn, supplierId: forwarder, supplierInvoiceNo: 'SB-1', charges: [{ label: 'Freight', amount: 100, vat: true }] }
  assert.equal((await send('POST', '/api/landed-costs', body, SAL)).statusCode, 403)
  const HR = await login(app, 'mariam@marwacoast.example')
  assert.equal((await send('POST', '/api/landed-costs', body, HR)).statusCode, 403)
  assert.equal((await get('/api/landed-costs', HR)).statusCode, 403)
})

test('refused: no invoice number, no charges, unknown receipt', async () => {
  const base = { receiptId: grn, supplierId: forwarder, supplierInvoiceNo: 'SB-1', charges: [{ label: 'Freight', amount: 100, vat: true }] }
  assert.equal((await send('POST', '/api/landed-costs', { ...base, supplierInvoiceNo: ' ' }, WH)).statusCode, 400)
  const none = await send('POST', '/api/landed-costs', { ...base, charges: [{ label: 'Freight', amount: 0, vat: true }] }, WH)
  assert.equal(none.statusCode, 400); assert.match(none.json().message, /at least one charge/)
  assert.equal((await send('POST', '/api/landed-costs', { ...base, receiptId: 'nope' }, WH)).statusCode, 404)
})

let voucher = '', chargeBill = ''
test('by value: one bill owed to the forwarder, charges raise item cost, VAT is input VAT', async () => {
  const inv0 = await bal('1300'), mcb0 = await avg('MCB-32'), db0 = await avg('DB-12W')
  const r = await send('POST', '/api/landed-costs', {
    receiptId: grn, supplierId: forwarder, supplierInvoiceNo: 'SB-7781', allocateBy: 'value',
    charges: [{ label: 'Freight', amount: '320', vat: true }, { label: 'Customs duty', amount: '160', vat: false }, { label: 'Clearing and handling', amount: 0, vat: true }],
  }, WH)
  assert.equal(r.statusCode, 200, r.body)
  const v = r.json()
  voucher = v.id; chargeBill = v.chargeBillId
  assert.match(v.docNo, /^LCV-\d{4}-\d{5}$/); assert.match(v.chargeBillNo, /^BILL-/)
  assert.equal(v.total, '480.00'); assert.equal(v.vat, '16.00'); assert.equal(v.payable, '496.00')
  assert.equal(v.charges.length, 2) // the empty clearing line is left out
  // goods 1,750 + 1,450 = 3,200: MCB-32 takes 1,750/3,200 of 480, DB-12W the rest
  const a = Object.fromEntries((v.alloc as Row[]).map(x => [x.sku, x]))
  assert.equal(Number(a['MCB-32']!.amount) + Number(a['DB-12W']!.amount), 480)
  assert.equal(a['MCB-32']!.amount, '262.50'); assert.equal(a['DB-12W']!.amount, '217.50')
  assert.equal(await owed(forwarder), '496.00')
  assert.equal(Math.round((await bal('1300') - inv0) * 100) / 100, 480)
  assert.ok(await avg('MCB-32') > mcb0); assert.ok(await avg('DB-12W') > db0)
})

test('one voucher per receipt; the same invoice number from the forwarder is refused', async () => {
  const again = await send('POST', '/api/landed-costs', { receiptId: grn, supplierId: forwarder, supplierInvoiceNo: 'SB-9', charges: [{ label: 'Freight', amount: 10, vat: false }] }, WH)
  assert.equal(again.statusCode, 409); assert.match(again.body, /already has landed costs/)
  assert.ok(!((await get('/api/landed-costs/receipts', WH)).json() as Row[]).some(r => r.id === grn))
})

test('the voucher lists with its charges and spread; the charges bill shows on payables', async () => {
  const l = ((await get('/api/landed-costs', FIN)).json() as (Row & { charges: Row[]; alloc: Row[] })[]).find(x => x.id === voucher)!
  assert.equal(l.receiptNo, grnNo); assert.equal(l.chargeBillId, chargeBill); assert.equal(l.allocateBy, 'value')
  assert.deepEqual(l.charges.map(c => c.label), ['Freight', 'Customs duty'])
  assert.equal(l.alloc.length, 2)
  const bills = (await get('/api/purchase-bills', FIN)).json() as Row[]
  assert.ok(bills.some(b => b.id === chargeBill && b.total === '496.00'))
})

test('by quantity, on goods no longer held: their whole share goes to cost of goods sold, not stock', async () => {
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'LCV-T1', name: 'Landed cost test lamp', uom: 'PCS', stdCost: '10' }, OWN)).statusCode, 200)
  const o = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LCV-T1', qty: 10, unitPrice: '10' }] }, FIN)).json().id
  await send('POST', `/api/purchase-orders/${o}/confirm`, {}, FIN)
  const g = (await send('POST', `/api/purchase-orders/${o}/receive`, {}, WH)).json().receipt.id
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'write_off', lines: [{ sku: 'LCV-T1', qty: -10 }] }, WH)).statusCode, 200)
  const inv0 = await bal('1300')
  // finance (purchasing) may add it from the Transactions hub
  const r = await send('POST', '/api/landed-costs', { receiptId: g, supplierId: forwarder, supplierInvoiceNo: 'SB-7782', allocateBy: 'qty', charges: [{ label: 'Transport', amount: '50', vat: false }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  const a = r.json().alloc[0]
  assert.equal(a.amount, '50.00'); assert.equal(a.toStock, '0.00'); assert.equal(a.toCogs, '50.00')
  assert.equal(await bal('1300'), inv0) // nothing added to stock value
  assert.equal(r.json().payable, '50.00') // no VAT ticked
})
