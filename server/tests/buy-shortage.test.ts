import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Buying what a sales order is short of (26 Dec): one save makes the order and its purchase orders, or one step buys the
   shortage of a saved order; the documents stay linked both ways; the same shortage is never bought twice. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie } })
const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload: object, cookie: string) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof get>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as any } // eslint-disable-line @typescript-eslint/no-explicit-any
const n = (v: unknown) => Number(v ?? 0)
const buying = (id: string, c = OWN) => ok(get(`/back-orders/order/${id}`, c))
const count = async (t: string) => n((await owner.query(`SELECT count(*) AS n FROM ${t} WHERE company_id='marwa'`)).rows[0].n)
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)

let A: { id: string; docNo: string; version: number }, poA = '', poA2 = ''

test('one save: the order as a draft and one draft purchase order for each supplier, for the short quantity only', async () => {
  await ok(send('POST', '/items', { brand: 'Generic', sku: 'SVC-FIT', name: 'Fitting', uom: 'PCS', kind: 'service', salePrice: '50' }, OWN))
  await ok(send('POST', '/items', { brand: 'Generic', sku: 'NEW-1', name: 'New item', uom: 'MTR', salePrice: '40' }, OWN))
  await ok(send('POST', '/items', { brand: 'Generic', sku: 'NEW-2', name: 'Other new item', uom: 'PCS', salePrice: '40' }, OWN))
  // Sharjah holds 6 LED-12
  const r = await ok(send('POST', '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', draft: true, lines: [{ sku: 'LED-12', qty: 10 }, { sku: 'NEW-1', qty: 2.5 }, { sku: 'NEW-2', qty: 3 }, { sku: 'SVC-FIT', qty: 1 }],
    buyShort: { expectedDate: day(5), lines: [{ sku: 'LED-12', supplierId: 's1', qty: 4, unitPrice: 20 }, { sku: 'NEW-1', supplierId: 's2', qty: 2.5, unitPrice: 11.25 }, { sku: 'NEW-2', supplierId: 's1', qty: 5, unitPrice: 9 }] } }, OWN))
  A = r
  assert.equal(r.status, 'draft'); assert.equal(r.bought.length, 2)
  assert.deepEqual(r.bought.map((x: { supplierId: string; items: number }) => [x.supplierId, x.items]), [['s1', 2], ['s2', 1]])
  poA = r.bought[0].id; poA2 = r.bought[1].id
  const po = await ok(get(`/purchase-orders/${poA}`, OWN))
  assert.equal(po.status, 'draft'); assert.equal(po.wh, 'WH-SHJ'); assert.equal(String(po.expectedDate).slice(0, 10), day(5)); assert.match(po.notes, new RegExp(r.docNo))
  assert.deepEqual(po.lines.map((l: { sku: string; qty: string; unitPrice: string }) => [l.sku, n(l.qty), n(l.unitPrice)]), [['LED-12', 4, 20], ['NEW-2', 5, 9]])
  const b = await buying(A.id)
  assert.deepEqual(b.lines.map((l: { sku: string; short: string; toBuy: string }) => [l.sku, n(l.short), n(l.toBuy)]), [['LED-12', 4, 0], ['NEW-1', 2.5, 0], ['NEW-2', 3, 0]]) // the service is never short
  assert.deepEqual(b.actions, [])
  assert.deepEqual(b.sources.map((s: { docNo: string; open: boolean }) => [s.docNo, s.open]), r.bought.map((x: { docNo: string }) => [x.docNo, true]))
})

test('nothing is saved when any part is refused, and a role that does not buy cannot buy with an order', async () => {
  const was = [await count('sales_order'), await count('purchase_order')]
  const body = (over: object, sku = 'LED-12') => ({ customerId: 'c4', wh: 'WH-SHJ', draft: true, lines: [{ sku: 'LED-12', qty: 10 }, { sku: 'NEW-1', qty: 1 }], buyShort: { lines: [{ sku, supplierId: 's1', qty: 4, unitPrice: 20, ...over }] } })
  assert.equal((await send('POST', '/sales-orders', body({ supplierId: 'nobody' }), OWN)).statusCode >= 400, true)
  assert.equal((await send('POST', '/sales-orders', body({ qty: 0 }), OWN)).statusCode, 400)
  assert.equal((await send('POST', '/sales-orders', body({}, 'SVC-FIT'), OWN)).statusCode, 409)
  const dup = body({}); dup.buyShort.lines.push(dup.buyShort.lines[0]!)
  assert.equal((await send('POST', '/sales-orders', dup, OWN)).statusCode, 400)
  // Sales sells from Dubai but does not buy
  const s = await send('POST', '/sales-orders', { ...body({}), customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 500 }] }, SAL)
  assert.equal(s.statusCode, 403)
  assert.deepEqual([await count('sales_order'), await count('purchase_order')], was)
})

test('linked both ways: the order names its purchase orders and each purchase order its sales order', async () => {
  const rel = (await ok(get(`/related/so/${A.id}`, OWN))).rows as { type: string; id: string; open: boolean }[]
  assert.deepEqual(rel.filter(r => r.type === 'po').map(r => r.id).sort(), [poA, poA2].sort())
  assert.ok(((await ok(get(`/related/po/${poA}`, OWN))).rows as { type: string; id: string }[]).some(r => r.type === 'so' && r.id === A.id))
  const f = await ok(get(`/back-orders/for/po/${poA}`, OWN))
  assert.deepEqual(f.orders.map((o: { docNo: string; open: boolean }) => [o.docNo, o.open]), [[A.docNo, true]])
  // the storekeeper of Sharjah reads purchase orders but not sales orders' customers unless the role sells
  assert.equal((await get(`/back-orders/for/po/${poA}`, WH)).statusCode, 200)
  assert.equal((await get(`/back-orders/order/${A.id}`, HR)).statusCode, 403)
  assert.equal((await get(`/back-orders/order/${A.id}`, SAL)).statusCode, 404) // Dubai and Abu Dhabi only
  assert.equal((await get(`/back-orders/for/po/${poA}`, SAL)).statusCode, 403)
})

test('changing the draft keeps what is being bought; more asked for is short again, and only that is bought', async () => {
  const cur = await ok(get(`/sales-orders/${A.id}`, OWN))
  const p = await ok(send('PUT', `/sales-orders/${A.id}`, { customerId: 'c4', wh: 'WH-SHJ', version: cur.version, lines: [{ sku: 'LED-12', qty: 13 }, { sku: 'NEW-1', qty: 2.5 }, { sku: 'NEW-2', qty: 3 }, { sku: 'SVC-FIT', qty: 1 }] }, OWN))
  assert.equal(p.lines[0].boSourceId, poA)
  const b = await buying(A.id, FIN)
  assert.deepEqual(b.lines.map((l: { sku: string; toBuy: string }) => [l.sku, n(l.toBuy)]), [['LED-12', 3], ['NEW-1', 0], ['NEW-2', 0]])
  assert.deepEqual(b.actions, ['buy'])
  assert.deepEqual((await buying(A.id, WH)).actions, []) // the storekeeper does not buy
  assert.equal((await send('POST', '/back-orders/buy', { soId: A.id, lines: [{ sku: 'LED-12', supplierId: 's1', qty: 3, unitPrice: 20 }] }, WH)).statusCode, 403)
  assert.equal((await send('POST', '/back-orders/buy', { soId: A.id, lines: [{ sku: 'NEW-1', supplierId: 's1', qty: 3, unitPrice: 20 }] }, FIN)).statusCode, 409)
  assert.equal((await send('POST', '/back-orders/buy', { soId: A.id, expectedDate: '2020-01-01', lines: [{ sku: 'LED-12', supplierId: 's1', qty: 3, unitPrice: 20 }] }, FIN)).statusCode, 400)
  // two people press it together: one buys, the other is told
  const both = await Promise.all([FIN, OWN].map(c => send('POST', '/back-orders/buy', { soId: A.id, lines: [{ sku: 'LED-12', supplierId: 's3', qty: 3, unitPrice: 19 }] }, c)))
  assert.deepEqual(both.map(r => r.statusCode).sort(), [200, 409])
  assert.deepEqual((await buying(A.id)).actions, [])
  assert.equal((await buying(A.id)).sources.length, 3)
})

test('submitting keeps the link on what waits, the goods go to the order first, and the link stays after they arrive', async () => {
  const c = await ok(send('POST', `/sales-orders/${A.id}/confirm`, {}, OWN))
  const led = c.lines.find((l: { sku: string }) => l.sku === 'LED-12')
  assert.equal(n(led.backOrdered), 7); assert.equal(led.boSourceId, poA)
  // a later order waits too
  const later = await ok(send('POST', '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 2 }] }, OWN)); await ok(send('POST', `/sales-orders/${later.id}/confirm`, {}, OWN))
  for (const s of (await buying(A.id)).sources as { id: string }[]) { await ok(send('POST', `/purchase-orders/${s.id}/confirm`, {}, OWN)); await ok(send('POST', `/purchase-orders/${s.id}/receive`, {}, OWN)) }
  const after = await ok(get(`/sales-orders/${A.id}`, OWN))
  assert.deepEqual(after.lines.map((l: { backOrdered: string }) => n(l.backOrdered)), [0, 0, 0, 0])
  const b = await buying(A.id)
  assert.equal(b.lines.length, 0); assert.deepEqual(b.sources.map((s: { status: string }) => s.status), ['received', 'received', 'received'])
  assert.ok(((await ok(get(`/related/so/${A.id}`, OWN))).rows as { type: string }[]).filter(r => r.type === 'grn').length === 3)
  const L = await buying(later.id)
  assert.equal(n(L.lines[0].toBuy), 2); assert.equal(L.sources.length, 0)
})

test('changing a confirmed order keeps the link; a cancelled purchase order lets the shortage be bought again', async () => {
  const s = await ok(send('POST', '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'NEW-1', qty: 10 }] }, OWN)); const c = await ok(send('POST', `/sales-orders/${s.id}/confirm`, {}, OWN))
  const [po] = (await ok(send('POST', '/back-orders/buy', { soId: s.id, lines: [{ sku: 'NEW-1', supplierId: 's2', qty: 10, unitPrice: 11 }] }, FIN))).pos
  const am = await ok(send('POST', `/sales-orders/${s.id}/amend`, { version: c.version, lines: [{ sku: 'NEW-1', qty: 12 }] }, OWN))
  assert.equal(am.lines[0].boSourceId, po.id); assert.equal(n((await buying(s.id)).lines[0].toBuy), 2)
  await ok(send('POST', `/purchase-orders/${po.id}/cancel`, {}, FIN))
  const b = await buying(s.id)
  assert.equal(n(b.lines[0].toBuy), 12); assert.deepEqual(b.actions, ['buy']); assert.equal(b.sources[0].status, 'cancelled')
  // the draft purchase order, deleted, leaves no link; and neither does a deleted order
  const [p2] = (await ok(send('POST', '/back-orders/buy', { soId: s.id, lines: [{ sku: 'NEW-1', supplierId: 's2', qty: 12, unitPrice: 11 }] }, FIN))).pos
  const del = await send('DELETE', `/records/purchase_order/${p2.id}`, {}, OWN)
  assert.equal(del.statusCode, 200, del.body)
  assert.equal((await buying(s.id)).sources.length, 1); assert.equal(n((await buying(s.id)).lines[0].toBuy), 12)
  await ok(send('POST', `/sales-orders/${s.id}/cancel`, {}, OWN))
  assert.equal((await send('POST', '/back-orders/buy', { soId: s.id, lines: [{ sku: 'NEW-1', supplierId: 's2', qty: 1, unitPrice: 11 }] }, FIN)).statusCode, 409)
})

test('quotes asked for the order: nothing is bought beside them, and the awarded purchase order is linked', async () => {
  const s = await ok(send('POST', '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'NEW-2', qty: 30 }] }, OWN)); await ok(send('POST', `/sales-orders/${s.id}/confirm`, {}, OWN))
  const short = n((await buying(s.id)).lines[0].toBuy)
  const q = await ok(send('POST', '/rfqs', { wh: 'WH-SHJ', dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'NEW-2', qty: short }], soId: s.id }, FIN))
  const b = await buying(s.id, FIN)
  assert.equal(b.lines[0].asked, q.docNo); assert.deepEqual(b.actions, [])
  assert.equal((await send('POST', '/back-orders/buy', { soId: s.id, lines: [{ sku: 'NEW-2', supplierId: 's2', qty: 1, unitPrice: 11 }] }, FIN)).statusCode, 409)
  for (const x of ['s2', 's3']) await ok(send('POST', `/rfqs/${q.id}/offers`, { supplierId: x, sku: 'NEW-2', price: x === 's2' ? '8' : '9', leadDays: 4 }, FIN))
  const aw = await ok(send('POST', `/rfqs/${q.id}/award`, { supplierId: 's2', reason: '' }, FIN))
  const l = (await ok(get(`/sales-orders/${s.id}`, OWN))).lines[0]
  assert.equal(l.boSourceId, aw.po.id); assert.equal((await buying(s.id)).sources[0].docNo, aw.po.docNo); assert.deepEqual((await buying(s.id, FIN)).actions, [])
})

test('from a quotation, with a line declined: the order of the rest and its purchase order in one save', async () => {
  const q = await ok(send('POST', '/quotations', { customerId: 'c4', branchId: 'BR-SHJ', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 40 }, { sku: 'NEW-1', qty: 4 }] }, OWN))
  if (q.status === 'draft') await ok(send('POST', `/quotations/${q.id}/submit`, {}, OWN))
  const r = await ok(send('POST', `/quotations/${q.id}/convert`, { draft: true, declines: [{ lineNo: 2, qty: 4, reason: 'too dear' }], buyShort: { lines: [{ sku: 'LED-12', supplierId: 's1', qty: 40, unitPrice: 20 }] } }, OWN))
  assert.equal(r.lines.length, 1); assert.equal(r.bought.length, 1)
  assert.ok(((await ok(get(`/related/quote/${q.id}`, OWN))).rows as { type: string }[]).some(x => x.type === 'po'))
})

test('a transfer asked from Back Orders is linked too, and one waiting for approval still counts', async () => {
  const s = await ok(send('POST', '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 9 }] }, OWN)); await ok(send('POST', `/sales-orders/${s.id}/confirm`, {}, OWN))
  const t = await ok(send('POST', '/back-orders/transfer', { soId: s.id, lineNo: 1, fromWh: 'WH-DXB-MAIN' }, WH))
  assert.deepEqual((await buying(s.id)).sources.map((x: { type: string; docNo: string }) => [x.type, x.docNo]), [['transfer', t.transfer.docNo]])
  assert.deepEqual((await ok(get(`/back-orders/for/transfer/${t.transfer.id}`, WH))).orders.map((o: { id: string }) => o.id), [s.id])
  assert.deepEqual((await buying(s.id)).actions, [])
  await owner.query(`UPDATE transfer SET status='requested' WHERE company_id='marwa' AND id=$1`, [t.transfer.id])
  assert.deepEqual((await buying(s.id)).actions, [])
  assert.equal((await send('POST', '/back-orders/po', { soId: s.id, lineNo: 1, supplierId: 's1' }, OWN)).statusCode, 409)
})

test('the links are the company\'s own; where quotes come first, or a field is asked for, the whole save is held back with the reason', async () => {
  assert.equal((await owner.query(`SELECT relrowsecurity AS r FROM pg_class WHERE relname='sales_order_source'`)).rows[0].r, true)
  await ok(get('/process/setup', OWN))
  const publish = async (definition: object) => { await ok(send('PUT', '/process/templates/pt-purchase/draft', { definition }, OWN)); await ok(send('POST', '/process/templates/pt-purchase/publish', { note: 'test' }, OWN)) }
  const body = { customerId: 'c4', wh: 'WH-SHJ', draft: true, lines: [{ sku: 'LED-12', qty: 90 }], buyShort: { lines: [{ sku: 'LED-12', supplierId: 's1', qty: 90, unitPrice: 20 }] } }
  await publish({ rules: { mandatoryFields: { purchase_order: ['expectedDate', 'supplierRef'] } } })
  const was = await count('sales_order')
  const r = await send('POST', '/sales-orders', body, OWN)
  assert.equal(r.statusCode, 400); assert.match(r.body, /fields_required:/); assert.equal(await count('sales_order'), was)
  const done = await ok(send('POST', '/sales-orders', { ...body, expectedDate: day(4), supplierRef: 'SQ-9' }, OWN))
  const po = await ok(get(`/purchase-orders/${done.bought[0].id}`, OWN))
  assert.equal(po.supplierRef, 'SQ-9'); assert.equal(String(po.expectedDate).slice(0, 10), day(4))
  await publish({ steps: { rfq: 'mandatory' } })
  const m = await send('POST', '/sales-orders', body, OWN)
  assert.equal(m.statusCode, 409); assert.match(m.json().message, /mandatory/); assert.equal(await count('sales_order'), was + 1)
  assert.equal((await send('POST', '/sales-orders', { ...body, buyShort: undefined }, OWN)).statusCode, 200) // the order alone still saves
})
