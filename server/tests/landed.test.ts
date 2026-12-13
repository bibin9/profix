import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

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

let forwarder = '', customs = '', po = ''
test('setup: a freight forwarder and the customs broker are suppliers; an order is received in Sharjah', async () => {
  forwarder = (await send('POST', '/api/suppliers', { name: 'Gulf Star Freight Forwarding LLC', city: 'Dubai', creditDays: 30 }, FIN)).json().id
  customs = (await send('POST', '/api/suppliers', { name: 'Al Hamriya Customs Clearing', city: 'Sharjah', creditDays: 7 }, FIN)).json().id
  assert.ok(forwarder && customs)
  po = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 100, unitPrice: '17.50' }, { sku: 'DB-12W', qty: 10, unitPrice: '145' }] }, FIN)).json().id
  assert.equal((await send('POST', `/api/purchase-orders/${po}/confirm`, {}, FIN)).statusCode, 200)
  assert.equal((await send('POST', `/api/purchase-orders/${po}/receive`, {}, WH)).statusCode, 200)
})

test('charge types are a dropdown list with "+ New" for finance and purchasing, not sales', async () => {
  const l = (await get('/api/lists/landed_charge', FIN)).json()
  assert.equal(l.canCreate, true)
  assert.ok(l.rows.some((r: Row) => r.code === 'Freight'))
  assert.equal((await get('/api/lists/landed_charge', SAL)).json().canCreate, false)
  assert.equal((await send('POST', '/api/lists/landed_charge', { name: 'Port storage' }, FIN)).statusCode, 200)
})

let bill = ''
test('one bill: the supplier is owed the goods price; freight and customs are owed to their own suppliers; item cost includes them', async () => {
  const inv0 = await bal('1300'), mcb0 = await avg('MCB-32')
  const r = await send('POST', '/api/purchase-bills', {
    supplierId: 's3', supplierInvoiceNo: 'NG-2001', poId: po, lines: [{ poLineNo: 1, qty: 100 }, { poLineNo: 2, qty: 10 }],
    charges: [
      { supplierId: forwarder, supplierInvoiceNo: 'GSF-7781', chargeType: 'freight', amount: '320' },
      { supplierId: customs, supplierInvoiceNo: 'AHC-0412', chargeType: 'Customs duty', amount: '160', taxCode: 'EX' },
    ],
  }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  bill = r.json().id
  assert.equal(r.json().total, '3360.00') // the main supplier: 3,200 goods + 5% VAT, charges not included
  assert.equal(r.json().charges.length, 2)
  const [fr, cu] = r.json().charges
  assert.match(fr.docNo, /^BILL-/); assert.equal(fr.chargeType, 'Freight'); assert.equal(fr.total, '336.00') // 320 + 5% VAT
  assert.equal(cu.total, '160.00')
  // Spread by value: breakers 1,750 of 3,200, boards 1,450.
  const lines = r.json().landedCost as Row[]
  assert.deepEqual(lines.map(l => [l.sku, l.charges, l.landed, l.landedUnitCost]), [['MCB-32', '262.50', '2012.50', '20.1250'], ['DB-12W', '217.50', '1667.50', '166.7500']])
  assert.equal(Math.round((await bal('1300') - inv0) * 100) / 100, 480) // all held in stock
  assert.ok(await avg('MCB-32') > mcb0)
  assert.equal(await owed('s3'), '3360.00'); assert.equal(await owed(forwarder), '336.00'); assert.equal(await owed(customs), '160.00')
  // The landed cost view shows the same split.
  const v = (await get(`/api/purchase-bills/${bill}/landed-cost`, FIN)).json()
  assert.equal(v.allocateBy, 'value'); assert.equal(v.charges.length, 2); assert.equal(v.lines[0].landed, '2012.50')
  const list = (await get('/api/purchase-bills', FIN)).json() as Row[]
  assert.equal(list.filter(b => b.landedFor === bill).length, 2)
  // Each charge is paid to its own supplier like any bill.
  const pay = await send('POST', '/api/supplier-payments', { supplierId: forwarder, bankAccount: '1110', amount: '336', allocations: [{ billId: fr.id, amount: '336' }] }, FIN)
  assert.equal(pay.statusCode, 200, pay.body)
  assert.equal(await owed(forwarder), undefined)
})

test('a charge on goods partly sold already: the sold share goes to cost of sales, the rest raises the average cost; spread by quantity', async () => {
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'SOL-450', name: 'Solar Panel 450W', uom: 'PCS', salePrice: '600' }, OWN)).statusCode, 200)
  const p2 = (await send('POST', '/api/purchase-orders', { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SOL-450', qty: 10, unitPrice: '400' }] }, FIN)).json().id
  await send('POST', `/api/purchase-orders/${p2}/confirm`, {}, FIN)
  assert.equal((await send('POST', `/api/purchase-orders/${p2}/receive`, {}, OWN)).statusCode, 200)
  const inv = (await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SOL-450', qty: 6 }] }, SAL)).json()
  assert.equal((await send('POST', `/api/sales-invoices/${inv.id}/deliver`, {}, OWN)).statusCode, 200)
  const cogs0 = await bal('5000'), inv0 = await bal('1300')
  const r = await send('POST', '/api/purchase-bills', {
    supplierId: 's4', supplierInvoiceNo: 'LB-5501', poId: p2, lines: [{ poLineNo: 1, qty: 10 }], allocateBy: 'qty',
    charges: [{ supplierId: forwarder, supplierInvoiceNo: 'GSF-7790', chargeType: 'Transport', amount: '100' }],
  }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(Math.round((await bal('5000') - cogs0) * 100) / 100, 60) // 6 of 10 already sold
  assert.equal(Math.round((await bal('1300') - inv0) * 100) / 100, 40)
  assert.equal(await avg('SOL-450'), 410) // 400 + 40 ÷ 4 still held
  assert.equal(r.json().landedCost[0].landedUnitCost, '410.0000')
})

test('refusals: no item lines to spread over, a charge type not on the list, a duplicate charge invoice (nothing is posted), and roles without finance', async () => {
  const exp = await send('POST', '/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: 'CC-1', branchId: 'BR-DXB', lines: [{ account: '6200', unitPrice: '50' }],
    charges: [{ supplierId: forwarder, supplierInvoiceNo: 'GSF-8001', chargeType: 'Freight', amount: '10' }] }, FIN)
  assert.equal(exp.statusCode, 400); assert.match(exp.json().message, /item lines/)
  const p3 = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: 50, unitPrice: '6' }] }, FIN)).json().id
  await send('POST', `/api/purchase-orders/${p3}/confirm`, {}, FIN)
  await send('POST', `/api/purchase-orders/${p3}/receive`, {}, WH)
  const body = (inv: string, type = 'Freight') => ({ supplierId: 's3', supplierInvoiceNo: 'NG-2002', poId: p3, lines: [{ poLineNo: 1, qty: 50 }],
    charges: [{ supplierId: forwarder, supplierInvoiceNo: inv, chargeType: type, amount: '30' }] })
  const t = await send('POST', '/api/purchase-bills', body('GSF-9001', 'Air miles'), FIN)
  assert.equal(t.statusCode, 400); assert.match(t.json().message, /not in landed cost charge types/)
  const dup = await send('POST', '/api/purchase-bills', body('GSF-7781'), FIN)
  assert.equal(dup.statusCode, 409); assert.match(dup.json().message, /GSF-7781 .* already been entered/)
  assert.equal((await send('POST', '/api/purchase-bills', body('GSF-9001'), SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/purchase-bills', body('GSF-9001'), WH)).statusCode, 403)
  // Nothing from the refused attempts was kept: the same main invoice number posts now.
  assert.equal((await send('POST', '/api/purchase-bills', body('GSF-9001'), FIN)).statusCode, 200)
  const tb = (await get('/api/trial-balance', FIN)).json().rows as Row[]
  assert.equal(Math.round(tb.reduce((s, r) => s + Number(r.debit), 0) * 100), Math.round(tb.reduce((s, r) => s + Number(r.credit), 0) * 100))
  await assert.rejects(owner.query(`UPDATE landed_cost_alloc SET amount=0 WHERE company_id='marwa'`))
})
