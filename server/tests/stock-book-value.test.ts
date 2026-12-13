// When the last unit of an item leaves, the Inventory account must be left at nil for it (financial review, 9 Dec).
// Each company here is new, with one item, so the Inventory account (1300) is that item alone. Amounts are worked by hand.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { createCompany } from '../src/company.js'
import { today } from '../src/stock.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const PW = 'BookValue-2026'
const day = today()

async function company(id: string, fifo = false) {
  await createCompany(owner, { id, name: `${id} Trading`, owner: { name: 'Owner', email: `owner@${id}.example`, password: PW },
    branches: [{ code: 'DXB', name: 'Dubai', city: 'Dubai', warehouses: [{ code: 'DXB-MAIN', name: 'Dubai main' }] }] })
  const c = await login(app, `owner@${id}.example`, PW)
  if (fifo) assert.equal((await send('PUT', '/api/company/valuation', { method: 'fifo' }, c)).statusCode, 200)
  const r = await send('POST', '/api/items', { brand: 'Generic', sku: 'CBL-25', name: 'Cable 2.5mm', uom: 'PCS', salePrice: '20' }, c)
  assert.equal(r.statusCode, 200, r.body)
  return c
}
const adjust = async (c: string, qty: number, unitCost?: string) => {
  const r = await send('POST', '/api/adjustments', { date: day, wh: 'WH-DXB-MAIN', reason: qty < 0 ? 'damage' : 'found', lines: [{ sku: 'CBL-25', qty, ...(unitCost ? { unitCost } : {}) }] }, c)
  assert.equal(r.statusCode, 200, r.body)
}
const inventory = async (c: string) => {
  const r = (await get('/api/trial-balance', c)).json().rows.find((x: { code: string }) => x.code === '1300')
  return r ? (Number(r.debit) - Number(r.credit)).toFixed(2) : '0.00'
}
const book = async (cid: string) => (await owner.query(`SELECT book_value::text AS b, qty::text AS q FROM item_cost WHERE company_id=$1 AND sku='CBL-25'`, [cid])).rows[0]
const lastOut = async (cid: string) => (await owner.query(`SELECT value::text AS v FROM stock_move WHERE company_id=$1 AND qty_out > 0 ORDER BY id DESC LIMIT 1`, [cid])).rows[0].v

test('average cost: 3 at 10.00 and 3 at 10.01 (average 10.005); six units out one at a time leave Inventory at 0.00', async () => {
  const c = await company('bv-avg')
  await adjust(c, 3, '10'); await adjust(c, 3, '10.01')
  assert.equal(await inventory(c), '60.03')
  assert.equal((await book('bv-avg')).b, '60.03')
  // each unit out is 10.005 → 10.01; after five, the books hold 60.03 − 50.05 = 9.98 for the last unit
  for (let i = 0; i < 5; i++) await adjust(c, -1)
  assert.equal(await inventory(c), '9.98')
  assert.equal((await book('bv-avg')).b, '9.98')
  // the last unit takes the 9.98 left (before this fix it went out at 10.01 and left −0.03 in Inventory with no stock)
  await adjust(c, -1)
  assert.equal(await lastOut('bv-avg'), '9.98')
  assert.equal(await inventory(c), '0.00')
  assert.deepEqual(await book('bv-avg'), { b: '0.00', q: '0.0000' })
  // stock bought again starts clean
  await adjust(c, 2, '11')
  assert.equal(await inventory(c), '22.00')
  assert.equal((await book('bv-avg')).b, '22.00')
})

test('FIFO: 3 at 3.3333 (10.00 in the books); three units out at 3.33 each would leave 0.01; the last takes 3.34', async () => {
  const c = await company('bv-fifo', true)
  await adjust(c, 3, '3.3333')
  assert.equal(await inventory(c), '10.00')
  await adjust(c, -1); await adjust(c, -1)
  assert.equal(await inventory(c), '3.34')
  await adjust(c, -1)
  assert.equal(await lastOut('bv-fifo'), '3.34')
  assert.equal(await inventory(c), '0.00')
})

test('a gap larger than rounding is not hidden: the last unit goes out at its cost and the gap stays for the reconciliation', async () => {
  const c = await company('bv-gap')
  await adjust(c, 2, '10')
  // a book value 50.00 away from the stock (as a broken posting would leave it) is not absorbed into the last sale
  await owner.query(`UPDATE item_cost SET book_value = book_value + 50 WHERE company_id='bv-gap' AND sku='CBL-25'`)
  await adjust(c, -2)
  assert.equal(await lastOut('bv-gap'), '20.00')
  assert.equal(await inventory(c), '0.00')
  assert.equal((await book('bv-gap')).b, '50.00')
})

test('a bill above the order price: the part on stock held raises the book value with Inventory; selling out leaves 0.00', async () => {
  const c = await company('bv-bill')
  const s = (await send('POST', '/api/suppliers', { name: 'Gulf Cables LLC', city: 'Dubai', creditDays: 30 }, c)).json().id
  const po = (await send('POST', '/api/purchase-orders', { supplierId: s, wh: 'WH-DXB-MAIN', lines: [{ sku: 'CBL-25', qty: 3, unitPrice: '10' }] }, c)).json()
  assert.equal((await send('POST', `/api/purchase-orders/${po.id}/confirm`, {}, c)).statusCode, 200)
  assert.equal((await send('POST', `/api/purchase-orders/${po.id}/receive`, {}, c)).statusCode, 200)
  await adjust(c, -1) // one used before the bill arrives: 10.00 out
  const bill = await send('POST', '/api/purchase-bills', { supplierId: s, supplierInvoiceNo: 'GC-1', poId: po.id, lines: [{ poLineNo: 1, qty: 3, unitPrice: '10.335' }] }, c)
  assert.equal(bill.statusCode, 200, bill.body)
  // billed 3 × 10.335 = 31.005 → 31.01 against 30.00 received: 1.01 more, of which 2/3 is on stock still held: 0.67 to Inventory
  assert.equal(await inventory(c), '20.67')
  assert.equal((await book('bv-bill')).b, '20.67')
  await adjust(c, -1); await adjust(c, -1)
  assert.equal(await inventory(c), '0.00')
  assert.equal((await book('bv-bill')).b, '0.00')
})
