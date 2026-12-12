import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Serial numbers kept on the server (functionality list, item 3): numbered on receipt, oldest unit out first,
   held in transit by a transfer, the same unit back on a customer return, and limited to the user's branches. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const serials = async (cookie = OWN) => ((await get('/api/serials?sku=UPS-3K', cookie)).json() as { rows: Row[] }).rows
const yymm = () => { const d = new Date(Date.now() + 4 * 3600000).toISOString(); return d.slice(2, 4) + d.slice(5, 7) }

test('a serial-tracked item gets one number per unit on receipt; a part unit is refused', async () => {
  const it = await send('/api/items', { brand: 'Generic', sku: 'UPS-3K', name: 'UPS 3kVA online', uom: 'PCS', category: 'Accessories', salePrice: '2400', serialTracked: true, serialPrefix: 'UPS3' }, OWN)
  assert.equal(it.statusCode, 200, it.body)
  const po = (await send('/api/purchase-orders', { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'UPS-3K', qty: 5, unitPrice: '1500' }] }, FIN)).json().id
  assert.equal((await send(`/api/purchase-orders/${po}/confirm`, {}, FIN)).statusCode, 200)
  const r = await send(`/api/purchase-orders/${po}/receive`, {}, OWN)
  assert.equal(r.statusCode, 200, r.body)
  const s = await serials()
  assert.deepEqual(s.map(x => x.serial), [1, 2, 3, 4, 5].map(n => `UPS3-${yymm()}-0000${n}`))
  assert.ok(s.every(x => x.status === 'in_stock' && x.wh === 'WH-DXB-MAIN' && x.source.startsWith('GRN')))
  // half a unit cannot be found on a count
  const half = await send('/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'UPS-3K', qty: 0.5, unitCost: '1500' }] }, OWN)
  assert.equal(half.statusCode, 400)
})

let inv = ''
test('a delivery takes the oldest units and records the customer; a return brings the same units back', async () => {
  const v = await send('/api/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'UPS-3K', qty: 2 }] }, SAL)
  assert.equal(v.statusCode, 200, v.body); inv = v.json().id
  const d = await send(`/api/sales-invoices/${inv}/deliver`, {}, OWN)
  assert.equal(d.statusCode, 200, d.body)
  let s = await serials()
  const sold = s.filter(x => x.status === 'out')
  assert.deepEqual(sold.map(x => x.serial.slice(-1)), ['1', '2'])
  assert.ok(sold.every(x => x.outKind === 'issue' && x.partyId === 'c5' && x.party && x.outDoc.startsWith('DN')))
  // look up by customer name
  const byName = ((await get(`/api/serials?q=${encodeURIComponent(sold[0]!.party.slice(0, 5))}`, OWN)).json() as { rows: Row[] }).rows
  assert.ok(byName.some(x => x.serial === sold[0]!.serial))
  const cn = await send(`/api/sales-invoices/${inv}/credit-note`, { reason: 'Unit returned unopened', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }, FIN)
  assert.equal(cn.statusCode, 200, cn.body)
  s = await serials()
  // the last unit that customer had is the one back on the shelf
  assert.equal(s.find(x => x.serial.endsWith('2'))!.status, 'in_stock')
  assert.equal(s.find(x => x.serial.endsWith('2'))!.partyId, null)
  assert.equal(s.find(x => x.serial.endsWith('1'))!.status, 'out')
  assert.equal(s.length, 5) // no new numbers for a returned unit
})

test('a transfer holds its units in transit, then the receiving store has them; Sharjah sees only its own', async () => {
  const t = (await send('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'UPS-3K', qty: 2 }] }, OWN)).json()
  assert.equal((await send(`/api/transfers/${t.id}/dispatch`, {}, OWN)).statusCode, 200)
  let s = await serials()
  const moving = s.filter(x => x.status === 'in_transit')
  assert.deepEqual(moving.map(x => x.serial.slice(-1)), ['2', '3']) // the returned unit is now the oldest in stock
  assert.ok(moving.every(x => x.wh === null && x.transitDoc === t.id))
  assert.equal((await send(`/api/transfers/${t.id}/receive`, {}, WH)).statusCode, 200)
  s = await serials()
  assert.deepEqual(s.filter(x => x.wh === 'WH-SHJ').map(x => x.serial.slice(-1)), ['2', '3'])
  // the Sharjah storekeeper sees the two units in Sharjah, not Dubai's stock or Dubai's customer
  const mine = await serials(WH)
  assert.deepEqual(mine.map(x => x.serial.slice(-1)), ['2', '3'])
  // a write-off in Sharjah takes a unit out with no customer
  const w = await send('/api/adjustments', { wh: 'WH-SHJ', reason: 'damage', notes: 'Dropped', lines: [{ sku: 'UPS-3K', qty: -1 }] }, WH)
  assert.equal(w.statusCode, 200, w.body)
  const gone = (await serials(WH)).find(x => x.status === 'out')!
  assert.equal(gone.outKind, 'adjust_out'); assert.equal(gone.partyId, null)
})

test('serials need the inventory view permission', async () => {
  // every seeded role can view inventory except none; check the endpoint refuses without a session
  assert.equal((await app.inject({ method: 'GET', url: '/api/serials' })).statusCode, 401)
})
