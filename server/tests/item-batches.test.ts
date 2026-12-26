/**
 * 26 Dec (client): the item dropdown shows what is left of each purchase and what it cost.
 * GET /api/item-batches works it out from the item's stock moves; nothing is stored.
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, allowCurrencies, PW } from './helpers.js'
import { lotsLeft, type MoveRow } from '../src/batchesLeft.js'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
const DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
before(async () => {
  ({ app, owner, teardown } = await setup())
  await allowCurrencies(owner)
  ;[OWN, FIN, WH, SAL, HR] = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string, string]
})
after(async () => teardown?.())

const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>): Promise<Row> => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const item = (sku: string, over: Row = {}) => ok(req('POST', '/items', OWN, { sku, name: `Test ${sku}`, uom: 'PCS', category: 'Lighting', stdCost: '10', salePrice: '200', ...over }))
let tag = 0
const bill = (sku: string, qty: string, unitPrice: string, over: Row = {}) => ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: `IB-${++tag}`, branchId: 'BR-DXB', wh: DXB, lines: [{ sku, qty, unitPrice }], ...over }))
const sell = async (sku: string, qty: number) => {
  const inv = await ok(req('POST', '/sales-invoices', OWN, { customerId: 'c5', wh: DXB, lines: [{ sku, qty, unitPrice: 200 }] }))
  if (inv.deliveryStatus !== 'delivered' && !(inv.deliveries ?? []).length) await ok(req('POST', `/sales-invoices/${inv.id}/deliver`, OWN, {}))
  return inv
}
const read = (sku: string, who = OWN) => ok(req('GET', `/item-batches?sku=${sku}`, who))
const supplierName = async (id: string) => (await owner.query(`SELECT name FROM party WHERE company_id='marwa' AND id=$1`, [id])).rows[0].name as string
/** "10@100 15@112.5": what is left of each purchase, oldest first */
const short = (r: Row) => (r.batches as Row[]).map(b => `${Number(b.qty)}@${Number(b.cost)}`).join(' ')

test('three purchases are three rows, each with its bill, quantity left and cost; a sale takes the oldest first', async () => {
  await item('IB-A')
  const b1 = await bill('IB-A', '10', '100'), b2 = await bill('IB-A', '15', '112.5'), b3 = await bill('IB-A', '5', '120')
  let r = await read('IB-A')
  assert.equal(short(r), '10@100 15@112.5 5@120')
  assert.deepEqual(r.batches.map((b: Row) => b.docNo), [b1.docNo, b2.docNo, b3.docNo])
  assert.deepEqual(r.batches.map((b: Row) => b.supplier), Array(3).fill(await supplierName('s2')))
  assert.equal(Number(r.qty), 30); assert.equal(Number(r.average).toFixed(4), '109.5833')
  await sell('IB-A', 12)
  r = await read('IB-A')
  assert.equal(short(r), '13@112.5 5@120', 'the first purchase is sold out, the second in part')
})

test('goods received are at the receipt cost until billed, then at the bill\'s; half billed is in between', async () => {
  await item('IB-B')
  const g = await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: DXB, lines: [{ sku: 'IB-B', qty: '10', unitCost: '50' }] }))
  let r = await read('IB-B')
  assert.equal(short(r), '10@50'); assert.equal(r.batches[0].docNo, g.docNo); assert.equal(r.batches[0].supplier, await supplierName('s2'))
  const half = await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: `IB-${++tag}`, lines: [{ receiptId: g.id, receiptLineNo: 1, qty: 5, unitPrice: '60' }] }))
  r = await read('IB-B')
  assert.equal(short(r), '10@55'); assert.equal(r.batches[0].docNo, half.docNo)
  await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: `IB-${++tag}`, lines: [{ receiptId: g.id, receiptLineNo: 1, qty: 5, unitPrice: '60' }] }))
  assert.equal(short(await read('IB-B')), '10@60')
})

test('one order received in two parts and billed from the order keeps each receipt with its own bill', async () => {
  await item('IB-C')
  const po = await ok(req('POST', '/purchase-orders', OWN, { supplierId: 's2', wh: DXB, lines: [{ sku: 'IB-C', qty: 20, unitPrice: '12' }] }))
  await ok(req('POST', `/purchase-orders/${po.id}/confirm`, OWN, {}))
  await ok(req('POST', `/purchase-orders/${po.id}/receive`, OWN, { lines: [{ lineNo: 1, qty: 12 }] }))
  const x = await ok(req('POST', '/purchase-bills', FIN, { supplierId: 's2', supplierInvoiceNo: `IB-${++tag}`, poId: po.id, lines: [{ poLineNo: 1, qty: 12, unitPrice: '13' }] }))
  await ok(req('POST', `/purchase-orders/${po.id}/receive`, OWN, {}))
  const r = await read('IB-C')
  assert.equal(short(r), '12@13 8@12'); assert.equal(r.batches[0].docNo, x.docNo); assert.notEqual(r.batches[1].docNo, x.docNo)
})

test('a bill in another currency shows its cost in the company\'s own', async () => {
  await item('IB-D')
  await bill('IB-D', '4', '10', { fx: { currency: 'USD', rate: '3.6725', pricesIn: 'currency' } })
  assert.equal(short(await read('IB-D')), '4@36.725')
})

test('a transfer takes its purchase along, and each user sees only the branches they work in', async () => {
  await item('IB-E')
  const b1 = await bill('IB-E', '10', '100'); await bill('IB-E', '10', '110')
  const t = await ok(req('POST', '/transfers', OWN, { fromWh: DXB, toWh: SHJ, lines: [{ sku: 'IB-E', qty: 4 }] }))
  await ok(req('POST', `/transfers/${t.id}/dispatch`, OWN, {}))
  assert.equal(short(await read('IB-E')), '6@100 10@110', 'on the way: in no store')
  await ok(req('POST', `/transfers/${t.id}/receive`, WH, {}))
  assert.equal(short(await read('IB-E')), '10@100 10@110', 'one purchase is one row, whatever stores it is in')
  const shj = await read('IB-E', WH)
  assert.equal(short(shj), '4@100'); assert.equal(shj.batches[0].docNo, b1.docNo)
  assert.equal(short(await read('IB-E', SAL)), '6@100 10@110')
})

test('goods that come back from a customer go back to their purchase; goods sent back leave the supplier\'s latest', async () => {
  await item('IB-F')
  await bill('IB-F', '10', '100'); await bill('IB-F', '10', '110')
  const inv = await sell('IB-F', 12)
  assert.equal(short(await read('IB-F')), '8@110')
  await ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, FIN, { reason: 'Came back', lines: [{ lineNo: 1, qty: 3, returnQty: 3 }] }))
  assert.equal(short(await read('IB-F')), '1@100 10@110')
  await ok(req('POST', '/purchase-returns', OWN, { supplierId: 's2', wh: DXB, reason: 'Faulty', lines: [{ sku: 'IB-F', qty: '2', unitPrice: '110' }] }))
  assert.equal(short(await read('IB-F')), '1@100 8@110')
})

test('each purchase names its own supplier, also from an order; opening stock and goods from a customer name nobody', async () => {
  await item('IB-V'); await bill('IB-V', '2', '10', { supplierId: 's3' })
  const po = await ok(req('POST', '/purchase-orders', OWN, { supplierId: 's4', wh: DXB, lines: [{ sku: 'IB-V', qty: 3, unitPrice: '12' }] }))
  await ok(req('POST', `/purchase-orders/${po.id}/confirm`, OWN, {})); await ok(req('POST', `/purchase-orders/${po.id}/receive`, OWN, {}))
  await ok(req('POST', '/adjustments', OWN, { wh: DXB, reason: 'found', lines: [{ sku: 'IB-V', qty: '1', unitCost: '9' }] }))
  await ok(req('POST', '/credit-notes', FIN, { customerId: 'c5', wh: DXB, reason: 'Old goods back', lines: [{ sku: 'IB-V', qty: 1, unitPrice: 18 }] }))
  assert.deepEqual((await read('IB-V')).batches.map((b: Row) => b.supplier), [await supplierName('s3'), await supplierName('s4'), null, null])
})

test('more than eight purchases: the latest eight are listed and the older ones added up', async () => {
  await item('IB-G')
  for (let i = 1; i <= 10; i++) await bill('IB-G', '1', String(10 * i))
  const r = await read('IB-G')
  assert.equal(r.batches.length, 8); assert.equal(Number(r.batches[0].cost), 30)
  assert.equal(r.older.count, 2); assert.equal(Number(r.older.qty), 2); assert.equal(Number(r.older.cost), 15)
  assert.equal(Number(r.qty), 10); assert.equal(Number(r.average), 55)
})

test('the quantities always add up to the stock held, for every sample item', async () => {
  const held = (await owner.query(`SELECT sku, sum(on_hand)::float AS q FROM stock_balance WHERE company_id='marwa' AND on_hand>0 GROUP BY sku`)).rows as Row[]
  assert.ok(held.length > 5)
  for (const h of held) assert.equal(Number((await read(h.sku)).qty), h.q, h.sku)
})

test('non-stock items and services have no purchases to list; an unknown item is not found', async () => {
  await item('IB-N', { kind: 'nonstock' }); await item('IB-S', { kind: 'service' }); await item('IB-Z')
  for (const s of ['IB-N', 'IB-S', 'IB-Z']) { const r = await read(s); assert.deepEqual(r.batches, []); assert.equal(r.average, null) }
  assert.equal((await req('GET', '/item-batches?sku=NOPE-1', OWN)).statusCode, 404)
})

test('a deleted purchase is gone from the list', async () => {
  await item('IB-X')
  const b1 = await bill('IB-X', '3', '40'); await bill('IB-X', '2', '45')
  await ok(req('POST', `/chain-delete/purchase_bill/${b1.id}`, OWN, { ids: [b1.id], reason: 'Entered twice', password: PW }))
  assert.equal(short(await read('IB-X')), '2@45')
})

test('a batch-tracked item shows the batch number, and a sale takes the batch it was given', async () => {
  await ok(req('PUT', '/settings/batches', OWN, { batchTracking: true, expiryAlertDays: 30 }))
  await item('IB-T', { batchTracked: true })
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10)
  await ok(req('POST', '/goods-receipts', OWN, { supplierId: 's2', wh: DXB, lines: [{ sku: 'IB-T', qty: '10', unitCost: '5', batches: [{ batchNo: 'LOT-1', qty: 6, expiryDate: day(300) }, { batchNo: 'LOT-2', qty: 4, expiryDate: day(30) }] }] }))
  await ok(req('POST', '/adjustments', OWN, { wh: DXB, reason: 'damage', lines: [{ sku: 'IB-T', qty: '-3', batches: [{ batchNo: 'LOT-2', qty: 3 }] }] }))
  const r = await read('IB-T')
  assert.deepEqual(r.batches.map((b: Row) => [b.batchNo, Number(b.qty)]).sort(), [['LOT-1', 6], ['LOT-2', 1]])
})

test('every role that picks items sees the cost to start with; it can be hidden from one role, and HR never gets it', async () => {
  for (const who of [OWN, FIN, SAL]) { const r = await read('IB-A', who); assert.equal(r.mayCost, true); assert.ok(r.batches.length) }
  assert.equal((await req('GET', '/item-batches?sku=IB-A', HR)).statusCode, 403)
  const role = async () => ((await ok(req('GET', '/roles', OWN))) as unknown as Row[]).find(r => r.id === 'sales')!
  const s = await role()
  assert.equal(s.showItemCost, true)
  const put = (over: Row, who = OWN) => req('PUT', '/roles/sales', who, { name: s.name, description: s.description ?? '', perms: s.perms, ...over })
  await ok(put({ showItemCost: false }))
  const r = await read('IB-A', SAL)
  assert.equal(r.mayCost, false); assert.deepEqual(r.batches, []); assert.equal(r.average, null); assert.doesNotMatch(JSON.stringify(r), /112/); assert.equal(JSON.stringify(r).includes(await supplierName('s2')), false)
  assert.equal((await read('IB-A', FIN)).mayCost, true, 'other roles are as they were')
  await ok(put({}))
  assert.equal((await role()).showItemCost, false, 'a save that does not mention it keeps it')
  assert.equal((await put({ showItemCost: true }, SAL)).statusCode, 403, 'a salesperson cannot turn it on')
  await ok(put({ showItemCost: true }))
  assert.equal((await read('IB-A', SAL)).mayCost, true)
})

test('lotsLeft: goods delivered before they came are covered by the next goods in; a batch number leaves its own batch', () => {
  let id = 0
  const m = (o: Partial<MoveRow>): MoveRow => ({ id: ++id, date: '2026-12-01', wh: 'A', kind: 'receipt', qtyIn: '0', qtyOut: '0', unitCost: '0', docType: 'GRN', docId: `d${id}`, docNo: `N${id}`, partyId: null, batchNo: null, ...o })
  const left = (x: MoveRow[]) => (lotsLeft(x).get('A') ?? []).map(l => `${l.qty}@${l.unitCost}`).join(' ')
  assert.equal(left([m({ kind: 'issue', qtyOut: '3' }), m({ qtyIn: '10', unitCost: '5' })]), '7@5')
  assert.equal(left([m({ qtyIn: '5', unitCost: '1', batchNo: 'X' }), m({ qtyIn: '5', unitCost: '2', batchNo: 'Y' }), m({ kind: 'issue', qtyOut: '4', batchNo: 'Y' })]), '5@1 1@2')
  assert.equal(left([m({ qtyIn: '0.5', unitCost: '3' }), m({ kind: 'issue', qtyOut: '0.25' })]), '0.25@3')
})
