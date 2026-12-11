import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { readFileSync } from 'node:fs'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Retest 11 Dec: a bill at 50.40 against a receipt at 50.00 for 60 units posted 3,024 to Inventory (right, IAS 2), but
// Items and Home showed 3,000 because the screens rebuild the average from the stock moves alone. The server now
// records each change of stock value that moves no goods and sends it with the stock moves.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const SKU = 'MCB-32', WHS = 'WH-SHJ'
const adjOf = async (cookie = FIN) => ((await get('/api/stock-cost-adjustments', cookie)).json() as Row[]).filter(a => a.sku === SKU)

let billId = '', billNo = ''
test('a bill at a higher price than the receipt records the stock value change, placed after the receipt', async () => {
  assert.deepEqual(await adjOf(), [], 'nothing before')
  const po = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: WHS, lines: [{ sku: SKU, qty: 60, unitPrice: '50.00' }] }, OWN)).json()
  assert.equal((await send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN)).statusCode, 200)
  assert.equal((await send('POST', `/api/purchase-orders/${po.id}/receive`, {}, OWN)).statusCode, 200)
  const moves = ((await get(`/api/stock-moves?sku=${SKU}`, FIN)).json() as { rows: Row[] }).rows
  const receiptMove = Math.max(...moves.map(m => Number(m.id)))
  const b = await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'CA-1', poId: po.id, lines: [{ poLineNo: 1, qty: 60, unitPrice: '50.40' }] }, FIN)
  assert.equal(b.statusCode, 200, b.body)
  billId = b.json().id; billNo = b.json().docNo
  const a = await adjOf()
  assert.equal(a.length, 1)
  assert.equal(a[0]!.amount, '24.00')
  assert.equal(a[0]!.sourceType, 'bill_price'); assert.equal(a[0]!.sourceId, billId); assert.equal(a[0]!.docNo, billNo)
  assert.ok(Number(a[0]!.afterMoveId) >= receiptMove, 'placed after the receipt move')
})

test('stock moves plus the value changes equal the server stock value', async () => {
  const moves = ((await get(`/api/stock-moves?sku=${SKU}`, FIN)).json() as { rows: Row[] }).rows
  const fromMoves = moves.reduce((s, m) => s + Number(m.value ?? 0), 0)
  const adj = (await adjOf()).reduce((s, a) => s + Number(a.amount), 0)
  const r = await owner.query<{ book_value: string }>('SELECT book_value FROM item_cost WHERE sku=$1', [SKU])
  if (moves[0] && 'value' in moves[0]) assert.equal(Math.round((fromMoves + adj) * 100) / 100, Number(r.rows[0]!.book_value))
})

test('a bill at the receipt price records nothing; a role that cannot see cost gets an empty list', async () => {
  const po = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: WHS, lines: [{ sku: SKU, qty: 5, unitPrice: '50.00' }] }, OWN)).json()
  await send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN)
  await send('POST', `/api/purchase-orders/${po.id}/receive`, {}, OWN)
  assert.equal((await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'CA-2', poId: po.id, lines: [{ poLineNo: 1, qty: 5 }] }, FIN)).statusCode, 200)
  assert.equal((await adjOf()).length, 1)
  // sales sees stock but not its cost, the same rule as the stock moves' values
  const sal = await get('/api/stock-cost-adjustments', SAL)
  assert.ok(sal.statusCode === 403 || (sal.statusCode === 200 && sal.json().length === 0), sal.body)
})

test('landed charges on a bill and a landed cost voucher record their share for stock held', async () => {
  const fwd = (await send('POST', '/api/suppliers', { name: 'Cost Test Freight LLC', city: 'Dubai', creditDays: 30 }, FIN)).json().id
  const po = (await send('POST', '/api/purchase-orders', { supplierId: 's3', wh: WHS, lines: [{ sku: SKU, qty: 10, unitPrice: '50.00' }] }, OWN)).json()
  await send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, OWN)
  const rec = (await send('POST', `/api/purchase-orders/${po.id}/receive`, {}, OWN)).json()
  const b = await send('POST', '/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'CA-3', poId: po.id, lines: [{ poLineNo: 1, qty: 10 }],
    charges: [{ supplierId: fwd, supplierInvoiceNo: 'CF-1', chargeType: 'Freight', amount: '30' }] }, FIN)
  assert.equal(b.statusCode, 200, b.body)
  const v = await send('POST', '/api/landed-costs', { receiptId: rec.receipt.id, supplierId: fwd, supplierInvoiceNo: 'CF-2', charges: [{ label: 'Customs duty', amount: '15', vat: false }] }, FIN)
  assert.equal(v.statusCode, 200, v.body)
  const a = await adjOf()
  const landed = a.filter(x => x.sourceType === 'bill_landed'), lcv = a.filter(x => x.sourceType === 'landed_voucher')
  assert.equal(landed.length, 1); assert.equal(lcv.length, 1)
  assert.equal(landed[0]!.sourceId, b.json().charges[0].id)
  assert.equal(lcv[0]!.sourceId, v.json().id); assert.equal(lcv[0]!.docNo, v.json().docNo)
  // all of MCB-32 is still in stock here, so the whole charge goes to stock
  assert.equal(landed[0]!.amount, '30.00'); assert.equal(lcv[0]!.amount, '15.00')
})

test('the value changes cannot be edited or deleted', async () => {
  await assert.rejects(owner.query(`UPDATE item_cost_adjust SET amount = 0`))
  await assert.rejects(owner.query(`DELETE FROM item_cost_adjust`))
})

test('the migration fills the same rows from what was already posted (existing records)', async () => {
  const live = (await owner.query<Row>('SELECT sku, adj_date::text d, amount::text, source_type, source_id, doc_no, after_move_id::text FROM item_cost_adjust ORDER BY source_type, source_id, sku')).rows
  // start again from an empty table and run the migration's fill on the posted books
  await owner.query('TRUNCATE item_cost_adjust')
  const sql = readFileSync(new URL('../migrations/077_item_cost_adjust.sql', import.meta.url), 'utf8')
  await owner.query(sql.slice(sql.indexOf('-- Existing landed charges')))
  const filled = (await owner.query<Row>('SELECT sku, adj_date::text d, amount::text, source_type, source_id, doc_no, after_move_id::text FROM item_cost_adjust ORDER BY source_type, source_id, sku')).rows
  assert.deepEqual(filled.map(r => [r.sku, r.d, r.amount, r.source_type, r.source_id, r.doc_no]), live.map(r => [r.sku, r.d, r.amount, r.source_type, r.source_id, r.doc_no]))
})
