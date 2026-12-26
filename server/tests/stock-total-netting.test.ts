import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { withCompany } from '../src/db.js'
import { runTool } from '../src/ask.js'
import type { Principal } from '../src/access.js'
import { setup, login } from './helpers.js'

/* Client, 26 Dec: an item's total is on hand less committed over its warehouses, everywhere it is shown. PART1: Dubai Main has 10
   and an order for 30, Al Quoz has 20 free, so nothing is available in total; each warehouse keeps its own figures. Item search,
   the item card, the Stock availability report and Ask must all say what the item page says. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, db, owner, teardown } = await setup())
  ;[OWN, FIN, WH, SAL] = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string]
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = async (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => { const x = await app.inject({ method, url, payload, headers: { cookie } }); assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const MAIN = 'WH-DXB-MAIN', AQZ = 'WH-DXB-AQZ', SHJ = 'WH-SHJ'
const n = String(Date.now()).slice(-5), PART = `PART${n}`, BARE = `BARE${n}`
const sell = async (sku: string, wh: string, qty: number) => { const o = await req('POST', '/api/sales-orders', OWN, { customerId: 'c2', wh, lines: [{ sku, qty, unitPrice: '50' }] }); await req('POST', `/api/sales-orders/${o.id}/confirm`, OWN, {}); return o }
const found = async (cookie: string, sku: string, wh?: string) => (await req('GET', `/api/item-search?s=${encodeURIComponent(JSON.stringify({ q: sku, ctx: 'sell', wh }))}`, cookie)).items.find((i: R) => i.sku === sku)
const row = async (cookie: string, sku: string, more = '') => (await req('GET', `/api/reports/catalogue?report=stock&by=item${more}`, cookie)).items.find((i: R) => i.sku === sku)
const figs = (r: R) => [r.onHand, r.committed, r.available].map(Number)

test('setup: PART1 as the client has it, and an item sold where it was never stocked', async () => {
  await req('POST', '/api/items', OWN, { sku: PART, name: `Part one ${n}`, uom: 'PCS', salePrice: '50', stdCost: '20', reorderLevel: '5', openingStock: { qty: '30', unitCost: '20', stores: [{ wh: MAIN, qty: '10' }, { wh: AQZ, qty: '20' }] } })
  await req('POST', '/api/items', OWN, { sku: BARE, name: `Bare part ${n}`, uom: 'PCS', salePrice: '50', stdCost: '20', openingStock: { qty: '9', unitCost: '20', stores: [{ wh: SHJ, qty: '9' }] } })
  await sell(PART, MAIN, 30); await sell(BARE, MAIN, 4)
})

test('item search: nothing available in total, each store as it is; one store alone is that store', async () => {
  for (const who of [OWN, FIN, SAL]) {
    const it = await found(who, PART)
    assert.equal(it.available, 0); assert.deepEqual(it.byWh.map((w: R) => [w.wh, w.qty]), [[AQZ, 20]])
  }
  assert.equal((await found(OWN, PART, AQZ)).available, 20); assert.equal((await found(OWN, PART, MAIN)).available, 0)
  // 9 in Sharjah less the 4 Dubai waits for; Sharjah alone has its 9, Dubai alone none
  assert.equal((await found(OWN, BARE)).available, 5); assert.equal((await found(WH, BARE)).available, 9); assert.equal((await found(SAL, BARE)).available, 0)
})

test('item card: the same total, and the buying suggestion counts what orders wait for', async () => {
  const s = await req('GET', `/api/item-insight?sku=${PART}&mode=sales`, OWN), b = await req('GET', `/api/item-insight?sku=${PART}&mode=purchase`, OWN)
  assert.equal(Number(s.available), 0); assert.equal(Number(b.available), 0)
  assert.equal(b.suggestQty, 5, 'to the reorder level of 5 from nothing free')
})

test('Stock availability: on hand less committed is available, below reorder agrees, and the warehouses keep their own figures', async () => {
  const r = await row(OWN, PART)
  assert.deepEqual(figs(r), [30, 30, 0]); assert.equal(r.belowReorder, true)
  assert.deepEqual(figs(await row(OWN, PART, `&wh=${AQZ}`)), [20, 0, 20]); assert.deepEqual(figs(await row(OWN, PART, `&wh=${MAIN}`)), [10, 30, 0])
  const whs = (await req('GET', `/api/reports/catalogue/item?sku=${PART}`, OWN)).stock
  assert.deepEqual(Object.fromEntries(whs.map((w: R) => [w.wh, figs(w)])), { [MAIN]: [10, 30, 0], [AQZ]: [20, 0, 20] })
  // sold where none is stocked: still a row for sales in Dubai, and a warehouse line of its own
  assert.deepEqual(figs(await row(SAL, BARE)), [0, 4, 0]); assert.deepEqual(figs(await row(WH, BARE)), [9, 0, 9]); assert.deepEqual(figs(await row(OWN, BARE)), [9, 4, 5])
})

test('every screen agrees with Item Stock Status, item by item', async () => {
  for (const who of [OWN, WH, SAL]) {
    const by = new Map<string, { on: number; com: number }>()
    for (const r of (await req('GET', '/api/stock-status', who)).rows) { const x = by.get(r.sku) ?? { on: 0, com: 0 }; by.set(r.sku, { on: x.on + Number(r.onHand), com: x.com + Number(r.committed) }) }
    const items = (await req('GET', '/api/reports/catalogue?report=stock&by=item', who)).items as R[]
    assert.ok(items.length > 3)
    for (const i of items) { const x = by.get(i.sku) ?? { on: 0, com: 0 }; assert.deepEqual(figs(i), [x.on, x.com, Math.max(0, x.on - x.com)], i.sku) }
  }
})

test('Ask says the same', async () => {
  const co = (await owner.query<{ company_id: string }>('SELECT company_id FROM item WHERE sku=$1', [PART])).rows[0]!.company_id
  const p = { companyId: co, userId: 'u', name: '', email: '', roleId: 'r', branches: 'all', perms: { inventory: ['view'] } } as unknown as Principal
  const r = await withCompany(db, co, tx => runTool(tx, p, 'stock_on_hand', { search: PART, below_reorder_only: true, top: 10 }, 'T1', async () => ({ status: 200, body: {} }), day()))
  assert.deepEqual([r.rows.length, r.rows[0]!.onHand, r.rows[0]!.available], [1, 30, 0])
})
const day = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
