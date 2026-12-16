/**
 * Client answers of 15 Dec, built 16 Dec:
 * - 3.1 / 2.4: Goods in Transit = billed but not received. An import order (overseas supplier) can be billed before the
 *   goods arrive: that part is Dr Goods in Transit, Cr Accounts Payable; the goods receipt then takes it out of transit
 *   (Dr Inventory, Cr Goods in Transit) at what was billed, not GRNI.
 * - 2.3 / 4.9: only an Admin (the Owner, or a role with every right) changes a received order or the cost on a receipt;
 *   the bill then clears GRNI at exactly what the receipt credited.
 * - 3.3 / 4.8: the tax codes carry the client's names, and UNREG exists.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!
})
after(async () => teardown?.())

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const refused = async (r: Promise<{ statusCode: number; body: string; json: () => any }>, code: number, words: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.json().message ?? x.body, words) } // eslint-disable-line @typescript-eslint/no-explicit-any
const journal = async (sourceId: string) => (await owner.query(`SELECT l.account, sum(l.debit)::float AS dr, sum(l.credit)::float AS cr FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.source_id=$1 GROUP BY l.account ORDER BY l.account`, [sourceId])).rows.map((l: Row) => [l.account, l.dr, l.cr])
const balance = async (account: string) => Number((await owner.query(`SELECT coalesce(sum(debit - credit),0) AS b FROM journal_line WHERE company_id='marwa' AND account=$1`, [account])).rows[0].b)
const avgCost = async (sku: string) => Number((await owner.query(`SELECT avg_cost FROM item_cost WHERE company_id='marwa' AND sku=$1`, [sku])).rows[0].avg_cost)

test('tax codes carry the client names; UNREG is there', async () => {
  const codes = await ok(get('/api/tax-codes', OWN)) as Row[]
  const name = (c: string) => codes.find(x => x.code === c)?.name
  assert.equal(name('SR'), 'VAT 5%'); assert.equal(name('ZR'), 'VAT 0%'); assert.equal(name('RC'), 'VAT-RCM IMPORT'); assert.equal(name('UNREG'), 'UNREG')
  const u = codes.find(x => x.code === 'UNREG')!
  assert.equal(Number(u.rate), 0); assert.equal(u.kind, 'out')
  // a local supplier may be UNREG (not registered: no VAT), never reverse charge
  const po = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 2, unitPrice: '10', taxCode: 'UNREG' }] }, OWN))
  assert.equal(po.lines[0].taxCode, 'UNREG'); assert.equal(po.vat, '0.00')
  await refused(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 2, unitPrice: '10', taxCode: 'RC' }] }, OWN), 400, /overseas/)
})

test('import billed before the goods arrive: Goods in Transit, then the receipt takes it out of transit at the billed cost', async () => {
  const transit0 = await balance('1350'), grni0 = await balance('2150')
  const po = await ok(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10, unitPrice: '20' }] }, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  // a local supplier's order cannot be billed before receipt (three-way match stays)
  const loc = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 3, unitPrice: '10' }] }, OWN))
  await ok(send(`/api/purchase-orders/${loc.id}/confirm`, {}, OWN))
  await refused(send('/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `LOC-${Date.now()}`, poId: loc.id, lines: [{ poLineNo: 1, qty: 3 }] }, FIN), 409, /received and not yet billed/)
  // more than ordered is refused
  await refused(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `IMP-X-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 11 }] }, FIN), 409, /still to bill/)
  // the supplier invoices 10 at 22 (a little more than ordered) before shipping
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `IMP-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 10, unitPrice: '22' }] }, FIN))
  // 220 in transit; reverse charge VAT 11 both sides; owed 220
  assert.deepEqual(await journal(bill.id), [['1350', 220, 0], ['1410', 11, 0], ['2100', 0, 220], ['2200', 0, 11]])
  assert.equal(await balance('1350') - transit0, 220)
  let o = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.equal(Number(o.lines[0].transitQty), 10); assert.equal(Number(o.lines[0].transitValue), 220); assert.equal(Number(o.lines[0].toBill), 0)
  // nothing more to bill
  await refused(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `IMP-Y-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 1 }] }, FIN), 409, /not yet billed|still to bill/)
  // 4 arrive: they come in at 22 each, out of transit; GRNI untouched
  const r1 = await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN))
  assert.deepEqual(await journal(r1.receipt.id), [['1300', 88, 0], ['1350', 0, 88]])
  o = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.equal(Number(o.lines[0].transitQty), 6); assert.equal(Number(o.lines[0].transitValue), 132); assert.equal(Number(o.lines[0].toBill), 0)
  // the rest arrive: transit is cleared to nil, GRNI never moved
  const r2 = await ok(send(`/api/purchase-orders/${po.id}/receive`, {}, OWN))
  assert.deepEqual(await journal(r2.receipt.id), [['1300', 132, 0], ['1350', 0, 132]])
  assert.equal(await balance('1350') - transit0, 0)
  assert.equal(await balance('2150') - grni0, 0)
  o = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.equal(o.status, 'received'); assert.equal(Number(o.lines[0].transitQty), 0); assert.equal(Number(o.lines[0].toBill), 0)
})

test('import part billed ahead, part after receipt: each part clears the right account', async () => {
  const transit0 = await balance('1350'), grni0 = await balance('2150')
  const po = await ok(send('/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 10, unitPrice: '30' }] }, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  // 4 received first (GRNI 120), then a bill for all 10: 4 clear GRNI, 6 go to transit
  await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN))
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `MIX-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 10 }] }, FIN))
  const j = await journal(bill.id)
  assert.deepEqual(j.filter(x => ['1350', '2150', '2100'].includes(x[0])), [['1350', 180, 0], ['2100', 0, 300], ['2150', 120, 0]])
  await ok(send(`/api/purchase-orders/${po.id}/receive`, {}, OWN))
  assert.equal(await balance('1350') - transit0, 0)
  assert.equal(await balance('2150') - grni0, 0)
})

test('only an Admin changes the cost on a goods receipt; the bill clears GRNI at that cost', async () => {
  const grni0 = await balance('2150')
  const po = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'TUB-T8', qty: 10, unitPrice: '10' }] }, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  // finance and the storekeeper may receive at the order's cost, not at another
  await refused(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 5, unitCost: '12' }] }, FIN), 403, /./)
  await refused(send('/api/goods-receipts', { poId: po.id, lines: [{ lineNo: 1, qty: 5, unitCost: '12' }] }, FIN), 403, /./)
  // the same cost as the order is no change, so anyone who receives may send it
  const avg0 = await avgCost('TUB-T8')
  // the Owner receives 5 at 12
  const r = await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 5, unitCost: '12' }] }, OWN))
  assert.deepEqual(await journal(r.receipt.id), [['1300', 60, 0], ['2150', 0, 60]])
  const g = await ok(get(`/api/goods-receipts/${r.receipt.id}`, OWN))
  assert.equal(Number(g.lines[0].unitCost), 12)
  assert.notEqual(await avgCost('TUB-T8'), avg0)
  let o = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.equal(Number(o.lines[0].unitPrice), 10, 'the order keeps its price')
  assert.equal(Number(o.lines[0].recvCostAdj), 10)
  // the bill at 12 clears GRNI at 60 exactly: no price difference
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `ADM-${Date.now()}`, poId: po.id, lines: [{ poLineNo: 1, qty: 5, unitPrice: '12' }] }, FIN))
  const j = await journal(bill.id)
  assert.deepEqual(j.filter(x => x[0] === '2150' || x[0] === '5050' || x[0] === '1300'), [['2150', 60, 0]])
  assert.equal(await balance('2150') - grni0, 0)
  o = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  assert.equal(Number(o.lines[0].recvCostAdj), 0)
})

test('only an Admin changes an order after goods are received', async () => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 10, unitPrice: '14' }] }, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN))
  await ok(send(`/api/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 4 }] }, OWN))
  const o = await ok(get(`/api/purchase-orders/${po.id}`, OWN))
  const body = { supplierId: o.supplierId, wh: o.wh, date: String(o.date).slice(0, 10), expectedDate: o.expectedDate, supplierRef: o.supplierRef, notes: o.notes, version: o.version, lines: [{ sku: 'LED-06', qty: 12, unitPrice: '14' }] }
  await refused(send(`/api/purchase-orders/${po.id}/amend`, body, FIN), 403, /only an Admin/)
  const a = await ok(send(`/api/purchase-orders/${po.id}/amend`, body, OWN))
  assert.equal(Number(a.lines[0].qty), 12)
})
