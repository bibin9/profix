import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Back orders (the Superfix logic on sales orders): confirm holds what is free and back-orders the rest; incoming stock
   fills the line it was raised for first, then the oldest order; a line is sourced once; cancelling passes stock on. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, unknown> & { soId: string; soNo: string; lineNo: number; sku: string; backOrdered: string; reserved: string; actions: string[]; sourceNo: string | null; expected: string | null; elsewhere: { wh: string; free: string }[] }
const n = (v: unknown) => Number(v ?? 0)
const stock = async (sku: string, wh: string) => ((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Record<string, string>[])[0] ?? { onHand: '0', reserved: '0' }
const order = async (cookie: string, customerId: string, wh: string, lines: { sku: string; qty: number }[]) => {
  const r = await send('POST', '/api/sales-orders', { customerId, wh, lines }, cookie)
  assert.equal(r.statusCode, 200, r.body)
  const c = await send('POST', `/api/sales-orders/${r.json().id}/confirm`, {}, cookie)
  assert.equal(c.statusCode, 200, c.body)
  return c.json() as { id: string; docNo: string; lines: { lineNo: number; sku: string; reserved: string; backOrdered: string; boSourceNo: string | null }[]; shortages: string[] }
}
const rows = async (cookie: string, wh?: string) => {
  const r = await get(`/api/back-orders${wh ? `?wh=${wh}` : ''}`, cookie)
  assert.equal(r.statusCode, 200, r.body)
  return r.json() as Row[]
}
const lineOf = async (soId: string, sku: string) => ((await get(`/api/sales-orders/${soId}`, OWN)).json().lines as { sku: string; reserved: string; backOrdered: string; boSourceNo: string | null; boExpected: string | null }[]).find(l => l.sku === sku)!

let A: Awaited<ReturnType<typeof order>>, B: Awaited<ReturnType<typeof order>>
let poId = '', trId = ''

test('confirming holds what Sharjah has free and back-orders the rest; a later order waits behind it', async () => {
  // Sharjah holds 6 LED-12
  A = await order(OWN, 'c4', 'WH-SHJ', [{ sku: 'LED-12', qty: 10 }])
  assert.equal(n(A.lines[0]!.reserved), 6); assert.equal(n(A.lines[0]!.backOrdered), 4)
  assert.deepEqual(A.shortages, ['LED-12 (4 short)'])
  B = await order(OWN, 'c4', 'WH-SHJ', [{ sku: 'LED-12', qty: 5 }])
  assert.equal(n(B.lines[0]!.reserved), 0); assert.equal(n(B.lines[0]!.backOrdered), 5)
  const s = await stock('LED-12', 'WH-SHJ')
  assert.equal(n(s.onHand), 6); assert.equal(n(s.reserved), 6) // reserved never goes above what is on hand
})

test('Back Orders lists the lines oldest first with free stock elsewhere; each role is offered only its own steps', async () => {
  const w = await rows(WH, 'WH-SHJ')
  assert.deepEqual(w.map(r => [r.soNo, n(r.backOrdered)]), [[A.docNo, 4], [B.docNo, 5]])
  assert.ok(w[0]!.elsewhere.some(e => e.wh === 'WH-DXB-MAIN' && n(e.free) === 84), JSON.stringify(w[0]!.elsewhere))
  assert.ok(!w[0]!.elsewhere.some(e => e.wh === 'WH-SHJ'))
  assert.deepEqual(w[0]!.actions, ['transfer', 'expected'])          // warehouse moves stock, does not buy
  assert.deepEqual((await rows(FIN, 'WH-SHJ'))[0]!.actions, ['po', 'expected']) // finance buys, does not move stock
  assert.deepEqual((await rows(OWN, 'WH-SHJ'))[0]!.actions, ['po', 'transfer', 'expected'])
  assert.equal((await rows(SAL, 'WH-SHJ')).length, 0)                 // the Dubai and Abu Dhabi salesperson does not see Sharjah
  assert.equal((await get('/api/back-orders', HR)).statusCode, 403)
  assert.deepEqual((await get('/api/back-orders/count', WH)).json(), { lines: 2, orders: 2 })
})

test('a purchase order raised for the later order is linked once; the warehouse cannot buy and finance cannot move stock', async () => {
  assert.equal((await send('POST', '/api/back-orders/po', { soId: B.id, lineNo: 1, supplierId: 's1' }, WH)).statusCode, 403)
  assert.equal((await send('POST', '/api/back-orders/transfer', { soId: B.id, lineNo: 1, fromWh: 'WH-DXB-MAIN' }, FIN)).statusCode, 403)
  const r = await send('POST', '/api/back-orders/po', { soId: B.id, lineNo: 1, supplierId: 's1', expectedDate: '2099-01-15' }, FIN)
  assert.equal(r.statusCode, 200, r.body)
  poId = r.json().po.id
  assert.match(r.json().sourceNo, /^PO-/); assert.equal(r.json().expected, '2099-01-15'); assert.deepEqual(r.json().actions, ['expected'])
  const po = (await get(`/api/purchase-orders/${poId}`, FIN)).json()
  assert.equal(po.status, 'draft'); assert.equal(po.wh, 'WH-SHJ'); assert.equal(n(po.lines[0].qty), 5); assert.equal(po.lines[0].sku, 'LED-12')
  // sourced once: neither a second PO nor a transfer
  assert.equal((await send('POST', '/api/back-orders/po', { soId: B.id, lineNo: 1, supplierId: 's1' }, OWN)).statusCode, 409)
  assert.equal((await send('POST', '/api/back-orders/transfer', { soId: B.id, lineNo: 1, fromWh: 'WH-DXB-MAIN' }, OWN)).statusCode, 409)
  assert.equal((await lineOf(B.id, 'LED-12')).boSourceNo, r.json().sourceNo)
})

test('a transfer for the older order takes only what the other warehouse has free; a warehouse with none is refused', async () => {
  assert.equal((await send('POST', '/api/back-orders/transfer', { soId: A.id, lineNo: 1, fromWh: 'WH-SHJ' }, WH)).statusCode, 400)
  const r = await send('POST', '/api/back-orders/transfer', { soId: A.id, lineNo: 1, fromWh: 'WH-DXB-MAIN' }, WH)
  assert.equal(r.statusCode, 200, r.body)
  trId = r.json().transfer.id
  const t = (await get(`/api/transfers/${trId}`, WH)).json()
  assert.equal(t.status, 'draft'); assert.equal(t.fromWh, 'WH-DXB-MAIN'); assert.equal(t.toWh, 'WH-SHJ'); assert.equal(n(t.lines[0].qty), 4)
})

test('the expected date is kept and cannot be in the past; sales cannot set it', async () => {
  assert.equal((await send('POST', '/api/back-orders/expected', { soId: A.id, lineNo: 1, date: '2020-01-01' }, WH)).statusCode, 400)
  assert.equal((await send('POST', '/api/back-orders/expected', { soId: A.id, lineNo: 1, date: '2099-02-01' }, SAL)).statusCode, 403)
  const r = await send('POST', '/api/back-orders/expected', { soId: A.id, lineNo: 1, date: '2099-02-01' }, WH)
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().expected, '2099-02-01')
})

test('goods received on the PO go to the order it was raised for first, even though an older order waits', async () => {
  assert.equal((await send('POST', `/api/purchase-orders/${poId}/confirm`, {}, FIN)).statusCode, 200)
  const g = await send('POST', `/api/purchase-orders/${poId}/receive`, {}, OWN)
  assert.equal(g.statusCode, 200, g.body)
  const b = await lineOf(B.id, 'LED-12'), a = await lineOf(A.id, 'LED-12')
  assert.equal(n(b.reserved), 5); assert.equal(n(b.backOrdered), 0); assert.equal(b.boSourceNo, null); assert.equal(b.boExpected, null)
  assert.equal(n(a.reserved), 6); assert.equal(n(a.backOrdered), 4)
  const s = await stock('LED-12', 'WH-SHJ')
  assert.equal(n(s.onHand), 11); assert.equal(n(s.reserved), 11)
  assert.deepEqual((await rows(WH, 'WH-SHJ')).map(r => r.soNo), [A.docNo])
})

test('the transfer, once received, fills the older order and Back Orders is empty for Sharjah', async () => {
  assert.equal((await send('POST', `/api/transfers/${trId}/dispatch`, {}, OWN)).statusCode, 200)
  // in transit: still waiting
  assert.equal(n((await lineOf(A.id, 'LED-12')).backOrdered), 4)
  const r = await send('POST', `/api/transfers/${trId}/receive`, {}, WH)
  assert.equal(r.statusCode, 200, r.body)
  const a = await lineOf(A.id, 'LED-12')
  assert.equal(n(a.reserved), 10); assert.equal(n(a.backOrdered), 0); assert.equal(a.boSourceNo, null)
  assert.equal((await rows(WH, 'WH-SHJ')).length, 0)
  assert.equal(n((await stock('LED-12', 'WH-DXB-MAIN')).onHand), 80)
})

test('cancelling an order passes the stock it held to the next order waiting', async () => {
  const C = await order(OWN, 'c4', 'WH-SHJ', [{ sku: 'LED-12', qty: 3 }])
  assert.equal(n(C.lines[0]!.backOrdered), 3)
  const r = await send('POST', `/api/sales-orders/${A.id}/cancel`, {}, OWN)
  assert.equal(r.statusCode, 200, r.body)
  const c = await lineOf(C.id, 'LED-12'), a = await lineOf(A.id, 'LED-12')
  assert.equal(n(c.reserved), 3); assert.equal(n(c.backOrdered), 0)
  assert.equal(n(a.reserved), 0); assert.equal(n(a.backOrdered), 0)
  assert.equal(n((await stock('LED-12', 'WH-SHJ')).reserved), 8) // B 5 + C 3
})

test('a cancelled purchase order frees the line to be sourced again', async () => {
  const D1 = await order(OWN, 'c4', 'WH-SHJ', [{ sku: 'LED-12', qty: 20 }])
  assert.equal(n(D1.lines[0]!.backOrdered), 13) // 15 on hand, 8 held by B and C: 7 free
  const r = (await send('POST', '/api/back-orders/po', { soId: D1.id, lineNo: 1, supplierId: 's1' }, FIN)).json()
  assert.equal((await send('POST', `/api/purchase-orders/${r.po.id}/cancel`, {}, FIN)).statusCode, 200)
  const row = (await rows(FIN, 'WH-SHJ')).find(x => x.soId === D1.id)!
  assert.equal(row.sourceNo, null); assert.deepEqual(row.actions, ['po', 'expected'])
  // a stock count that finds more fills it
  const adj = await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 7, unitCost: 22 }] }, WH)
  assert.equal(adj.statusCode, 200, adj.body)
  const d = await lineOf(D1.id, 'LED-12')
  assert.equal(n(d.reserved), 14); assert.equal(n(d.backOrdered), 6)
  // and closing the order ends its back order
  assert.equal((await send('POST', `/api/sales-orders/${D1.id}/cancel`, {}, OWN)).statusCode, 200)
  assert.equal((await rows(OWN, 'WH-SHJ')).length, 0)
})

test('a salesperson sees back orders in their own branches, read only; service items are never back-ordered', async () => {
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'SVC-INSTALL', name: 'Installation', uom: 'PCS', kind: 'service', salePrice: '50' }, OWN)).statusCode, 200)
  const E = await order(SAL, 'c1', 'WH-DXB-MAIN', [{ sku: 'LED-12', qty: 100 }, { sku: 'SVC-INSTALL', qty: 2 }])
  assert.equal(n(E.lines.find(l => l.sku === 'SVC-INSTALL')!.backOrdered), 0)
  const r = (await rows(SAL)).filter(x => x.soId === E.id)
  assert.deepEqual(r.map(x => [x.sku, n(x.backOrdered), x.actions]), [['LED-12', 20, []]]) // Dubai Main has 80 free
  assert.equal((await send('POST', '/api/back-orders/expected', { soId: E.id, lineNo: 1, date: '2099-03-01' }, SAL)).statusCode, 403)
})

test('delivering a part of a back-ordered order from stock that came in leaves only the rest waiting', async () => {
  const E = (await rows(OWN, 'WH-DXB-MAIN'))[0]!
  // 20 arrive at Dubai Main: they go to the order, which can then be delivered in full
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'LED-12', qty: 20, unitCost: 22 }] }, OWN)).statusCode, 200)
  assert.equal(n((await lineOf(E.soId, 'LED-12')).backOrdered), 0)
  const inv = await send('POST', `/api/sales-orders/${E.soId}/invoice`, { deliver: true }, OWN)
  assert.equal(inv.statusCode, 200, inv.body)
  const l = await lineOf(E.soId, 'LED-12')
  assert.equal(n(l.reserved), 0); assert.equal(n(l.backOrdered), 0)
  assert.equal((await rows(OWN, 'WH-DXB-MAIN')).length, 0)
})
