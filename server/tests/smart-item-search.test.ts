import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { correctWith, typoDistance } from '../src/itemSearch.js'

/* Smart item search (21 Dec, "make it very easy for users to find the items"): a typing mistake is corrected when nothing
   matches as typed, the items used most come first among equally good matches, and each stock item lists what every store
   the user works in holds (a Sharjah storekeeper sees Sharjah only). Pasted rows are never guessed at. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const find = (cookie: string, body: object) => ok(req('GET', `/api/item-search?s=${encodeURIComponent(JSON.stringify({ ctx: 'sell', ...body }))}`, cookie))
const skus = (r: any) => r.items.map((i: any) => i.sku)

test('typing mistakes: a swap, a missing or an extra letter; numbers and short words are never guessed', () => {
  assert.equal(typoDistance('halgoen', 'halogen', 2), 1)
  assert.equal(typoDistance('flodlihgt', 'floodlight', 2), 2)
  assert.equal(typoDistance('cable', 'table', 1), 1)
  assert.ok(typoDistance('panel', 'stapler', 2) > 2)
  const vocab = new Map([['halogen', 3], ['floodlight', 2], ['cable', 9], ['table', 1], ['led-12', 1]])
  assert.equal(correctWith(['halgoen', 'floodlight'], vocab), 'halogen floodlight')
  assert.equal(correctWith(['cabel'], vocab), 'cable', 'the more used word wins a tie')
  assert.equal(correctWith(['floodlight'], vocab), null, 'nothing to correct')
  assert.equal(correctWith(['led-13'], vocab), null, 'a code with a number is never guessed')
  assert.equal(correctWith(['xq'], vocab), null)
  assert.equal(correctWith(['zzzzqqq'], vocab), null, 'nothing close')
})

test('a search with a typing mistake finds the item and says what it searched; one that matches as typed is unchanged', async () => {
  const n = Date.now() % 100000
  await ok(req('POST', '/api/items', OWN, { sku: `SS-HAL-${n}`, name: `Halogen Floodlight Quartzite ${n}`, uom: 'PCS', brand: 'Philips', salePrice: '55' }))
  const r = await find(SAL, { q: 'quartzte floodlight', limit: 10 })
  assert.ok(skus(r).includes(`SS-HAL-${n}`), JSON.stringify(r))
  assert.equal(r.correctedQ, 'quartzite floodlight')
  const exact = await find(SAL, { q: 'quartzite floodlight', limit: 10 })
  assert.ok(skus(exact).includes(`SS-HAL-${n}`))
  assert.equal(exact.correctedQ, undefined)
  const none = await find(SAL, { q: 'qqqzzzxx', limit: 10 })
  assert.equal(none.total, 0); assert.equal(none.correctedQ, undefined)
  // pasted rows are matched as typed: a mistake is listed, never put in the basket as a guess
  const m = await ok(req('POST', '/api/item-search/match', SAL, { ctx: 'sell', rows: [{ code: 'quartzte floodlight', qty: 2 }] }))
  assert.equal(m.rows[0].status, 'notFound')
})

test('the most used item comes first among equal matches; each store the user works in is listed with its stock', async () => {
  const n = Date.now() % 100000
  const a = `SSR-A-${n}`, b = `SSR-B-${n}`
  await ok(req('POST', '/api/items', OWN, { sku: a, name: `Rankcheck Alpha Socket ${n}`, uom: 'PCS', brand: 'MK', salePrice: '9' }))
  await ok(req('POST', '/api/items', OWN, { sku: b, name: `Rankcheck Beta Socket ${n}`, uom: 'PCS', brand: 'MK', salePrice: '9' }))
  const before = await find(OWN, { q: `rankcheck ${n}`, ctx: 'stock', limit: 10 })
  assert.deepEqual(skus(before), [a, b], 'by name while neither is used')
  for (const wh of ['WH-SHJ', 'WH-DXB-MAIN', 'WH-SHJ']) await ok(req('POST', '/api/adjustments', OWN, { wh, reason: 'found', lines: [{ sku: b, qty: 5, unitCost: 4 }] }))
  const after = await find(OWN, { q: `rankcheck ${n}`, ctx: 'stock', limit: 10 })
  assert.deepEqual(skus(after), [b, a], 'Beta moved three times: first')
  const beta = after.items[0]
  assert.equal(beta.usedTimes, 3)
  assert.deepEqual(beta.byWh.map((w: any) => [w.wh, w.qty]).sort(), [['WH-DXB-MAIN', 5], ['WH-SHJ', 10]])
  assert.equal(beta.available, 15)
  // the Sharjah storekeeper sees Sharjah only
  const shj = await find(WH, { q: `rankcheck ${n}`, ctx: 'stock', limit: 10 })
  const bs = shj.items.find((i: any) => i.sku === b)
  assert.deepEqual(bs.byWh.map((w: any) => w.wh), ['WH-SHJ'])
  assert.equal(bs.available, 10)
  // a service has no stores
  await ok(req('POST', '/api/items', OWN, { sku: `SSR-S-${n}`, name: `Rankcheck Fitting Service ${n}`, uom: 'PCS', kind: 'service' }))
  const svc = (await find(SAL, { q: `rankcheck fitting ${n}`, limit: 5 })).items[0]
  assert.equal(svc.byWh, null)
})
