import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 27 Dec (client): the seller chooses the batch a line is sold from, and exactly that batch goes out, on every way of selling. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', sku = '', plain = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
  await ok(send('PUT', '/api/settings/batches', { batchTracking: true, expiryAlertDays: 30 }, OWN))
  sku = (await ok(send('POST', '/api/items', { brand: 'Generic', name: 'Contact glue 1L', uom: 'PCS', category: 'Accessories', salePrice: '20', batchTracked: true, hasExpiry: true }, OWN))).sku
  plain = 'LED-12'
  for (const wh of [DXB, SHJ]) await ok(send('POST', '/api/adjustments', { wh, reason: 'found', lines: [{ sku, qty: 160, unitCost: '9', batches: [
    { batchNo: 'LATE', qty: 60, expiryDate: day(300) }, { batchNo: 'SOON', qty: 40, expiryDate: day(20) }, { batchNo: 'MID', qty: 50, expiryDate: day(120) }, { batchNo: 'GONE', qty: 10, expiryDate: day(-3) }] }] }, OWN))
})
after(async () => teardown?.())

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>): Promise<Any> => { const x = await r; assert.ok(x.statusCode < 300, `${x.statusCode} ${x.body}`); return x.json() }
const no = async (r: ReturnType<typeof send>, why: RegExp) => { const x = await r; assert.ok(x.statusCode >= 400, x.body); assert.match(x.json().message, why) }
const ledger = async (wh = DXB, as = OWN, all = '') => Object.fromEntries((await ok(get(`/api/stock/batches?sku=${sku}&wh=${wh}${all}`, as))).map((b: Any) => [b.batchNo, b]))
const left = async (wh = DXB) => Object.fromEntries(Object.entries(await ledger(wh, OWN, '&all=1')).map(([k, b]: Any) => [k, Number(b.onHand)]))
/** What each batch lost while `f` ran. */
const taken = async (f: () => Promise<unknown>, wh = DXB) => {
  const was = await left(wh); await f(); const now = await left(wh)
  return Object.fromEntries(Object.keys(was).map(k => [k, was[k]! - now[k]!]).filter(x => x[1]))
}
const pick = (...b: [string, number][]) => b.map(([batchNo, qty]) => ({ batchNo, qty }))
const order = async (lines: object[], wh = DXB) => { const o = await ok(send('POST', '/api/sales-orders', { customerId: 'c1', wh, lines }, OWN)); return ok(send('POST', `/api/sales-orders/${o.id}/confirm`, {}, OWN)) }

test('the batch chosen on an order is kept and goes out with it, also in parts; without a choice the nearest expiry goes first', async () => {
  const o = await order([{ sku, qty: 12, batches: pick(['LATE', 8], ['MID', 4]) }, { sku: plain, qty: 2 }])
  assert.deepEqual(o.lines[0].batchChoice.map((b: Any) => [b.batchNo, Number(b.qty), b.expiryDate]), [['LATE', 8, day(300)], ['MID', 4, day(120)]])
  assert.equal(o.lines[1].batchChoice, null)
  // the order list the screens read gives the same
  assert.deepEqual((await ok(get('/api/sales-orders?full=1', SAL))).find((x: Any) => x.id === o.id).lines[0].batchChoice, o.lines[0].batchChoice)
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 5 }] }, OWN))), { LATE: 5 })
  assert.deepEqual((await ok(get(`/api/sales-orders/${o.id}`, SAL))).lines[0].batchLeft.map((b: Any) => [b.batchNo, Number(b.qty)]), [['LATE', 3], ['MID', 4]])
  let note: Any
  assert.deepEqual(await taken(async () => { note = await ok(send('POST', `/api/sales-orders/${o.id}/deliver`, {}, OWN)) }), { LATE: 3, MID: 4 })
  const dn = await ok(get(`/api/delivery-notes/${note.delivery.id}`, OWN))
  assert.deepEqual(dn.lines.find((l: Any) => l.sku === sku).batches.map((b: Any) => [b.batchNo, Number(b.qty)]), [['LATE', 3], ['MID', 4]])
  assert.equal(dn.lines.find((l: Any) => l.sku === plain).batches, null)
  const p = await order([{ sku, qty: 3 }])
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${p.id}/deliver`, {}, OWN))), { SOON: 3 })
  // a choice for part of the line: the rest is the nearest expiry; and the store may still name another batch on the note
  const q = await order([{ sku, qty: 6, batches: pick(['LATE', 2]) }])
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${q.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN))), { LATE: 2, SOON: 2 })
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${q.id}/deliver`, { lines: [{ lineNo: 1, qty: 2, batches: pick(['MID', 1]), restNearest: true }] }, OWN))), { MID: 1, SOON: 1 })
})

test('a batch that cannot be sold is refused in words', async () => {
  const line = (batches: object, qty = 5, s = sku) => send('POST', '/api/sales-orders', { customerId: 'c1', wh: DXB, lines: [{ sku: s, qty, batches }] }, SAL)
  await no(line(pick(['GONE', 5])), /batch GONE expired on .* cannot be sold/)
  await no(line(pick(['NOPE', 5])), /has no batch NOPE/)
  await no(line(pick(['SOON', 6])), /add up to 6, but the line is 5/)
  await no(line(pick(['SOON', 2], ['SOON', 2])), /listed twice/)
  await no(line(pick(['SOON', 5]), 5, plain), /not tracked by batch/)
  // chosen, and sold to someone else before it went out: said by name, never replaced quietly
  const o = await order([{ sku, qty: 50, batches: pick(['LATE', 50]) }])
  const b = (await left()).LATE!
  const p = await order([{ sku, qty: b - 10, batches: pick(['LATE', b - 10]) }])
  await ok(send('POST', `/api/sales-orders/${p.id}/deliver`, {}, OWN))
  await no(send('POST', `/api/sales-orders/${o.id}/deliver`, {}, OWN), /batch LATE was chosen for this sale and has only 10 left in .*; 50 needed\. Choose another batch/)
  await ok(send('POST', `/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 10, batches: pick(['LATE', 10]) }] }, OWN))
  assert.equal((await ledger()).LATE, undefined)
  const all = await ledger(DXB, OWN, '&all=1')
  assert.equal(Number(all.LATE.onHand), 0); assert.equal(Number(all.LATE.sold), 60); assert.equal(Number(all.LATE.cameIn), 60)
  await ok(send('POST', `/api/sales-orders/${o.id}/cancel`, {}, OWN)).catch(() => undefined)
})

test('the other branch, its storekeeper and its own batches', async () => {
  const o = await order([{ sku, qty: 7, batches: pick(['MID', 7]) }], SHJ)
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${o.id}/deliver`, {}, WH)), SHJ), { MID: 7 })
  const b = (await ledger(SHJ, WH)).MID
  assert.deepEqual([b.cameIn, b.sold, b.otherOut, b.onHand].map(Number), [50, 7, 0, 43]); assert.equal(b.expiryDate, day(120))
  assert.deepEqual(await ledger(DXB, WH), {})   // not their branch
})

test('invoices: sent with the invoice, sent later from it, and with an order', async () => {
  let v: Any
  assert.deepEqual(await taken(async () => { v = await ok(send('POST', '/api/sales-invoices', { customerId: 'c1', wh: SHJ, deliver: true, lines: [{ sku, qty: 3, batches: pick(['LATE', 3]) }] }, OWN)) }, SHJ), { LATE: 3 })
  v = await ok(send('POST', '/api/sales-invoices', { customerId: 'c1', wh: SHJ, lines: [{ sku, qty: 5, batches: pick(['LATE', 5]) }] }, OWN))
  assert.equal(v.lines[0].batchChoice[0].batchNo, 'LATE')
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-invoices/${v.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] }, WH)), SHJ), { LATE: 2 })
  assert.equal(Number((await ok(get(`/api/sales-invoices/${v.id}`, OWN))).lines[0].batchLeft[0].qty), 3)
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-invoices/${v.id}/deliver`, {}, WH)), SHJ), { LATE: 3 })
  // deliver and invoice together from the order: the order's batch, or the one named now; an added item keeps its own
  let o = await order([{ sku, qty: 4, batches: pick(['LATE', 4]) }], SHJ)
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${o.id}/invoice`, { deliver: true, lines: [{ lineNo: 1, qty: 1 }] }, OWN)), SHJ), { LATE: 1 })
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${o.id}/invoice`, { deliver: true, sendRest: true, lines: [{ lineNo: 1, qty: 3, batches: pick(['SOON', 3]) }] }, OWN)), SHJ), { SOON: 3 })
  o = await order([{ sku: plain, qty: 1 }], SHJ)
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${o.id}/invoice`, { deliver: true, extra: [{ sku, qty: 2, batches: pick(['LATE', 2]) }] }, OWN)), SHJ), { LATE: 2 })
})

test('a delivery note without an order, several orders together, a pick list and the till', async () => {
  assert.deepEqual(await taken(() => ok(send('POST', '/api/delivery-notes', { customerId: 'c1', wh: SHJ, lines: [{ sku, qty: 4, batches: pick(['LATE', 4]) }] }, OWN)), SHJ), { LATE: 4 })
  let a = await order([{ sku, qty: 2, batches: pick(['LATE', 2]) }], SHJ), b = await order([{ sku, qty: 3 }], SHJ)
  assert.deepEqual((await ok(get('/api/sales-orders/open-lines?customerId=c1&for=deliver', OWN))).find((l: Any) => l.soId === a.id).batchLeft[0].batchNo, 'LATE')
  assert.deepEqual(await taken(() => ok(send('POST', '/api/sales-orders/deliver-many', { orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: 2 }] }, { soId: b.id, lines: [{ lineNo: 1, qty: 3, batches: pick(['MID', 3]) }] }] }, OWN)), SHJ), { LATE: 2, MID: 3 })
  a = await order([{ sku, qty: 2, batches: pick(['LATE', 2]) }], SHJ); b = await order([{ sku, qty: 3 }], SHJ)
  assert.deepEqual(await taken(() => ok(send('POST', '/api/sales-orders/invoice-many', { deliver: true, orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: 2 }] }, { soId: b.id, lines: [{ lineNo: 1, qty: 3, batches: pick(['MID', 3]) }] }] }, OWN)), SHJ), { LATE: 2, MID: 3 })
  a = await order([{ sku, qty: 5, batches: pick(['LATE', 2], ['MID', 3]) }], SHJ)
  const pl = await ok(send('POST', '/api/pick-lists', { wh: SHJ, soIds: [a.id] }, WH))
  assert.equal(pl.lines[0].batchNo, 'LATE × 2, MID × 3')
  await ok(send('POST', `/api/pick-lists/${pl.id}/picked`, {}, WH))
  assert.deepEqual(await taken(() => ok(send('POST', `/api/pick-lists/${pl.id}/deliver`, {}, WH)), SHJ), { LATE: 2, MID: 3 })
  const till = await ok(send('POST', '/api/pos/terminals', { name: 'Till 9', wh: SHJ }, OWN))
  const sh = await ok(send('POST', '/api/pos/shifts', { terminalId: till.id, float: 0 }, OWN))
  assert.deepEqual(await taken(() => ok(send('POST', '/api/pos/sales', { shiftId: sh.id, lines: [{ sku, qty: 1, price: 20, batches: pick(['LATE', 1]) }], cash: 50 }, OWN)), SHJ), { LATE: 1 })
})

test('a deleted delivery note gives the batch back and the order still sends the one chosen; an edited order takes a new choice', async () => {
  const o = await order([{ sku, qty: 6, batches: pick(['LATE', 6]) }], SHJ)
  const dn = (await ok(send('POST', `/api/sales-orders/${o.id}/deliver`, {}, OWN))).delivery.id
  // Edit on the note opens its form with the batches it sent
  const f = await ok(send('POST', `/api/posted-amend/delivery_note/${dn}/form`, {}, OWN))
  const d = await ok(get(`/api/posting-drafts/${f.draftId}`, OWN))
  assert.deepEqual(d.form.review.batches['1'].map((b: Any) => [b.batchNo, b.qty]), [['LATE', 6]])
  assert.deepEqual(d.payload.lines[0].batches[0].batchNo, 'LATE')
  await ok(send('POST', `/api/posted-delete/delivery_note/${dn}`, { reason: 'Entered twice' }, OWN))
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${o.id}/deliver`, {}, OWN)), SHJ), { LATE: 6 })
  let p = await order([{ sku, qty: 3, batches: pick(['LATE', 3]) }], SHJ)
  p = await ok(send('POST', `/api/sales-orders/${p.id}/amend`, { version: p.version, lines: [{ sku, qty: 4, batches: pick(['MID', 4]) }] }, OWN))
  assert.deepEqual(await taken(() => ok(send('POST', `/api/sales-orders/${p.id}/deliver`, {}, OWN)), SHJ), { MID: 4 })
})

test('every batch adds up: came in, sold, went out another way, left', async () => {
  await ok(send('POST', '/api/adjustments', { wh: SHJ, reason: 'damage', lines: [{ sku, qty: -2, batches: pick(['MID', 2]) }] }, OWN))
  const all = Object.values(await ledger(SHJ, OWN, '&all=1')) as Any[]
  assert.equal(all.length, 4)
  for (const b of all) assert.equal(Number(b.cameIn) - Number(b.sold) - Number(b.otherOut), Number(b.onHand), b.batchNo)
  assert.equal(Number(all.find(b => b.batchNo === 'MID').otherOut), 2)
  void FIN
})

test('goods a customer brings back in a batch the store never sold: they came in, the sold figure is never below zero', async () => {
  await ok(send('POST', '/api/credit-notes', { customerId: 'c1', wh: SHJ, reason: 'Goods from before the system', lines: [{ sku, qty: 5, unitPrice: 20, returnBatches: [{ batchNo: 'BACK', qty: 5, expiryDate: day(60) }] }] }, FIN))
  const b = (await ledger(SHJ, OWN, '&all=1')).BACK
  assert.deepEqual([b.cameIn, b.sold, b.otherOut, b.onHand].map(Number), [5, 0, 0, 5])
})
