/**
 * BRD v1.3, BR-98: a purchase order can be changed after goods have come in on it, within rules. Lines can be added and
 * quantities raised; a line with nothing received changes freely; a received line never goes below what came in and keeps
 * the cost it came in at; a billed line does not change; no line is removed; supplier, store and currency stay. Stock, the
 * goods received and the bill are untouched, and the change is in the audit trail.
 */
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

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const refused = async (r: Promise<{ statusCode: number; body: string; json: () => any }>, code: number, words: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.json().message ?? x.body, words) }

/** The body the screen sends to change an order: its header as it is, and the lines given. */
async function body(id: string, lines: Row[], extra: Row = {}) {
  const o = await ok(get(`/api/purchase-orders/${id}`, OWN))
  return { supplierId: o.supplierId, wh: o.wh, date: String(o.date).slice(0, 10), expectedDate: o.expectedDate, supplierRef: o.supplierRef, notes: o.notes, version: o.version, lines, ...extra }
}
const amend = async (id: string, lines: Row[], cookie = OWN, extra: Row = {}) => send('POST', `/api/purchase-orders/${id}/amend`, await body(id, lines, extra), cookie)
const stockAt = async (sku: string, wh: string) => Number((await owner.query(`SELECT coalesce(sum(on_hand),0) AS q FROM stock_balance WHERE company_id='marwa' AND sku=$1 AND wh=$2`, [sku, wh])).rows[0].q)

test('after a part receipt: add a line and raise a quantity, then receive the new line; line numbers stay', async () => {
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', lines: [{ sku: 'LED-06', qty: 10, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }] }, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  const before06 = await stockAt('LED-06', 'WH-SHJ')
  // the Sharjah storekeeper receives 4 of 10
  await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, WH))
  assert.equal((await ok(get(`/api/purchase-orders/${po.id}`, OWN))).status, 'partly_received')

  // the storekeeper may receive but not change the order; sales may not either
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 12, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }], WH), 403, /./)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 12, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }], SAL), 403, /./)

  // client answer 15 Dec (4.9): once goods are in, only an Admin with full power changes the order; finance may not
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 12, unitPrice: '14' }, { sku: 'LED-18', qty: 3, unitPrice: '30' }, { sku: 'TUB-T8', qty: 6, unitPrice: '11' }], FIN), 403, /only an Admin/)
  // the Owner raises LED-06, lowers LED-18 (nothing received on it) and adds TUB-T8
  const after1 = await ok(amend(po.id, [{ sku: 'LED-06', qty: 12, unitPrice: '14' }, { sku: 'LED-18', qty: 3, unitPrice: '30' }, { sku: 'TUB-T8', qty: 6, unitPrice: '11' }], OWN, { notes: 'Supplier adds tubes' }))
  assert.equal(after1.status, 'partly_received')
  assert.deepEqual(after1.lines.map((l: Row) => [l.lineNo, l.sku, Number(l.qty), Number(l.received)]), [[1, 'LED-06', 12, 4], [2, 'LED-18', 3, 0], [3, 'TUB-T8', 6, 0]])
  assert.equal(Number(after1.lines[1].unitPrice), 30)
  assert.equal(after1.notes, 'Supplier adds tubes')
  assert.equal(Number(after1.subtotal), 12 * 14 + 3 * 30 + 6 * 11)
  // nothing already received moved
  assert.equal(await stockAt('LED-06', 'WH-SHJ'), before06 + 4)

  // the new line is received like any other
  await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 3, qty: 6 }] }, WH))
  const after2 = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.deepEqual(after2.lines.map((l: Row) => Number(l.received)), [4, 0, 6])
  assert.equal(after2.status, 'partly_received')

  // the change is in the audit trail
  const log = (await owner.query(`SELECT action, after FROM audit_log WHERE company_id='marwa' AND entity='purchase_order' AND entity_id=$1 AND action='amend'`, [po.id])).rows
  assert.equal(log.length, 1)
  assert.equal(log[0].after.afterReceipt, true)
  assert.deepEqual(log[0].after.addedLines, ['TUB-T8'])
})

test('a received line never goes below what came in, keeps its cost, unit and tax; no line is removed', async () => {
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 10, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }] }, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 6 }] }, OWN))
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 5, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]), 400, /6 already received/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '15' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]), 400, /price and discount cannot change/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '14', discountPct: '5' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]), 400, /price and discount cannot change/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '14', taxCode: 'ZR' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]), 400, /tax code cannot change/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '14' }]), 400, /LED-18 cannot be removed/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }], OWN, { supplierId: 's3' }), 400, /supplier cannot change/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }], OWN, { wh: 'WH-DXB-AQZ' }), 400, /warehouse/)
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 10, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]), 400, /Nothing was changed/)
  // exactly what was received is allowed: the line is then complete
  const x = await ok(amend(po.id, [{ sku: 'LED-06', qty: 6, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]))
  assert.equal(Number(x.lines[0].qty), 6)
  // a stale copy is refused
  const stale = await body(po.id, [{ sku: 'LED-06', qty: 7, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }])
  await ok(amend(po.id, [{ sku: 'LED-06', qty: 8, unitPrice: '14' }, { sku: 'LED-18', qty: 5, unitPrice: '29' }]))
  await refused(send('POST', `/api/purchase-orders/${po.id}/amend`, stale, OWN), 409, /Someone else changed/)
})

test('billed lines do not change; a fully received order reopens when a line is added; the bill still clears at cost', async () => {
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 4, unitPrice: '14' }, { sku: 'LED-18', qty: 2, unitPrice: '29' }] }, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }, { lineNo: 2, qty: 2 }] }, OWN))
  assert.equal((await ok(get(`/api/purchase-orders/${po.id}`, OWN))).status, 'received')
  await ok(send('POST', '/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `BR98-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 4 }] }, FIN))
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 5, unitPrice: '14' }, { sku: 'LED-18', qty: 2, unitPrice: '29' }]), 400, /LED-06 is already on a supplier bill/)
  // the unbilled received line can still be raised, and a new line added: the order is waiting for goods again
  const x = await ok(amend(po.id, [{ sku: 'LED-06', qty: 4, unitPrice: '14' }, { sku: 'LED-18', qty: 3, unitPrice: '29' }, { sku: 'BLB-09', qty: 10, unitPrice: '4.5' }]))
  assert.equal(x.status, 'partly_received')
  assert.ok(x.actions.includes('receive'))
  await ok(send('POST', `/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 2, qty: 1 }, { lineNo: 3, qty: 10 }] }, OWN))
  assert.equal((await ok(get(`/api/purchase-orders/${po.id}`, OWN))).status, 'received')
  // the rest is billed at the order's cost: no price difference is posted
  const bill = await ok(send('POST', '/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `BR98b-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 2, qty: 3 }, { poLineNo: 3, qty: 10 }] }, FIN))
  const pd = (await owner.query(`SELECT count(*)::int AS n FROM journal_line jl JOIN account a ON a.company_id=jl.company_id AND a.code=jl.account WHERE jl.company_id='marwa' AND a.purpose='price_diff' AND jl.journal_id IN (SELECT id FROM journal WHERE company_id='marwa' AND source_id=$1)`, [bill.id])).rows[0].n
  assert.equal(pd, 0)
  const done = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.ok(!done.actions.includes('bill'))
})

test('a draft, an open order and a cancelled one keep their own rules', async () => {
  const po = await ok(send('POST', '/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 4, unitPrice: '14' }] }, OWN))
  await refused(amend(po.id, [{ sku: 'LED-06', qty: 5, unitPrice: '14' }]), 409, /still a draft/)
  await ok(send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  // open, nothing received: changed as before (back to draft and issued again), lines may be removed and replaced
  const x = await ok(amend(po.id, [{ sku: 'LED-18', qty: 2, unitPrice: '29' }]))
  assert.equal(x.status, 'open')
  assert.deepEqual(x.lines.map((l: Row) => l.sku), ['LED-18'])
  await ok(send('POST', `/api/purchase-orders/${po.id}/cancel`, {}, OWN))
  await refused(amend(po.id, [{ sku: 'LED-18', qty: 3, unitPrice: '29' }]), 409, /cancelled order cannot be changed/)
})
