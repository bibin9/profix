import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const onHand = async (sku: string, wh: string) => ((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Row[])[0]?.onHand ?? '0'
const bal = async (code: string) => {
  const r = (await get('/api/trial-balance', FIN)).json().rows.find((x: Row) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}

let po = ''
test('finance raises a Sharjah order from a local supplier; VAT is 5% per line; only Confirm, Edit and Cancel are offered', async () => {
  const r = await send('POST', '/api/purchase-orders', {
    supplierId: 's3', wh: 'WH-SHJ', supplierRef: 'Q-778', lines: [{ sku: 'MCB-32', qty: 100, unitPrice: '17.50' }, { sku: 'SWT-1G', qty: 3, unitPrice: '6.335' }],
  }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  po = r.json().id
  assert.equal(r.json().status, 'draft'); assert.match(r.json().docNo, /^PO-\d{4}-00001$/)
  assert.equal(r.json().subtotal, '1769.01') // 1750.00 + 19.01 (3 × 6.335 = 19.005, rounded half up)
  assert.equal(r.json().vat, '88.45')       // 87.50 + 0.95, rounded per line
  assert.equal(r.json().total, '1857.46')
  assert.deepEqual(r.json().actions, ['edit', 'confirm', 'cancel'])
  // Not received yet: the warehouse cannot receive a draft.
  assert.equal((await send('POST', `/api/purchase-orders/${po}/receive`, {}, WH)).statusCode, 409)
  assert.equal((await send('POST', `/api/purchase-orders/${po}/confirm`, {}, FIN)).statusCode, 200)
  assert.equal((await send('POST', `/api/purchase-orders/${po}/confirm`, {}, FIN)).statusCode, 409)
  assert.deepEqual((await get(`/api/purchase-orders/${po}`, FIN)).json().actions, ['cancel']) // finance cannot receive goods
  assert.deepEqual((await get(`/api/purchase-orders/${po}`, WH)).json().actions, ['receive'])
})

test('the Sharjah warehouse receives part of the order; stock and Goods Received Not Invoiced go up at the order price', async () => {
  const before = await onHand('MCB-32', 'WH-SHJ')
  const r = await send('POST', `/api/purchase-orders/${po}/receive`, { deliveryNote: 'DN-55', lines: [{ lineNo: 1, qty: 60 }] }, WH)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().status, 'partly_received'); assert.match(r.json().receipt.docNo, /^GRN-/)
  assert.equal(Number(await onHand('MCB-32', 'WH-SHJ')) - Number(before), 60)
  assert.equal(await bal('2150'), -1050) // 60 × 17.50 owed for goods received, not yet billed
  const over = await send('POST', `/api/purchase-orders/${po}/receive`, { lines: [{ lineNo: 1, qty: 41 }] }, WH)
  assert.equal(over.statusCode, 409); assert.match(over.json().message, /only 40 is still due/)
  assert.deepEqual((await get(`/api/purchase-orders/${po}`, WH)).json().actions, ['receive', 'return']) // closing an order is a buyer's call; goods received can go back
  assert.deepEqual((await get(`/api/purchase-orders/${po}`, FIN)).json().actions, ['close', 'bill'])
  // A Dubai salesperson cannot see or receive a Sharjah order.
  assert.equal((await get(`/api/purchase-orders/${po}`, SAL)).statusCode, 403)
})

test('the bill can cover only what was received; a duplicate supplier invoice is refused', async () => {
  const tooMuch = await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NG-1001', poId: po, lines: [{ poLineNo: 1, qty: 61 }] }, FIN)
  assert.equal(tooMuch.statusCode, 409); assert.match(tooMuch.json().message, /only 60 has been received/)
  assert.equal((await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NG-1001', poId: po, lines: [{ poLineNo: 2, qty: 1 }] }, FIN)).statusCode, 409)
  // The supplier charged 17.60 instead of 17.50: 6.00 price difference. All 60 are still in stock, so it is part of
  // their cost (IAS 2), not a purchase price difference in the P&L.
  const inv0 = await bal('1300')
  const r = await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NG-1001', poId: po, lines: [{ poLineNo: 1, qty: 60, unitPrice: '17.60' }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().subtotal, '1056.00'); assert.equal(r.json().vat, '52.80'); assert.equal(r.json().total, '1108.80')
  assert.equal(await bal('2150'), 0)
  assert.equal(await bal('5050'), 0)
  assert.equal(Math.round((await bal('1300') - inv0) * 100) / 100, 6)
  assert.equal(await bal('1410'), 52.8)
  assert.equal(await bal('2100'), -1108.8)
  const dup = await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'ng-1001', lines: [{ account: '6200', unitPrice: '10' }], branchId: 'BR-SHJ' }, FIN)
  assert.equal(dup.statusCode, 409); assert.match(dup.json().message, /already been entered/)
  // Billing again what was already billed is refused.
  assert.equal((await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NG-1002', poId: po, lines: [{ poLineNo: 1, qty: 1 }] }, FIN)).statusCode, 409)
})

test('closing an order stops waiting for the rest; a received order cannot be cancelled', async () => {
  assert.equal((await send('POST', `/api/purchase-orders/${po}/cancel`, {}, FIN)).statusCode, 409)
  const r = await send('POST', `/api/purchase-orders/${po}/close`, {}, FIN)
  assert.equal(r.statusCode, 200); assert.equal(r.json().status, 'closed')
  assert.equal((await send('POST', `/api/purchase-orders/${po}/receive`, {}, OWN)).statusCode, 409)
  assert.deepEqual(r.json().actions, [])
})

test('import from an overseas supplier: reverse charge VAT is booked both ways and not owed to the supplier', async () => {
  const o = (await send('POST', '/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 50, unitPrice: 20 }] }, OWN)).json()
  assert.equal(o.lines[0].taxCode, 'RC'); assert.equal(o.vat, '0.00'); assert.equal(o.total, '1000.00')
  await send('POST', `/api/purchase-orders/${o.id}/confirm`, {}, OWN)
  const vatOut0 = await bal('2200'), vatIn0 = await bal('1410')
  assert.equal((await send('POST', `/api/purchase-orders/${o.id}/receive`, {}, OWN)).json().status, 'received')
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), '134.0000')
  const stock = (await get('/api/stock?sku=LED-12&wh=WH-DXB-MAIN', FIN)).json()[0]
  // (138 × 22 + 50 × 20) ÷ 188, where 138 = 84 + 6 + 18 + ... company-wide quantity before the receipt
  assert.ok(Number(stock.avgCost) < 22 && Number(stock.avgCost) > 20, stock.avgCost)
  const bill = await send('POST', '/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: 'BW-2026-88', poId: o.id, lines: [{ poLineNo: 1, qty: 50 }] }, FIN)
  assert.equal(bill.statusCode, 200, bill.body)
  assert.equal(bill.json().reverseChargeVat, '50.00'); assert.equal(bill.json().total, '1000.00')
  assert.equal(await bal('1410') - vatIn0, 50)
  assert.equal(await bal('2200') - vatOut0, -50)
  assert.equal((await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1, unitPrice: 1, taxCode: 'RC' }] }, OWN)).statusCode, 400)
})

test('expense bill without an order, then paying two bills with one payment and an advance', async () => {
  const rent = await send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'LB-RENT-12', branchId: 'BR-DXB', lines: [{ account: '6100', description: 'Warehouse rent December', unitPrice: '12000' }] }, FIN)
  assert.equal(rent.statusCode, 200, rent.body); assert.equal(rent.json().total, '12600.00')
  assert.equal((await send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'X1', branchId: 'BR-DXB', lines: [{ account: '1300', unitPrice: '5' }] }, FIN)).statusCode, 400)
  assert.equal((await send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'X2', branchId: 'BR-DXB', lines: [{ account: '1110', unitPrice: '5' }] }, FIN)).statusCode, 400)
  const open = (await get('/api/purchase-bills?supplierId=s4&open=true', FIN)).json()
  assert.equal(open.length, 1)
  const bank0 = await bal('1110')
  const tooMuch = await send('POST', '/api/supplier-payments', { supplierId: 's4', bankAccount: '1110', amount: '20000', allocations: [{ billId: rent.json().id, amount: '12600.01' }] }, FIN)
  assert.equal(tooMuch.statusCode, 409)
  assert.equal((await send('POST', '/api/supplier-payments', { supplierId: 's4', bankAccount: '2100', amount: '10', branchId: 'BR-DXB' }, FIN)).statusCode, 400)
  const pay = await send('POST', '/api/supplier-payments', { supplierId: 's4', bankAccount: '1110', amount: '13000', reference: 'CHQ 441', allocations: [{ billId: rent.json().id, amount: '12600' }] }, FIN)
  assert.equal(pay.statusCode, 200, pay.body)
  assert.equal(pay.json().advance, '400.00')
  // the cheque no. / transfer reference is kept with the payment and listed back (UAT 11 Dec: the pay form now sends it)
  assert.equal((await get('/api/supplier-payments', FIN)).json().find((r: Row) => r.id === pay.json().id)?.reference, 'CHQ 441')
  assert.equal(await bal('1110') - bank0, -13000)
  assert.equal(await bal('1280'), 400)
  assert.equal((await get('/api/purchase-bills?supplierId=s4&open=true', FIN)).json().length, 0)
  // Paying a paid bill again is refused.
  assert.equal((await send('POST', '/api/supplier-payments', { supplierId: 's4', bankAccount: '1110', amount: '1', allocations: [{ billId: rent.json().id, amount: '1' }] }, FIN)).statusCode, 409)
  // Warehouse and sales cannot pay.
  assert.equal((await send('POST', '/api/supplier-payments', { supplierId: 's4', bankAccount: '1110', amount: '1', branchId: 'BR-SHJ' }, WH)).statusCode, 403)
})

test('payables are aged by due date; the books balance', async () => {
  const ap = (await get('/api/payables', FIN)).json()
  const ng = ap.rows.find((r: Row) => r.supplierId === 's3')
  assert.equal(ng.outstanding, '1108.80'); assert.equal(ng.current, '1108.80')
  const tb = (await get('/api/trial-balance', FIN)).json()
  assert.equal(tb.totals.debit, tb.totals.credit)
  // Accounts Payable in the ledger equals the open bills.
  const open = (await get('/api/purchase-bills?open=true', FIN)).json().reduce((s: number, b: Row) => s + Number(b.outstanding), 0)
  assert.equal(-(await bal('2100')), Math.round(open * 100) / 100)
})

test('a sales user cannot raise orders; a supplier in a foreign currency gets orders in it (MC-03), with its rate', async () => {
  assert.equal((await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: 1 }] }, SAL)).statusCode, 403)
  const usd = (await send('POST', '/api/suppliers', { name: 'Dollar Supplier', currency: 'USD', allowedCurrencies: ['AED'], country: 'US', vatTreatment: 'overseas' }, FIN)).json()
  // MC-001 replaced the old hold-back: with no USD rate set yet, the order asks for one
  const r = await send('POST', '/api/purchase-orders', { supplierId: usd.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: 1 }] }, OWN)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /USD/)
  // the rate given on the order: the order is in the supplier's currency; the base currency chosen instead: a plain order
  const inUsd = (await send('POST', '/api/purchase-orders', { supplierId: usd.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: 1 }], fx: { currency: 'USD', rate: '3.6725' } }, OWN)).json()
  assert.equal(inUsd.currency, 'USD')
  const inAed = (await send('POST', '/api/purchase-orders', { supplierId: usd.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: 1 }], fx: { currency: 'AED', rate: '1' } }, OWN)).json()
  assert.equal(inAed.currency, null)
  // Services are billed through accounts, not ordered as stock.
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'SVC-X', name: 'Service', uom: 'PCS', kind: 'service' }, OWN)).statusCode, 200)
  assert.equal((await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SVC-X', qty: 1, unitPrice: 1 }] }, OWN)).statusCode, 400)
})
