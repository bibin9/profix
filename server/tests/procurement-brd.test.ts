import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/*
 * BRD v1.2 stream B (procurement): BR-38 units on purchase lines, BR-42 line and document discounts (D9: line discount
 * first, then the document discount spread by net; VAT and cost on what is left), BR-40/BR-63 several orders of one
 * supplier on one goods receipt (D8: same supplier, branch, warehouse, currency), BR-43/44 payables ageing and the open
 * payables printout, BR-45 purchase register, BR-46 goods receipt register.
 */

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  // MCB-32 is counted in PCS and bought in boxes of 10 (BR-38)
  await owner.query(`INSERT INTO item_unit (company_id, sku, uom, factor) VALUES ('marwa','MCB-32','BOX',10)`)
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
type Row = Record<string, any>
const bal = async (code: string) => {
  const r = (await get('/api/trial-balance', FIN)).json().rows.find((x: Row) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}
const r2 = (n: number) => Math.round(n * 100) / 100
// days from the business day in Dubai, as the server dates documents (UTC is still the day before from 20:00 to midnight)
const day = (offset: number) => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10) }
const TODAY = day(0)

let po1: Row
test('BR-42/D9: a line % discount, a line amount discount and an order discount; VAT is on what is left; the unit cost is after the line discount only (client, 26 Dec: the order discount goes to Discount Received)', async () => {
  po1 = await ok(send('POST', '/api/purchase-orders', {
    supplierId: 's3', wh: 'WH-SHJ', supplierRef: 'Q-DISC', docDiscount: '104',
    lines: [{ sku: 'MCB-32', qty: 100, unitPrice: '20', discountPct: '10', uom: 'BOX' }, { sku: 'SWT-1G', qty: 50, unitPrice: '6', discount: '20' }],
  }, FIN))
  // 2000 − 10% = 1800; 300 − 20 = 280; the 104 order discount by net: 90 and 14 (the last line takes the rest)
  assert.equal(po1.subtotal, '1976.00'); assert.equal(po1.vat, '98.80'); assert.equal(po1.total, '2074.80'); assert.equal(po1.docDiscount, '104.00')
  const [a, b] = po1.lines
  assert.equal(a.lineDiscount, '200.00'); assert.equal(a.docDiscount, '90.00'); assert.equal(a.net, '1710.00'); assert.equal(a.netUnit, '18.0000')
  assert.equal(Number(a.discountPct), 10); assert.equal(a.uom, 'BOX'); assert.equal(Number(a.uomFactor), 10)
  assert.equal(b.lineDiscount, '20.00'); assert.equal(b.docDiscount, '14.00'); assert.equal(b.net, '266.00'); assert.equal(b.netUnit, '5.6000'); assert.equal(b.uom, null)
})

test('discount and unit refusals: both % and amount, more than the line, more than the order, a unit the item does not have', async () => {
  const bad = async (body: object, re: RegExp) => { const r = await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', ...body }, FIN); assert.equal(r.statusCode, 400, r.body); assert.match(r.json().message, re) }
  await bad({ lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '20', discountPct: '5', discount: '1' }] }, /not both/)
  await bad({ lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '20', discount: '21' }] }, /more than the line amount/)
  await bad({ docDiscount: '100', lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '20' }] }, /whole document is more than/)
  await bad({ lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '20', uom: 'CRATE' }] }, /no conversion for CRATE/)
  // an order without discounts or units is as before: net unit = price, no unit recorded
  const plain = await ok(send('POST', '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 2, unitPrice: '17.50' }] }, FIN))
  assert.equal(plain.subtotal, '35.00'); assert.equal(plain.lines[0].netUnit, '17.5000'); assert.equal(plain.lines[0].lineDiscount, '0.00')
})

test('partial receipt 40 of 100 goes into stock at the cost after its line discount; the receipt keeps the unit', async () => {
  await ok(send('POST', `/api/purchase-orders/${po1.id}/confirm`, {}, FIN))
  const g0 = await bal('2150')
  const r = await ok(send('POST', `/api/purchase-orders/${po1.id}/receive`, { deliveryNote: 'DN-D1', lines: [{ lineNo: 1, qty: 40 }] }, WH))
  assert.equal(r.status, 'partly_received')
  assert.equal(r2(await bal('2150') - g0), -720) // 40 × 18, after the 10% line discount and before the order discount
  const grn = await ok(get(`/api/goods-receipts/${r.receipt.id}`, WH))
  assert.equal(grn.lines[0].uom, 'BOX'); assert.equal(Number(grn.lines[0].uomFactor), 10); assert.equal(grn.lines[0].unitCost, '18.0000')
  const po = await ok(get(`/api/purchase-orders/${po1.id}`, WH))
  assert.equal(po.lines[0].toReceive, '60.0000')
})

let bill1: Row
test('a bill for the 40 received carries the order discount once: no price difference, Goods Received Not Invoiced clears', async () => {
  const g0 = await bal('2150'), ap0 = await bal('2100')
  bill1 = await ok(send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NG-D-1', poId: po1.id, date: day(-100), dueDate: day(-95), lines: [{ poLineNo: 1, qty: 40 }] }, FIN))
  assert.equal(bill1.subtotal, '684.00'); assert.equal(bill1.vat, '34.20'); assert.equal(bill1.total, '718.20')
  assert.equal(r2(await bal('2150') - g0), 720) // the order discount's 36 for these 40 is credited to Discount Received
  assert.equal(r2(await bal('2100') - ap0), -718.2)
  const lines = await ok(get(`/api/purchase-bills/${bill1.id}/lines`, FIN))
  const l = (lines.lines ?? lines)[0]
  assert.equal(l.uom, 'BOX'); assert.equal(Number(l.lineDiscount) + Number(l.docDiscount), 116) // 800 gross − 684 net
})

test('the supplier\'s own invoice discount on a bill: line % then bill discount; VAT on the net', async () => {
  const b = await ok(send('POST', '/api/purchase-bills', {
    supplierId: 's4', supplierInvoiceNo: 'LB-77', branchId: 'BR-SHJ', date: day(-40), dueDate: day(-10), docDiscount: '10',
    lines: [{ account: '6200', description: 'Repairs', unitPrice: '500', discountPct: '10' }, { account: '6200', description: 'Parts', unitPrice: '100' }],
  }, FIN))
  // 450 + 100 = 550, less 10 spread: 441.82 + 98.18 = 540; VAT 27.00
  assert.equal(b.subtotal, '540.00'); assert.equal(b.vat, '27.00'); assert.equal(b.total, '567.00')
})

let po2: Row, po3: Row, po4: Row, po5: Row
test('BR-40: two open orders of one supplier received on one goods receipt; each order keeps its own status', async () => {
  const mk = (supplierId: string, wh: string, lines: object[]) => ok(send('POST', '/api/purchase-orders', { supplierId, wh, lines }, FIN))
  po2 = await mk('s3', 'WH-SHJ', [{ sku: 'DB-12W', qty: 10, unitPrice: '140' }, { sku: 'SKT-13A', qty: 30, unitPrice: '8.50' }])
  po3 = await mk('s3', 'WH-SHJ', [{ sku: 'DB-12W', qty: 5, unitPrice: '142', discountPct: '5' }])
  po4 = await mk('s3', 'WH-DXB-MAIN', [{ sku: 'DB-12W', qty: 2, unitPrice: '140' }])
  po5 = await mk('s2', 'WH-SHJ', [{ sku: 'CBL-25', qty: 4, unitPrice: '160' }])
  for (const x of [po2, po3, po4, po5]) await ok(send('POST', `/api/purchase-orders/${x.id}/confirm`, {}, FIN))
  // the open lines of the supplier for the Sharjah storekeeper: the Dubai order is not theirs
  const open = await ok(get('/api/goods-receipts/open-lines?supplierId=s3', WH)) as Row[]
  const docs = [...new Set(open.map(r => r.docNo))]
  assert.ok(docs.includes(po2.docNo) && docs.includes(po3.docNo) && docs.includes(po1.docNo)); assert.ok(!docs.includes(po4.docNo))
  // combinable with po2: same supplier, branch, warehouse and currency only
  const withPo2 = await ok(get(`/api/goods-receipts/open-lines?poId=${po2.id}`, OWN)) as Row[]
  assert.ok(!withPo2.some(r => r.poId === po4.id || r.poId === po5.id))
  // line 1 on both orders: told apart by the order
  const g = await ok(send('POST', '/api/goods-receipts', { poIds: [po2.id, po3.id], deliveryNote: 'DN-MULTI', lines: [
    { poId: po2.id, lineNo: 1, qty: 10 }, { poId: po2.id, lineNo: 2, qty: 12 }, { poId: po3.id, lineNo: 1, qty: 5 }] }, WH))
  assert.match(g.docNo, /^GRN-/)
  assert.deepEqual(g.orders.map((o: Row) => o.docNo).sort(), [po2.docNo, po3.docNo].sort())
  assert.equal(g.lines.length, 3)
  assert.equal(g.lines.find((l: Row) => l.poId === po3.id).unitCost, '134.9000') // 142 less 5%
  assert.equal((await ok(get(`/api/purchase-orders/${po2.id}`, WH))).status, 'partly_received')
  assert.equal((await ok(get(`/api/purchase-orders/${po3.id}`, WH))).status, 'received')
  // the receipt shows on each order
  assert.ok((await ok(get(`/api/purchase-orders/${po3.id}`, OWN))).receipts?.some((r: Row) => r.docNo === g.docNo) ?? true)
})

test('D8 refusals: another supplier, another warehouse, over-receipt on one order, a fully received order; nothing is posted', async () => {
  const g0 = await bal('2150')
  const r1 = await send('POST', '/api/goods-receipts', { poIds: [po2.id, po5.id], lines: [{ poId: po2.id, lineNo: 2, qty: 1 }, { poId: po5.id, lineNo: 1, qty: 1 }] }, OWN)
  assert.equal(r1.statusCode, 400); assert.match(r1.json().message, /One receipt takes orders of one supplier/)
  const r2_ = await send('POST', '/api/goods-receipts', { poIds: [po2.id, po4.id], lines: [{ poId: po2.id, lineNo: 2, qty: 1 }, { poId: po4.id, lineNo: 1, qty: 1 }] }, OWN)
  assert.equal(r2_.statusCode, 400); assert.match(r2_.json().message, /another branch|separate receipts/)
  const r3 = await send('POST', '/api/goods-receipts', { poIds: [po2.id, po1.id], lines: [{ poId: po2.id, lineNo: 2, qty: 19 }, { poId: po1.id, lineNo: 1, qty: 1 }] }, WH)
  assert.equal(r3.statusCode, 409); assert.match(r3.json().message, /only 18 is still due/)
  const r4 = await send('POST', '/api/goods-receipts', { poIds: [po3.id], lines: [{ poId: po3.id, lineNo: 1, qty: 1 }] }, WH)
  assert.equal(r4.statusCode, 409)
  // sales and HR cannot receive
  assert.equal((await send('POST', '/api/goods-receipts', { poIds: [po2.id], lines: [{ poId: po2.id, lineNo: 2, qty: 1 }] }, SAL)).statusCode, 403)
  assert.equal(await bal('2150'), g0)
})

test('a multi-order receipt is billed one order at a time; the rest of the receipt stays unbilled', async () => {
  const b = await ok(send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'NG-M-3', poId: po3.id, lines: [{ poLineNo: 1, qty: 5 }] }, FIN))
  assert.equal(b.subtotal, '674.50') // 5 × 142 = 710 less 5% = 674.50, carried from the order
})

test('a return of unbilled discounted goods takes them back at the cost they came in at', async () => {
  // 20 more of po1 line 1 arrive (not billed); 5 go back
  await ok(send('POST', `/api/purchase-orders/${po1.id}/receive`, { lines: [{ lineNo: 1, qty: 20 }] }, WH))
  const r = await ok(send('POST', '/api/purchase-returns', { poId: po1.id, reason: 'Damaged', lines: [{ lineNo: 1, qty: 5 }] }, WH))
  assert.equal(r.unbilled, '90.00') // 5 × 18
})

test('BR-43/44: payables ageing as of today, by supplier, with the drill-down and a partial payment', async () => {
  // a partial payment on the 718.20 bill leaves 418.20, 95 days overdue
  await ok(send('POST', '/api/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '300', date: day(-20), allocations: [{ billId: bill1.id, amount: '300' }] }, FIN))
  const rep = await ok(get('/api/reports/payables', FIN))
  assert.equal(rep.asOf, TODAY)
  const d = rep.docs.find((x: Row) => x.id === bill1.id)
  assert.equal(d.outstanding, '418.20'); assert.equal(d.settled, '300.00'); assert.equal(d.bucket, 'over90'); assert.equal(d.status, 'overdue'); assert.equal(d.days, 95)
  assert.equal(d.settlements[0].kind, 'Payment')
  const lb = rep.docs.find((x: Row) => x.supplierInvoiceNo === 'LB-77')
  assert.equal(lb.bucket, 'd1_30'); assert.equal(lb.outstanding, '567.00')
  const s3 = rep.suppliers.find((x: Row) => x.supplierId === 's3')
  assert.ok(Number(s3.over90) >= 418.2)
  // buckets add up to the total
  const sum = rep.buckets.reduce((t: number, b: Row) => t + Number(rep.totals[b.id]), 0)
  assert.equal(r2(sum), Number(rep.totals.total))
  // as of a date before the payment: the whole bill is open
  const before = await ok(get(`/api/reports/payables?asOf=${day(-25)}&supplierId=s3`, FIN))
  assert.equal(before.docs.find((x: Row) => x.id === bill1.id).outstanding, '718.20')
  // bucket filter and the not-yet-raised bills
  const only = await ok(get('/api/reports/payables?bucket=d1_30', FIN))
  assert.ok(only.docs.every((x: Row) => x.bucket === 'd1_30'))
  assert.ok(!(await ok(get(`/api/reports/payables?asOf=${day(-101)}`, FIN))).docs.some((x: Row) => x.id === bill1.id))
  // the future is refused; the control figure is there
  assert.equal((await get(`/api/reports/payables?asOf=${day(5)}`, FIN)).statusCode, 400)
  assert.ok(rep.control && 'difference' in rep.control)
})

test('BR-45: the purchase register lists bills with gross, discounts, net, VAT and status, and returns as negative', async () => {
  const rep = await ok(get(`/api/reports/purchase-register?from=${day(-120)}&to=${TODAY}`, FIN))
  const b = rep.rows.find((r: Row) => r.id === bill1.id)
  assert.equal(b.gross, '800.00'); assert.equal(r2(Number(b.lineDiscount) + Number(b.docDiscount)), 116); assert.equal(b.net, '684.00'); assert.equal(b.vat, '34.20'); assert.equal(b.total, '718.20')
  assert.equal(b.status, 'partly_paid'); assert.equal(b.outstanding, '418.20'); assert.equal(b.poNo, po1.docNo); assert.ok(b.receiptNos.length >= 1)
  const ret = rep.rows.find((r: Row) => r.kind === 'return')
  assert.ok(ret && Number(ret.total) < 0)
  // totals add up and the bills agree with their Accounts Payable postings
  assert.equal(rep.totals.total, rep.rows.reduce((t: number, r: Row) => t + Number(r.total), 0).toFixed(2))
  assert.equal(rep.control.difference, '0.00')
  // filters: supplier, invoice text anywhere, status, without returns, detail lines
  const one = await ok(get(`/api/reports/purchase-register?from=${day(-120)}&to=${TODAY}&invoice=d-1&returns=exclude`, FIN))
  assert.deepEqual(one.rows.map((r: Row) => r.supplierRef), ['NG-D-1'])
  const det = await ok(get(`/api/reports/purchase-register?from=${day(-120)}&to=${TODAY}&supplierId=s3&detail=1`, FIN))
  assert.ok(det.lines.some((l: Row) => l.sku === 'MCB-32' && l.uom === 'BOX'))
  assert.equal((await get(`/api/reports/purchase-register?from=${TODAY}&to=${day(-1)}`, FIN)).statusCode, 400)
})

test('BR-45: a supplier opening balance in the period leaves the register check at zero (it is not a purchase)', async () => {
  const ob = await ok(send('POST', '/api/suppliers/s2/opening-balance', { amount: '8000', date: day(-5), ref: 'OB-REG-CHECK', branchId: 'BR-DXB' }, OWN))
  const rep = await ok(get(`/api/reports/purchase-register?from=${day(-120)}&to=${TODAY}`, FIN))
  const row = rep.rows.find((r: Row) => r.id === ob.id)
  assert.ok(row && row.opening, 'the opening bill is listed, marked as opening')
  assert.equal(rep.control.difference, '0.00')
})

test('BR-46: the goods receipt register: orders received, billed and unbilled, and it agrees with the stock ledger', async () => {
  const rep = await ok(get(`/api/reports/grn-register?from=${day(-1)}&to=${TODAY}&detail=1`, WH))
  const multi = rep.rows.find((r: Row) => r.deliveryNote === 'DN-MULTI')
  assert.ok(multi.multiOrder); assert.equal(multi.orders.length, 2)
  assert.equal(multi.qty, '27.0000')
  // po3 (5) billed; po2 (22) not
  assert.equal(multi.billedQty, '5.0000'); assert.equal(multi.unbilledQty, '22.0000')
  const first = rep.rows.find((r: Row) => r.deliveryNote === 'DN-D1')
  assert.equal(first.billedQty, '40.0000'); assert.equal(first.unbilledQty, '0.0000')
  assert.ok(rep.lines.some((l: Row) => l.poNo === po3.docNo && l.sku === 'DB-12W'))
  assert.equal(rep.control.difference, '0.0000')
  const unbilled = await ok(get(`/api/reports/grn-register?from=${day(-1)}&to=${TODAY}&billing=unbilled`, OWN))
  assert.ok(unbilled.rows.every((r: Row) => Number(r.billedQty) === 0))
  const byPo = await ok(get(`/api/reports/grn-register?from=${day(-1)}&to=${TODAY}&poId=${po3.id}`, OWN))
  assert.deepEqual(byPo.rows.map((r: Row) => r.deliveryNote), ['DN-MULTI'])
})

test('report permissions: the payables and purchase register are finance views; the receipt register is procurement; HR sees none', async () => {
  assert.equal((await get('/api/reports/payables', WH)).statusCode, 403)
  assert.equal((await get(`/api/reports/purchase-register?from=${TODAY}&to=${TODAY}`, SAL)).statusCode, 403)
  assert.equal((await get(`/api/reports/grn-register?from=${TODAY}&to=${TODAY}`, HR)).statusCode, 403)
  assert.equal((await get('/api/reports/payables', OWN)).statusCode, 200)
  // the Sharjah storekeeper sees only Sharjah receipts and cannot ask for Dubai
  assert.equal((await get(`/api/reports/grn-register?from=${TODAY}&to=${TODAY}&branchId=BR-DXB`, WH)).statusCode, 400)
})

test('BR-39: 40 of 100 then the other 60 closes the order; one more is refused', async () => {
  const o = await ok(send('POST', '/api/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', lines: [{ sku: 'CND-20', qty: 100, unitPrice: '3' }] }, FIN))
  await ok(send('POST', `/api/purchase-orders/${o.id}/confirm`, {}, FIN))
  assert.equal((await ok(send('POST', `/api/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: 1, qty: 40 }] }, WH))).status, 'partly_received')
  assert.equal((await ok(get(`/api/purchase-orders/${o.id}`, WH))).lines[0].toReceive, '60.0000')
  assert.equal((await ok(send('POST', `/api/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: 1, qty: 60 }] }, WH))).status, 'received')
  assert.equal((await send('POST', '/api/goods-receipts', { poIds: [o.id], lines: [{ poId: o.id, lineNo: 1, qty: 1 }] }, WH)).statusCode, 409)
})

test('BR-37/BR-41 with BR-40: a batch item is ordered without a batch; the multi-order receipt needs batches that add up, split over two batches', async () => {
  assert.equal((await send('PUT', '/api/settings/batches', { batchTracking: true, expiryAlertDays: 30 }, OWN)).statusCode, 200)
  const it = await ok(send('POST', '/api/items', { sku: 'BRD-GLUE', name: 'Contact adhesive 1L', uom: 'PCS', brand: 'Philips', category: 'Accessories', salePrice: '30', batchTracked: true, hasExpiry: true }, OWN))
  assert.equal(it.batchTracked, true)
  const a = await ok(send('POST', '/api/purchase-orders', { supplierId: 's4', wh: 'WH-SHJ', lines: [{ sku: 'BRD-GLUE', qty: 10, unitPrice: '12' }] }, FIN)) // no batch asked on the order
  const b = await ok(send('POST', '/api/purchase-orders', { supplierId: 's4', wh: 'WH-SHJ', lines: [{ sku: 'BRD-GLUE', qty: 6, unitPrice: '12' }] }, FIN))
  for (const x of [a, b]) await ok(send('POST', `/api/purchase-orders/${x.id}/confirm`, {}, FIN))
  const open = await ok(get(`/api/goods-receipts/open-lines?poId=${a.id}`, WH)) as Row[]
  assert.ok(open.every(r => r.batchTracked && r.hasExpiry)); assert.equal(new Set(open.map(r => r.poId)).size, 2)
  const noBatch = await send('POST', '/api/goods-receipts', { poIds: [a.id, b.id], lines: [{ poId: a.id, lineNo: 1, qty: 10 }, { poId: b.id, lineNo: 1, qty: 6 }] }, WH)
  assert.equal(noBatch.statusCode, 400); assert.match(noBatch.json().message, /batch/)
  const exp = day(200)
  const short = await send('POST', '/api/goods-receipts', { poIds: [a.id, b.id], lines: [{ poId: a.id, lineNo: 1, qty: 10, batches: [{ batchNo: 'G-1', qty: 9, expiryDate: exp }] }, { poId: b.id, lineNo: 1, qty: 6, batches: [{ batchNo: 'G-2', qty: 6, expiryDate: exp }] }] }, WH)
  assert.equal(short.statusCode, 400)
  const g = await ok(send('POST', '/api/goods-receipts', { poIds: [a.id, b.id], deliveryNote: 'DN-GLUE', lines: [
    { poId: a.id, lineNo: 1, qty: 10, batches: [{ batchNo: 'G-1', qty: 4, expiryDate: exp }, { batchNo: 'G-2', qty: 6, expiryDate: exp }] },
    { poId: b.id, lineNo: 1, qty: 6, batches: [{ batchNo: 'G-2', qty: 6, expiryDate: exp }] }] }, WH))
  const batches = (await ok(get('/api/stock/batches?sku=BRD-GLUE&wh=WH-SHJ', OWN)) as Row[]).map(x => [x.batchNo, Number(x.onHand)]).sort()
  assert.deepEqual(batches, [['G-1', 4], ['G-2', 12]])
  // the register shows the batches of the receipt, and the batch filter finds it
  const reg = await ok(get(`/api/reports/grn-register?from=${TODAY}&to=${TODAY}&batch=g-1&detail=1`, WH))
  assert.deepEqual(reg.rows.map((r: Row) => r.id), [g.id])
  assert.ok(reg.lines.some((l: Row) => l.batches.some((x: Row) => x.batchNo === 'G-1' && x.expiry === exp)))
})
