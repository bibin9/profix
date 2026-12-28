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
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10) // Dubai date, n days from today
const batches = async (sku: string, wh: string) => ((await get(`/api/stock/batches?sku=${sku}&wh=${wh}`, OWN)).json() as Row[]).map(b => [b.batchNo, Number(b.onHand)])
const SEAL = { brand: 'Generic', name: 'Silicone Sealant 300ml', uom: 'PCS', category: 'Accessories', salePrice: '18', batchTracked: true, hasExpiry: true }
let sku = ''

test('batch tracking is off until an administrator turns it on; then an item can be tracked by batch with expiry', async () => {
  assert.equal((await send('POST', '/api/items', SEAL, OWN)).statusCode, 400) // company switch is off
  assert.equal((await send('PUT', '/api/settings/batches', { batchTracking: true }, WH)).statusCode, 403)
  assert.equal((await send('PUT', '/api/settings/batches', { batchTracking: true, expiryAlertDays: 30 }, OWN)).statusCode, 200)
  assert.equal((await get('/api/settings/batches', SAL)).json().batchTracking, true)
  const r = await send('POST', '/api/items', SEAL, OWN)
  assert.equal(r.statusCode, 200, r.body); sku = r.json().sku
  assert.equal(r.json().batchTracked, true); assert.equal(r.json().hasExpiry, true)
  assert.equal((await send('POST', '/api/items', { ...SEAL, name: 'Expiry only', batchTracked: false }, OWN)).statusCode, 400)
  // An item that already has stock cannot switch to batches (its stock has no batch numbers).
  const led = (await get('/api/items/LED-12', OWN)).json()
  const sw = await send('PUT', '/api/items/LED-12', { ...led, sku: undefined, batchTracked: true }, OWN)
  assert.equal(sw.statusCode, 409); assert.match(sw.json().message, /has stock/)
})

test('goods receipt needs batch numbers and expiry dates that add up to the quantity', async () => {
  const po = (await send('POST', '/api/purchase-orders', { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 100, unitPrice: '9' }] }, FIN)).json().id
  await send('POST', `/api/purchase-orders/${po}/confirm`, {}, FIN)
  const noBatch = await send('POST', `/api/purchase-orders/${po}/receive`, {}, OWN)
  assert.equal(noBatch.statusCode, 400); assert.match(noBatch.json().message, /tracked by batch: enter the batch number and expiry date/)
  const noExpiry = await send('POST', `/api/purchase-orders/${po}/receive`, { lines: [{ lineNo: 1, qty: 100, batches: [{ batchNo: 'b-a', qty: 100 }] }] }, OWN)
  assert.equal(noExpiry.statusCode, 400); assert.match(noExpiry.json().message, /expiry date of batch B-A/)
  const short = await send('POST', `/api/purchase-orders/${po}/receive`, { lines: [{ lineNo: 1, qty: 100, batches: [{ batchNo: 'B-A', qty: 40, expiryDate: day(20) }] }] }, OWN)
  assert.equal(short.statusCode, 400); assert.match(short.json().message, /add up to 40, but the line is 100/)
  const ok = await send('POST', `/api/purchase-orders/${po}/receive`, { lines: [{ lineNo: 1, qty: 100, batches: [
    { batchNo: 'B-B', qty: 60, mfgDate: day(-10), expiryDate: day(200) }, { batchNo: 'B-A', qty: 40, mfgDate: day(-300), expiryDate: day(20) }] }] }, OWN)
  assert.equal(ok.statusCode, 200, ok.body)
  assert.deepEqual(await batches(sku, 'WH-DXB-MAIN'), [['B-A', 40], ['B-B', 60]]) // earliest expiry on top
  // Old expired stock found in the store, and a batch number reused with a different expiry is refused.
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 10, unitCost: '9', batches: [{ batchNo: 'B-OLD', qty: 10, expiryDate: day(-5) }] }] }, OWN)).statusCode, 200)
  const clash = await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 1, unitCost: '9', batches: [{ batchNo: 'B-B', qty: 1, expiryDate: day(100) }] }] }, OWN)
  assert.equal(clash.statusCode, 400); assert.match(clash.json().message, /already recorded with expiry/)
  // A normal item refuses batches.
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'LED-12', qty: 1, batches: [{ batchNo: 'X', qty: 1 }] }] }, OWN)).statusCode, 400)
})

test('expired and expiring batches raise alerts for inventory users in that branch', async () => {
  const a = (await get('/api/alerts', OWN)).json() as Row[]
  assert.deepEqual(a.filter(x => x.sku === sku).map(x => [x.type, x.batchNo]), [['batch_expired', 'B-OLD'], ['batch_expiring', 'B-A']])
  assert.match(a.find(x => x.batchNo === 'B-OLD')!.message!, /expired on .*: 10 PCS still in stock/)
  assert.equal(((await get('/api/alerts', WH)).json() as Row[]).filter(x => x.sku === sku).length, 0) // Sharjah supervisor: not his branch
})

let inv = ''
test('delivery picks the earliest expiry first and never sells an expired batch', async () => {
  const v = await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 45 }] }, SAL)
  assert.equal(v.statusCode, 200, v.body); inv = v.json().id
  const d = await send('POST', `/api/sales-invoices/${inv}/deliver`, {}, OWN)
  assert.equal(d.statusCode, 200, d.body)
  assert.deepEqual(await batches(sku, 'WH-DXB-MAIN'), [['B-OLD', 10], ['B-B', 55]]) // 40 from B-A, 5 from B-B; expired B-OLD skipped
  const moves = (await get(`/api/stock-moves?sku=${sku}&docId=${d.json().delivery.id}`, OWN)).json().rows as Row[]
  assert.deepEqual(moves.map(m => [m.batchNo, Number(m.qtyOut)]), [['B-A', 40], ['B-B', 5]])
  // Only 55 unexpired left: 60 is refused and the expired 10 is not counted.
  const big = (await send('POST', '/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 60 }] }, SAL)).json()
  const r = await send('POST', `/api/sales-invoices/${big.id}/deliver`, {}, OWN)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /Not enough unexpired stock .*55 available, 60 needed \(10 expired\)/)
  const exp = await send('POST', `/api/sales-invoices/${big.id}/deliver`, { lines: [{ lineNo: 1, qty: 10, batches: [{ batchNo: 'B-OLD', qty: 10 }] }] }, OWN)
  assert.equal(exp.statusCode, 409); assert.match(exp.json().message, /expired on .* cannot be sold/)
  // Choosing the batch by hand works for a valid batch.
  assert.equal((await send('POST', `/api/sales-invoices/${big.id}/deliver`, { lines: [{ lineNo: 1, qty: 5, batches: [{ batchNo: 'B-B', qty: 5 }] }] }, OWN)).statusCode, 200)
  assert.deepEqual(await batches(sku, 'WH-DXB-MAIN'), [['B-OLD', 10], ['B-B', 50]])
})

test('expired stock is written off from its batch, and its alert goes', async () => {
  const w = await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'write_off', notes: 'Expired', lines: [{ sku, qty: -10, batches: [{ batchNo: 'B-OLD', qty: 10 }] }] }, OWN)
  assert.equal(w.statusCode, 200, w.body)
  assert.deepEqual(await batches(sku, 'WH-DXB-MAIN'), [['B-B', 50]])
  assert.ok(!((await get('/api/alerts', OWN)).json() as Row[]).some(x => x.batchNo === 'B-OLD'))
})

test('a transfer sends batches and the other branch receives the same batches, in parts', async () => {
  const t = (await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku, qty: 6 }] }, OWN)).json()
  assert.equal((await send('POST', `/api/transfers/${t.id}/dispatch`, {}, OWN)).statusCode, 200)
  assert.deepEqual(await batches(sku, 'WH-DXB-MAIN'), [['B-B', 44]])
  assert.equal((await send('POST', `/api/transfers/${t.id}/receive`, { lines: [{ lineNo: 1, qty: 2 }] }, WH)).statusCode, 200)
  assert.deepEqual(await batches(sku, 'WH-SHJ'), [['B-B', 2]])
  assert.equal((await send('POST', `/api/transfers/${t.id}/receive`, {}, WH)).statusCode, 200)
  assert.deepEqual(await batches(sku, 'WH-SHJ'), [['B-B', 6]])
  // The Sharjah supervisor sees only Sharjah batches.
  const mine = (await get(`/api/stock/batches?sku=${sku}`, WH)).json() as Row[]
  assert.ok(mine.length > 0 && mine.every(b => b.wh === 'WH-SHJ'))
})

test('returned goods go back into the batch they were delivered from', async () => {
  const r = await send('POST', `/api/sales-invoices/${inv}/credit-note`, { reason: 'Customer returned unused tubes', lines: [{ lineNo: 1, qty: 3, returnQty: 3 }] }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  assert.deepEqual(await batches(sku, 'WH-DXB-MAIN'), [['B-B', 47]]) // the last batch that went out on that invoice
})

test('a stock count with more than the books hold takes the batch of the extra goods; short, it needs none (27 Dec)', async () => {
  const wh = 'WH-SHJ', held = (await batches(sku, wh)).reduce((s, b) => s + Number(b[1]), 0)
  const none = await send('POST', '/api/stock-counts', { wh, counts: [{ sku, qty: held + 4 }] }, WH)
  assert.equal(none.statusCode, 400); assert.match(none.json().message, /tracked by batch: enter the batch number and expiry date/)
  // the batch takes the difference only, worked out when the count posts
  const over = await send('POST', '/api/stock-counts', { wh, counts: [{ sku, qty: held + 4, batch: { batchNo: 'c-1', expiryDate: day(90) } }] }, WH)
  assert.equal(over.statusCode, 200, over.body)
  assert.deepEqual((await batches(sku, wh)).filter(b => b[0] === 'C-1'), [['C-1', 4]])
  // the goods were sold meanwhile and the count now matches, or is short: the batch typed is not used
  assert.equal((await send('POST', '/api/stock-counts', { wh, counts: [{ sku, qty: held + 4, batch: { batchNo: 'C-1', expiryDate: day(90) } }] }, WH)).json().differences, 0)
  const short = await send('POST', '/api/stock-counts', { wh, counts: [{ sku, qty: held + 3, batch: { batchNo: 'C-2', expiryDate: day(90) } }] }, WH)
  assert.equal(short.statusCode, 200, short.body)
  assert.equal((await batches(sku, wh)).some(b => b[0] === 'C-2'), false)
  assert.equal((await batches(sku, wh)).reduce((s, b) => s + Number(b[1]), 0), held + 3)
  // an item without batches counts as before, and refuses one
  assert.equal((await send('POST', '/api/stock-counts', { wh, counts: [{ sku: 'LED-12', qty: 100000, batch: { batchNo: 'X' } }] }, WH)).statusCode, 400)
})

test('Edit on a receipt of batch items without an order, or beside one, opens with each batch filled in (27 Dec)', async () => {
  const other = (await send('POST', '/api/items', { ...SEAL, name: 'Second sealant' }, OWN)).json().sku as string
  const lot = (batchNo: string, qty: number) => [{ batchNo, qty, mfgDate: day(-3), expiryDate: day(150) }]
  const formOf = async (id: string) => {
    const made = await send('POST', `/api/posted-amend/goods_receipt/${id}/form`, {}, OWN); assert.equal(made.statusCode, 200, made.body)
    return (await get(`/api/posting-drafts/${made.json().draftId}`, OWN)).json().form as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const alone = await send('POST', '/api/goods-receipts', { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku: other, qty: 6, unitCost: '9', batches: lot('E-1', 6) }] }, OWN)
  assert.equal(alone.statusCode, 200, alone.body)
  assert.deepEqual((await formOf(alone.json().id)).lines.map((l: Row) => [l.sku, l.lot]), [[other, { batch: 'E-1', mfg: day(-3), expiry: day(150) }]])
  const po = (await send('POST', '/api/purchase-orders', { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 5, unitPrice: '9' }] }, OWN)).json().id
  await send('POST', `/api/purchase-orders/${po}/confirm`, {}, OWN)
  const both = await send('POST', '/api/goods-receipts', { poId: po, lines: [{ lineNo: 1, qty: 5, batches: lot('E-2', 5) }, { sku: other, qty: 2, unitCost: '9', batches: lot('E-3', 2) }] }, OWN)
  assert.equal(both.statusCode, 200, both.body)
  const f = await formOf(both.json().id)
  assert.equal(f.lots[sku].batch, 'E-2'); assert.deepEqual(f.extra.map((l: Row) => [l.sku, (l.lot as unknown as Row).batch]), [[other, 'E-3']])
})

test('one line in several batches, each with its quantity and expiry: received, shown on the receipt, and edited (27 Dec)', async () => {
  const two = (await send('POST', '/api/items', { ...SEAL, name: 'Third sealant' }, OWN)).json().sku as string, wh = 'WH-DXB-MAIN'
  const lot = (batchNo: string, qty: number, d: number) => ({ batchNo, qty: String(qty), mfgDate: null, expiryDate: day(d) })
  const order = async (qty: number) => { const id = (await send('POST', '/api/purchase-orders', { supplierId: 's4', wh, lines: [{ sku: two, qty, unitPrice: '9' }] }, OWN)).json().id as string; await send('POST', `/api/purchase-orders/${id}/confirm`, {}, OWN); return id }
  const a = await order(500), b = await order(60)
  const three = [lot('T-1', 200, 100), lot('T-2', 100, 150), lot('T-3', 200, 200)]
  const refused = await send('POST', `/api/purchase-orders/${a}/receive`, { lines: [{ lineNo: 1, qty: '500', batches: three.slice(0, 2) }] }, WH)
  assert.equal(refused.statusCode, 404) // Sharjah's storekeeper does not see this branch's order
  assert.match((await send('POST', `/api/purchase-orders/${a}/receive`, { lines: [{ lineNo: 1, qty: '500', batches: three.slice(0, 2) }] }, OWN)).json().message, /add up to 300, but the line is 500/)
  // two orders of the item on one receipt, one line in three batches and the other in two
  const r = await send('POST', '/api/goods-receipts', { poIds: [a, b], lines: [{ poId: b, lineNo: 1, qty: '60', batches: [lot('T-1', 20, 100), lot('T-4', 40, 90)] }, { poId: a, lineNo: 1, qty: '500', batches: three }] }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  const g = r.json(), of = (x: Row, po: string) => (x.lines as unknown as Row[]).find(l => l.poId === po)!.batches as unknown as Row[]
  assert.deepEqual(of(g, a).map(x => [x.batchNo, Number(x.qty), x.expiryDate]), [['T-1', 200, day(100)], ['T-2', 100, day(150)], ['T-3', 200, day(200)]])
  assert.deepEqual(of(g, b).map(x => [x.batchNo, Number(x.qty)]), [['T-1', 20], ['T-4', 40]])
  assert.deepEqual(await batches(two, wh), [['T-4', 40], ['T-1', 220], ['T-2', 100], ['T-3', 200]])
  // Edit opens with every batch
  const made = await send('POST', `/api/posted-amend/goods_receipt/${g.id}/form`, {}, OWN); assert.equal(made.statusCode, 200, made.body)
  const f = (await get(`/api/posting-drafts/${made.json().draftId}`, OWN)).json().form
  assert.deepEqual(f.lots[`${a}:1`], { batch: 'T-1', expiry: day(100), qty: '200', more: [{ batch: 'T-2', expiry: day(150), qty: '100' }, { batch: 'T-3', expiry: day(200), qty: '200' }] })
  // the quantities, a batch number and an expiry are changed on it
  const amend = await send('POST', `/api/posted-amend/goods_receipt/${g.id}`, { docType: 'grn', path: '/goods-receipts', reason: 'Batches read wrong', form: f, summary: { party: 'x', text: 'x' },
    payload: { poIds: [a, b], lines: [{ poId: b, lineNo: 1, qty: '60', batches: [lot('T-1', 20, 100), lot('T-4', 40, 95)] }, { poId: a, lineNo: 1, qty: '500', batches: [lot('T-1', 150, 100), lot('T-2', 150, 150), lot('T-5', 200, 200)] }] } }, OWN)
  assert.equal(amend.statusCode, 200, amend.body)
  assert.deepEqual(await batches(two, wh), [['T-4', 40], ['T-1', 170], ['T-2', 150], ['T-5', 200]])
  const now = ((await get(`/api/goods-receipts`, OWN)).json() as Row[]).find(x => x.docNo === g.docNo)!
  assert.deepEqual(of(now, b).map(x => [x.batchNo, x.expiryDate]), [['T-1', day(100)], ['T-4', day(95)]])
  // a batch another receipt also brought in keeps its date
  const more = await send('POST', '/api/goods-receipts', { supplierId: 's4', wh, lines: [{ sku: two, qty: 5, unitCost: '9', batches: [lot('T-2', 5, 150)] }] }, OWN); assert.equal(more.statusCode, 200, more.body)
  const wrong = await send('POST', '/api/goods-receipts', { supplierId: 's4', wh, lines: [{ sku: two, qty: 5, unitCost: '9', batches: [lot('T-2', 5, 151)] }] }, OWN)
  assert.equal(wrong.statusCode, 400); assert.match(wrong.json().message, /batch T-2 is already recorded with expiry/)
})

test('a stock count takes the extra goods in several batches (27 Dec)', async () => {
  const wh = 'WH-SHJ', held = (await batches(sku, wh)).reduce((s, b) => s + Number(b[1]), 0)
  const lots = [{ batchNo: 'm-1', qty: '3', expiryDate: day(80) }, { batchNo: 'm-2', qty: '2', expiryDate: day(85) }]
  assert.match((await send('POST', '/api/stock-counts', { wh, counts: [{ sku, qty: held + 6, batches: lots }] }, WH)).json().message, /add up to 5, but the line is 6/)
  const r = await send('POST', '/api/stock-counts', { wh, counts: [{ sku, qty: held + 5, batches: lots }] }, WH); assert.equal(r.statusCode, 200, r.body)
  assert.deepEqual((await batches(sku, wh)).filter(b => String(b[0]).startsWith('M-')), [['M-1', 3], ['M-2', 2]])
})

test('the company switch cannot be turned off while items are tracked by batch', async () => {
  const r = await send('PUT', '/api/settings/batches', { batchTracking: false }, OWN)
  assert.equal(r.statusCode, 409)
  const tb = (await get('/api/trial-balance', FIN)).json().rows as Row[]
  assert.equal(Math.round(tb.reduce((s, x) => s + Number(x.debit), 0) * 100), Math.round(tb.reduce((s, x) => s + Number(x.credit), 0) * 100))
})
