import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Paper and board on the server (full test 9 Dec): sample items with opening stock once; a spec on an item adds REAM/PLT packs.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })

test('the sample paper items are added once, kept in sheets, with REAM and PLT packs and opening stock', async () => {
  assert.equal((await send('/api/paper/sample', {}, SAL)).statusCode, 403)
  const r = await send('/api/paper/sample', {}, OWN); assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().added.length, 4)
  assert.equal((await send('/api/paper/sample', {}, OWN)).statusCode, 409)
  const it = (await app.inject({ method: 'GET', url: '/api/items/PAP-WF80', headers: { cookie: OWN } })).json()
  assert.equal(it.uom, 'SHT'); assert.equal(it.paper.gsm, 80); assert.equal(it.sellUom, 'REAM')
  assert.deepEqual(it.units.map((u: { uom: string; factor: string }) => [u.uom, Number(u.factor)]), [['REAM', 500], ['PLT', 25000]])
  const q = (await owner.query(`SELECT sum(on_hand)::int q FROM stock_balance WHERE company_id='marwa' AND sku='PAP-WF80'`)).rows[0].q
  assert.equal(q, 75000)
})

test('a spec on an existing whole-unit item; refused on a decimal unit or a bad GSM; cleared again', async () => {
  const its = (await app.inject({ method: 'GET', url: '/api/items?limit=200', headers: { cookie: OWN } })).json().rows as { sku: string; uom: string; kind: string }[]
  const pcs = its.find(i => i.uom === 'PCS' && i.kind === 'stock')!.sku
  assert.equal((await send(`/api/items/${pcs}/paper`, { paper: { gsm: 5, widthCm: 70, lengthCm: 100, sheetsPerReam: 500 } }, OWN)).statusCode, 400)
  const ok = await send(`/api/items/${pcs}/paper`, { paper: { gsm: 120, widthCm: 70, lengthCm: 100, sheetsPerReam: 250 } }, OWN); assert.equal(ok.statusCode, 200, ok.body)
  const it = (await app.inject({ method: 'GET', url: `/api/items/${pcs}`, headers: { cookie: OWN } })).json()
  assert.equal(it.paper.sheetsPerReam, 250); assert.ok(it.units.some((u: { uom: string; factor: string }) => u.uom === 'REAM' && Number(u.factor) === 250))
  const mtr = its.find(i => i.uom === 'MTR' || i.uom === 'KG')
  if (mtr) assert.equal((await send(`/api/items/${mtr.sku}/paper`, { paper: { gsm: 80, widthCm: 70, lengthCm: 100, sheetsPerReam: 500 } }, OWN)).statusCode, 400)
  assert.equal((await send(`/api/items/${pcs}/paper`, { paper: null }, OWN)).statusCode, 200)
  assert.equal((await app.inject({ method: 'GET', url: `/api/items/${pcs}`, headers: { cookie: OWN } })).json().paper, null)
})
