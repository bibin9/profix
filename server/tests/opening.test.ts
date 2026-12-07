import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const onHand = async (sku: string) => Object.fromEntries(((await get(`/api/stock?sku=${sku}`, OWN)).json() as Row[]).map(r => [r.wh, Number(r.onHand)]))
const bal = async (code: string) => {
  const r = (await get('/api/trial-balance', FIN)).json().rows.find((x: Row) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}

test('a new item with one opening total, split across stores in the popup', async () => {
  const opening0 = await bal('3100')
  const r = await send('POST', '/api/items', { name: 'Cable Gland 20mm', uom: 'PCS', category: 'Accessories', salePrice: '3',
    openingStock: { qty: 1000, unitCost: '1.20', stores: [{ wh: 'WH-DXB-MAIN', qty: 600 }, { wh: 'WH-SHJ', qty: 250 }, { wh: 'WH-AUH-MUS', qty: 150 }] } }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().openingStock.length, 3); assert.match(r.json().openingStock[0].docNo, /^OPN-/)
  assert.deepEqual(await onHand(r.json().sku), { 'WH-AUH-MUS': 150, 'WH-DXB-MAIN': 600, 'WH-SHJ': 250 })
  assert.equal(Math.round((await bal('3100') - opening0) * 100) / 100, -1200) // Cr Opening Balance Equity 1,000 × 1.20
})

test('the split must add up to the total; with several stores a store must be chosen; one store needs no split', async () => {
  const bad = await send('POST', '/api/items', { name: 'Gland 25mm', uom: 'PCS', openingStock: { qty: 100, unitCost: '1.5', stores: [{ wh: 'WH-DXB-MAIN', qty: 60 }] } }, OWN)
  assert.equal(bad.statusCode, 400); assert.match(bad.json().message, /add up to 60, but the opening quantity is 100/)
  assert.equal((await get('/api/items?q=Gland 25mm', OWN)).json().total, 0) // the item was not created either
  const many = await send('POST', '/api/items', { name: 'Gland 25mm', uom: 'PCS', openingStock: { qty: 100, unitCost: '1.5' } }, OWN)
  assert.equal(many.statusCode, 400); assert.match(many.json().message, /Choose the store/)
  // The Sharjah supervisor has one store: the whole total goes there.
  const one = await send('POST', '/api/items', { name: 'Gland 32mm', uom: 'PCS', openingStock: { qty: 40, unitCost: '2' } }, WH)
  assert.equal(one.statusCode, 200, one.body)
  assert.deepEqual(await onHand(one.json().sku), { 'WH-SHJ': 40 })
  // He cannot put opening stock into another branch's store.
  assert.equal((await send('POST', `/api/items/${one.json().sku}/opening-stock`, { qty: 5, unitCost: '2', stores: [{ wh: 'WH-DXB-MAIN', qty: 5 }] }, WH)).statusCode, 403)
})

test('opening stock for an existing item; roles without stock posting are refused; whole units only', async () => {
  const r = await send('POST', '/api/items/LED-24/opening-stock', { qty: 1, unitCost: '1' }, OWN)
  assert.equal(r.statusCode, 404)
  assert.equal((await send('POST', '/api/items/LED-12/opening-stock', { qty: 10, unitCost: '22', stores: [{ wh: 'WH-AUH-MUS', qty: 10 }] }, SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/items/LED-12/opening-stock', { qty: 10, unitCost: '22', stores: [{ wh: 'WH-AUH-MUS', qty: 10 }] }, FIN)).statusCode, 403)
  assert.equal((await send('POST', '/api/items/LED-12/opening-stock', { qty: 2.5, unitCost: '22', stores: [{ wh: 'WH-AUH-MUS', qty: 2.5 }] }, OWN)).statusCode, 400)
  const before = (await onHand('LED-12'))['WH-AUH-MUS']!
  const ok = await send('POST', '/api/items/LED-12/opening-stock', { qty: 10, unitCost: '22', stores: [{ wh: 'WH-AUH-MUS', qty: 10 }] }, OWN)
  assert.equal(ok.statusCode, 200, ok.body)
  assert.equal((await onHand('LED-12'))['WH-AUH-MUS'], before + 10)
})
