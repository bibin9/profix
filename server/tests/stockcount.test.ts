import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Stock count on the server (functionality list, item 3). */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const onHand = async (sku: string, wh: string) => Number(((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Row[])[0]?.onHand ?? 0)

test('the Sharjah storekeeper counts the Sharjah store: only the differences are posted, at the book quantity of the moment, as one count adjustment', async () => {
  const wh = 'WH-SHJ'
  const skus = ((await get(`/api/stock?wh=${wh}`, OWN)).json() as Row[]).filter(r => Number(r.onHand) >= 3).slice(0, 3).map(r => r.sku as string)
  assert.equal(skus.length, 3, 'needs three items in stock at Sharjah')
  const [a, b, c] = skus as [string, string, string]
  const [qa, qb, qc] = [await onHand(a, wh), await onHand(b, wh), await onHand(c, wh)]
  // a: two missing; b: one found; c: as booked
  const r = await send('/api/stock-counts', { wh, counts: [{ sku: a, qty: qa - 2 }, { sku: b, qty: qb + 1 }, { sku: c, qty: qc }] }, WH)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().differences, 2); assert.equal(r.json().counted, 3); assert.match(r.json().docNo, /^ADJ-/)
  assert.equal(await onHand(a, wh), qa - 2); assert.equal(await onHand(b, wh), qb + 1); assert.equal(await onHand(c, wh), qc)
  const adj = ((await get('/api/adjustments', OWN)).json() as Row[]).find(x => x.docNo === r.json().docNo)!
  assert.equal(adj.reason, 'count')
  assert.deepEqual(adj.lines.map((l: Row) => [l.sku, Number(l.qty)]).sort(), [[a, -2], [b, 1]].sort())
  // the count shows what the system held and what was counted, not zeros (22 Dec)
  assert.deepEqual(adj.lines.map((l: Row) => [l.sku, Number(l.book), Number(l.counted)]).sort(), [[a, qa, qa - 2], [b, qb, qb + 1]].sort())
  // a later movement does not change what an earlier count shows
  assert.equal((await send('/api/adjustments', { wh, reason: 'found', lines: [{ sku: a, qty: 5, unitCost: 1 }] }, WH)).statusCode, 200)
  const again = ((await get('/api/adjustments', WH)).json() as Row[]).find(x => x.docNo === r.json().docNo)!
  assert.deepEqual(again.lines.filter((l: Row) => l.sku === a).map((l: Row) => [Number(l.book), Number(l.counted)]), [[qa, qa - 2]])
  // nothing different: nothing posted
  const same = await send('/api/stock-counts', { wh, counts: [{ sku: c, qty: qc }] }, WH)
  assert.equal(same.statusCode, 200); assert.equal(same.json().differences, 0); assert.equal(same.json().docNo, null)
  // an empty shelf is a real count
  const zero = await send('/api/stock-counts', { wh, counts: [{ sku: c, qty: 0 }] }, WH)
  assert.equal(zero.statusCode, 200, zero.body); assert.equal(await onHand(c, wh), 0)
})

test('a stock count is refused for another branch\'s store, for sales and finance, with a negative or duplicate count', async () => {
  assert.equal((await send('/api/stock-counts', { wh: 'WH-DXB-MAIN', counts: [{ sku: 'LED-12', qty: 1 }] }, WH)).statusCode, 403)
  assert.equal((await send('/api/stock-counts', { wh: 'WH-SHJ', counts: [{ sku: 'LED-12', qty: 1 }] }, SAL)).statusCode, 403)
  assert.equal((await send('/api/stock-counts', { wh: 'WH-SHJ', counts: [{ sku: 'LED-12', qty: 1 }] }, FIN)).statusCode, 403)
  assert.equal((await send('/api/stock-counts', { wh: 'WH-SHJ', counts: [{ sku: 'LED-12', qty: -1 }] }, WH)).statusCode, 400)
  assert.equal((await send('/api/stock-counts', { wh: 'WH-SHJ', counts: [{ sku: 'LED-12', qty: 1 }, { sku: 'led-12', qty: 2 }] }, WH)).statusCode, 400)
  assert.equal((await send('/api/stock-counts', { wh: 'WH-SHJ', counts: [] }, WH)).statusCode, 400)
})
