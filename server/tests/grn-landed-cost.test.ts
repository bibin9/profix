import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Client, 20 Dec: landed costs entered on the goods receipt itself, if any. Each charge line has its own supplier and
   invoice; one save posts the receipt and its landed costs together (one voucher and bill per supplier invoice), or nothing. */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'yousuf', 'aisha', 'layla'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; WH = c[1]!; SAL = c[2]!; OWN = c[3]!
})
after(async () => teardown?.())

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const tag = Date.now()
const order = async (lines: { sku: string; qty: number; unitPrice: string }[]) => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines }, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN))
  return po.id as string
}

test('the receipt and two suppliers\' charges are saved together: one bill per supplier invoice, spread over the lines by value', async () => {
  const po = await order([{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }]) // 300 + 200
  const r = await ok(send(`/api/purchase-orders/${po}/receive`, { landed: { allocateBy: 'value', charges: [
    { supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, label: 'Freight', amount: '60', vat: true },
    { supplierId: 's2', supplierInvoiceNo: `CUS-${tag}`, label: 'Customs duty', amount: '40', vat: false },
    { supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, label: 'Handling', amount: '0' }, // nothing typed: left out
  ] } }, WH))
  assert.equal(r.landed.length, 2)
  const [frt, cus] = r.landed as [R, R]
  assert.equal(frt.supplierId, 's1'); assert.equal(frt.total, '60.00'); assert.equal(frt.vat, '3.00')
  assert.equal(cus.supplierId, 's2'); assert.equal(cus.total, '40.00'); assert.equal(cus.vat, '0.00')
  // by value: 300 of 500 and 200 of 500
  const share = (v: R, sku: string) => Number(v.alloc.find((a: R) => a.sku === sku).amount)
  assert.equal(share(frt, 'MCB-32') + share(cus, 'MCB-32'), 60)
  assert.equal(share(frt, 'LED-12') + share(cus, 'LED-12'), 40)
  // each charge is a bill owed to its own supplier
  const bills = (await get('/api/purchase-bills', FIN)).json() as R[]
  assert.ok(bills.some(b => b.docNo === frt.chargeBillNo && b.supplierId === 's1'))
  assert.ok(bills.some(b => b.docNo === cus.chargeBillNo && b.supplierId === 's2'))
  // both show on the landed costs list, on the same receipt
  const vs = ((await get('/api/landed-costs', FIN)).json() as R[]).filter(v => v.receiptNo === r.receipt.docNo)
  assert.equal(vs.length, 2)
})

test('without charges the receipt is as before; a charge without its supplier or invoice is refused and nothing is saved', async () => {
  const po = await order([{ sku: 'MCB-32', qty: 2, unitPrice: '30' }])
  const bad = await send(`/api/purchase-orders/${po}/receive`, { landed: { charges: [{ supplierId: '', supplierInvoiceNo: 'X', label: 'Freight', amount: '10' }] } }, WH)
  assert.equal(bad.statusCode, 400)
  const noInv = await send(`/api/purchase-orders/${po}/receive`, { landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: '', label: 'Freight', amount: '10' }] } }, WH)
  assert.equal(noInv.statusCode, 400)
  // the same invoice number again from the same supplier: the whole receipt is refused, the order still waits for its goods
  const used = await send(`/api/purchase-orders/${po}/receive`, { landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, label: 'Freight', amount: '10' }] } }, WH)
  assert.equal(used.statusCode, 409)
  const o = (await get(`/api/purchase-orders/${po}`, FIN)).json() as R
  assert.equal(o.status, 'open')
  const plain = await ok(send(`/api/purchase-orders/${po}/receive`, {}, WH))
  assert.deepEqual(plain.landed, [])
})

test('Sales cannot receive goods', async () => {
  const po = await order([{ sku: 'MCB-32', qty: 1, unitPrice: '30' }])
  assert.equal((await send(`/api/purchase-orders/${po}/receive`, {}, SAL)).statusCode, 403)
})

/* Client, 26 Dec: "Multi PO to single GRN, landed cost column is missing". Charges go on a receipt of several orders, and on
   one without an order, at receiving or later from Landed Costs. */
const stockIs = async (sku: string) => Number(((await owner.query(`SELECT book_value AS v FROM item_cost WHERE company_id='marwa' AND sku=$1`, [sku])).rows[0]?.v) ?? 0)
const balanced = async () => { const t = (await get('/api/trial-balance', FIN)).json().totals; assert.equal(t.debit, t.credit) }
const sum = (rows: R[], k: string) => Math.round(rows.reduce((t, a) => t + Number(a[k]), 0) * 100) / 100

test('several orders on one receipt: the charges spread over every order\'s lines, also the same item on both, and part quantities', async () => {
  const a = await order([{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }])
  const b = await order([{ sku: 'MCB-32', qty: 10, unitPrice: '50' }])
  const before = { mcb: await stockIs('MCB-32'), led: await stockIs('LED-12') }
  // 300 + 100 (half of the LED line) + 400 (8 of 10) = 800
  const r = await ok(send('/api/goods-receipts', { deliveryNote: 'DN-M', lines: [{ poId: a, lineNo: 1, qty: 10 }, { poId: a, lineNo: 2, qty: 10 }, { poId: b, lineNo: 1, qty: 8 }],
    landed: { allocateBy: 'value', charges: [{ supplierId: 's1', supplierInvoiceNo: `M1-${tag}`, label: 'Freight', amount: '80', vat: true }] } }, WH))
  const v = r.landed[0] as R
  assert.equal(v.total, '80.00'); assert.equal(v.vat, '4.00')
  const amt = (po: string, line: number) => v.alloc.find((x: R) => x.poId === po && x.poLineNo === line)?.amount
  assert.deepEqual([amt(a, 1), amt(a, 2), amt(b, 1)], ['30.00', '10.00', '40.00'])
  assert.equal(sum(v.alloc, 'toStock'), 80, 'all of it is still in stock')
  assert.equal(Math.round((await stockIs('MCB-32') - before.mcb) * 100) / 100, 300 + 400 + 70)
  assert.equal(Math.round((await stockIs('LED-12') - before.led) * 100) / 100, 110)
  // the voucher names both orders, and both orders lead to it
  const nos = (await owner.query('SELECT doc_no FROM purchase_order WHERE id = ANY($1) ORDER BY doc_no', [[a, b]])).rows.map((x: R) => x.doc_no)
  const listed = ((await get('/api/landed-costs', WH)).json() as R[]).find(x => x.id === v.id)!
  assert.equal(listed.poNo, nos.join(', ')); assert.equal(listed.branchId, 'BR-SHJ'); assert.equal(listed.goodsSupplierId, 's3')
  assert.equal(listed.alloc.length, 3)
  const rel = await get(`/api/related/landed/${v.id}`, FIN)
  if (rel.statusCode === 200) for (const no of nos) assert.ok(rel.body.includes(no), no)
  await balanced()
})

test('the same item on two orders, most of it sold again: what is held is counted once, the rest goes to cost of goods sold', async () => {
  await ok(send('/api/items', { brand: 'Generic', sku: `LC-${tag}`, name: 'Landed test lamp', uom: 'PCS', kind: 'stock', salePrice: '90' }, OWN))
  const sku = `LC-${tag}`
  const a = await order([{ sku, qty: 10, unitPrice: '10' }]), b = await order([{ sku, qty: 10, unitPrice: '10' }])
  const r = await ok(send('/api/goods-receipts', { lines: [{ poId: a, lineNo: 1, qty: 10 }, { poId: b, lineNo: 1, qty: 10 }] }, WH))
  await ok(send('/api/adjustments', { wh: 'WH-SHJ', reason: 'damage', lines: [{ sku, qty: -15 }] }, OWN))
  // offered on Landed Costs, although it combines two orders
  const offered = ((await get('/api/landed-costs/receipts', WH)).json() as R[]).find(x => x.id === r.id)!
  assert.match(offered.poNo, /, /)
  const v = await ok(send('/api/landed-costs', { receiptId: r.id, supplierId: 's1', supplierInvoiceNo: `M2-${tag}`, allocateBy: 'qty', charges: [{ label: 'Freight', amount: '20' }] }, WH))
  assert.equal(sum(v.alloc, 'toStock'), 5); assert.equal(sum(v.alloc, 'toCogs'), 15)
  assert.equal(await stockIs(sku), 55)
  assert.equal(((await get('/api/landed-costs/receipts', WH)).json() as R[]).some(x => x.id === r.id), false, 'not offered twice')
  await balanced()
})

test('without an order: the charges go on the stock items; a service on the receipt takes none, and a receipt of services only is refused', async () => {
  await ok(send('/api/items', { brand: 'Generic', sku: `SV-${tag}`, name: 'Unloading', uom: 'PCS', kind: 'service', salePrice: '10' }, OWN))
  const svc = { sku: `SV-${tag}`, qty: 1, unitCost: '500' }
  const r = await ok(send('/api/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 2, unitCost: '30' }, svc, { sku: 'LED-12', qty: 4, unitCost: '10' }],
    landed: { allocateBy: 'value', charges: [{ supplierId: 's1', supplierInvoiceNo: `N1-${tag}`, label: 'Freight', amount: '10' }] } }, WH))
  assert.deepEqual(r.landed[0].alloc.map((x: R) => [x.sku, x.amount]).sort(), [['LED-12', '4.00'], ['MCB-32', '6.00']])
  const listed = ((await get('/api/landed-costs', WH)).json() as R[]).find(x => x.id === r.landed[0].id)!
  assert.equal(listed.poNo, ''); assert.equal(listed.poId, null)
  const n = Number((await owner.query(`SELECT count(*) AS n FROM goods_receipt WHERE company_id='marwa'`)).rows[0]!.n)
  const bad = await send('/api/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', lines: [svc], landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: `N2-${tag}`, label: 'Freight', amount: '5' }] } }, WH)
  assert.equal(bad.statusCode, 400); assert.match(bad.json().message, /stock items/)
  assert.equal(Number((await owner.query(`SELECT count(*) AS n FROM goods_receipt WHERE company_id='marwa'`)).rows[0]!.n), n, 'nothing is saved')
  // an order's receipt with an extra item on it
  const po = await order([{ sku: 'MCB-32', qty: 2, unitPrice: '30' }])
  const x = await ok(send('/api/goods-receipts', { poId: po, lines: [{ lineNo: 1, qty: 2 }, { sku: 'LED-12', qty: 4, unitCost: '10' }],
    landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: `N3-${tag}`, label: 'Freight', amount: '10' }] } }, WH))
  assert.equal(sum(x.landed[0].alloc, 'amount'), 10); assert.equal(x.landed[0].alloc.length, 2)
  await balanced()
})

test('another branch: a storekeeper of Sharjah does not see or add to a Dubai receipt', async () => {
  const r = await ok(send('/api/goods-receipts', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 2, unitCost: '30' }] }, OWN))
  assert.equal(((await get('/api/landed-costs/receipts', WH)).json() as R[]).some(x => x.id === r.id), false)
  assert.ok(((await get('/api/landed-costs/receipts', FIN)).json() as R[]).some(x => x.id === r.id))
  const body = { receiptId: r.id, supplierId: 's1', supplierInvoiceNo: `B1-${tag}`, charges: [{ label: 'Freight', amount: '5' }] }
  assert.equal((await send('/api/landed-costs', body, WH)).statusCode, 404)
  const v = await ok(send('/api/landed-costs', body, OWN))
  assert.equal(((await get('/api/landed-costs', WH)).json() as R[]).some(x => x.id === v.id), false)
})
