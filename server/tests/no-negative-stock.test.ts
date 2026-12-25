import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* 25 Dec: the stock figures people read are never below zero, also when goods are delivered before they are received (allowed
   by the company). The shortage is said on its own and is still bought in full, and the books keep the true quantity.
   Roles: Layla (Owner), Yousuf (Warehouse, Sharjah), Aisha (Sales, Dubai and Abu Dhabi). */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const MAIN = 'WH-DXB-MAIN', AUH = 'WH-AUH-MUS', SKU = 'NG-LAMP'
const n = Number
const get = async (url: string, cookie = OWN) => { const r = await app.inject({ method: 'GET', url, headers: { cookie } }); assert.equal(r.statusCode, 200, r.body); return r.json() }
const send = async (url: string, payload: object, method: 'POST' | 'PUT' = 'POST') => { const r = await app.inject({ method, url, payload, headers: { cookie: OWN } }); assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const publish = async (rules: object) => { await send('/api/process/templates/pt-sales/draft', { definition: { rules } }, 'PUT'); await send('/api/process/templates/pt-sales/publish', { note: '25 Dec' }) }
/** Every key named like a stock figure, anywhere in an answer, that is below zero. */
const below = (x: unknown, at = ''): string[] => Array.isArray(x) ? x.flatMap((v, i) => below(v, `${at}[${i}]`))
  : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => /^(onHand|available|committed|reserved|backOrder|inTransit\w*|onOrder|inbound|stock|free|qty|coverDays|ahead)$/.test(k) && v !== null && typeof v !== 'object' && n(v) < 0 ? [`${at}.${k}=${v}`] : below(v, `${at}.${k}`)) : []

before(async () => {
  ({ app, owner, teardown } = await setup())
  ;[OWN, WH, SAL] = await Promise.all(['layla', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  await get('/api/process/setup')
  await send('/api/items', { brand: 'Generic', sku: SKU, name: 'Lamp out before in', uom: 'PCS', kind: 'stock', salePrice: '50', reorderLevel: '5' })
  await send('/api/adjustments', { wh: MAIN, reason: 'found', lines: [{ sku: SKU, qty: 4, unitCost: '20' }] })
  await send('/api/adjustments', { wh: AUH, reason: 'found', lines: [{ sku: SKU, qty: 3, unitCost: '20' }] })
  await publish({ deliverNoStock: true })
  const o = await send('/api/sales-orders', { customerId: 'c5', wh: MAIN, lines: [{ sku: SKU, qty: 10 }] })
  await send(`/api/sales-orders/${o.id}/confirm`, {})
  await send(`/api/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 10 }] })
})
after(async () => teardown?.())

test('six delivered before receipt: 0 on hand and 0 available, with the 6 said beside it', async () => {
  assert.equal(n((await owner.query(`SELECT on_hand FROM stock_balance WHERE company_id='marwa' AND sku=$1 AND wh=$2`, [SKU, MAIN])).rows[0].on_hand), -6, 'the ledger keeps the true figure')
  for (const [who, cookie] of [['Owner', OWN], ['Sales', SAL]] as const) {
    const r = ((await get(`/api/stock-status?sku=${SKU}`, cookie)).rows as Row[]).find(x => x.wh === MAIN)!
    assert.deepEqual([n(r.onHand), n(r.ahead), n(r.available)], [0, 6, 0], who)
    // Abu Dhabi's 3 are free whatever Dubai is short of
    assert.equal(n((await get(`/api/item-insight?sku=${SKU}&mode=sales`, cookie)).available), 3, who)
  }
  const low = ((await get('/api/low-stock')) as Row[]).find(x => x.sku === SKU && x.wh === MAIN)!
  assert.equal(n(low.available), 0); assert.equal(n(low.suggestedQty), 20, 'twice the reorder level of 5 and the 6 that are short, in tens')
  const buy = await get(`/api/item-insight?sku=${SKU}&mode=purchase`)
  assert.ok(n(buy.suggestQty) >= 8, `the shortage is bought too: ${buy.suggestQty}`); assert.doesNotMatch(buy.qtyReason, /-\d/)
})

test('no answer the stock screens read has a stock figure below zero, for any role', async () => {
  const urls = [`/api/stock-status`, '/api/low-stock', `/api/item-insight?sku=${SKU}&mode=sales`, `/api/item-insight?sku=${SKU}&mode=purchase`, '/api/item-search?s=' + encodeURIComponent(JSON.stringify({ q: SKU, ctx: 'sell' }))]
  for (const [who, cookie] of [['Owner', OWN], ['Warehouse', WH], ['Sales', SAL]] as const) for (const u of urls) {
    const r = await app.inject({ method: 'GET', url: u, headers: { cookie } })
    if (r.statusCode === 403) continue // the role does not see that screen
    assert.equal(r.statusCode, 200, `${who} ${u}: ${r.body}`)
    assert.deepEqual(below(r.json()), [], `${who} ${u}`)
  }
  assert.deepEqual(((await get('/api/stock')) as Row[]).filter(r => n(r.available) < 0), [])
})

test('the value of the stock still equals Inventory in the books, and the receipt settles the 6', async () => {
  const sound = async () => {
    const gl = n((await owner.query(`SELECT coalesce(sum(debit - credit),0) AS b FROM journal_line WHERE company_id='marwa' AND account='1300'`)).rows[0].b)
    const value = ((await get('/api/stock')) as Row[]).reduce((s, r) => s + n(r.value), 0)
    assert.ok(Math.abs(gl - value) < 0.1, `Inventory ${gl} and stock ${value}`)
  }
  await sound()
  const p = await send('/api/purchase-orders', { supplierId: 's2', wh: MAIN, lines: [{ sku: SKU, qty: 10, unitPrice: '25' }] })
  await send(`/api/purchase-orders/${p.id}/confirm`, {}); await send(`/api/purchase-orders/${p.id}/receive`, {})
  const r = ((await get(`/api/stock-status?sku=${SKU}`)).rows as Row[]).find(x => x.wh === MAIN)!
  assert.deepEqual([n(r.onHand), n(r.ahead), n(r.available)], [4, 0, 4])
  await sound()
})
