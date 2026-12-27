import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'

/* "Add supplier" on a submitted request for quotation (client, 26 Dec): more suppliers are asked while quotes come in. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const ask = (cookie: string, wh = 'WH-DXB-MAIN', draft = false) => ok(send('/api/rfqs', { wh, supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 5 }], draft }, cookie))
const add = (id: string, supplierIds: string[], cookie: string) => send(`/api/rfqs/${id}/suppliers`, { supplierIds }, cookie)

test('a third supplier joins an open request, keeps the prices in, quotes lowest and wins the order', async () => {
  const r = await ask(FIN)
  await ok(send(`/api/rfqs/${r.id}/offers`, { supplierId: 's2', sku: 'LED-12', price: '21', leadDays: 4 }, FIN))
  const x = await ok(add(r.id, ['s1', 's1'], FIN))
  assert.deepEqual(x.supplierIds, ['s2', 's3', 's1'])
  assert.equal(Number(x.offers[0].price), 21); assert.equal(x.best, 's2'); assert.equal(x.status, 'Open')
  assert.ok(x.version > r.version)
  await ok(send(`/api/rfqs/${r.id}/offers`, { supplierId: 's1', sku: 'LED-12', price: '18', leadDays: 6 }, FIN))
  const aw = await ok(send(`/api/rfqs/${r.id}/award`, { supplierId: 's1' }, FIN))
  assert.equal(aw.rfq.awardSupplier, 's1'); assert.match(aw.po.docNo, /^PO-/)
  const h = await ok(get(`/api/history/rfq/${r.id}`, FIN))
  assert.ok(JSON.stringify(h).includes('add_supplier'))
  // awarded: no more suppliers
  assert.equal((await add(r.id, ['s4'], FIN)).statusCode, 409)
})

test('refused: already asked, unknown, none, a draft, a cancelled request', async () => {
  const r = await ask(OWN)
  assert.equal((await add(r.id, ['s2'], OWN)).statusCode, 409)
  assert.equal((await add(r.id, ['no-such'], OWN)).statusCode, 404)
  assert.equal((await add(r.id, ['c1'], OWN)).statusCode, 404) // a customer is not a supplier
  assert.equal((await add(r.id, [], OWN)).statusCode, 400)
  await ok(send(`/api/rfqs/${r.id}/cancel`, {}, OWN))
  assert.equal((await add(r.id, ['s1'], OWN)).statusCode, 409)
  assert.equal((await add((await ask(OWN, 'WH-DXB-MAIN', true)).id, ['s1'], OWN)).statusCode, 409)
})

test('two buyers adding at once both keep their supplier', async () => {
  const r = await ask(OWN)
  const both = await Promise.all([add(r.id, ['s1'], OWN), add(r.id, ['s4'], FIN)])
  assert.deepEqual(both.map(x => x.statusCode), [200, 200])
  const now = (await ok(get('/api/rfqs', OWN))).rows.find((q: any) => q.id === r.id)
  assert.deepEqual([...now.supplierIds].sort(), ['s1', 's2', 's3', 's4'])
})

test('roles and branches: Sales and the storekeeper cannot; a Sharjah purchaser only on Sharjah requests', async () => {
  const dxb = await ask(OWN), shj = await ask(OWN, 'WH-SHJ')
  assert.equal((await add(shj.id, ['s1'], WH)).statusCode, 403)
  assert.equal((await add(dxb.id, ['s1'], SAL)).statusCode, 403)
  await ok(send('/api/users', { email: 'buyer@marwacoast.example', name: 'Buyer', roleId: 'purchaser', branches: ['BR-SHJ'], password: PW }, OWN))
  const B0 = await login(app, 'buyer@marwacoast.example')
  await ok(send('/api/auth/change-password', { current: PW, next: 'Copper-meadow-2041' }, B0))
  const B = await login(app, 'buyer@marwacoast.example', 'Copper-meadow-2041')
  assert.equal((await add(dxb.id, ['s1'], B)).statusCode, 404)
  await ok(add(shj.id, ['s1'], B))
})

test('one request is read by its id: by those who see Purchase in its branch; a bill is linked only for Finance', async () => {
  const dxb = await ask(OWN), shj = await ask(OWN, 'WH-SHJ')
  assert.equal((await ok(get(`/api/rfqs/${dxb.id}`, FIN))).docNo, dxb.docNo)
  assert.deepEqual((await ok(get(`/api/rfqs/${shj.id}`, WH))).actions, []) // sees it, no steps
  assert.equal((await get(`/api/rfqs/${dxb.id}`, WH)).statusCode, 404)      // another branch
  assert.equal((await get(`/api/rfqs/${dxb.id}`, SAL)).statusCode, 403)
  assert.equal((await get('/api/rfqs/no-such', OWN)).statusCode, 404)
  await ok(send(`/api/rfqs/${shj.id}/offers`, { supplierId: 's2', sku: 'LED-12', price: '20', leadDays: 1 }, OWN))
  const po = (await ok(send(`/api/rfqs/${shj.id}/award`, { supplierId: 's2' }, OWN))).po
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, OWN)); await ok(send(`/api/purchase-orders/${po.id}/receive`, {}, OWN))
  await ok(send('/api/purchase-bills', { supplierId: 's2', supplierInvoiceNo: 'RFQ-LINK-1', poId: po.id, lines: [{ poLineNo: 1, qty: 5 }] }, FIN))
  const bill = async (c: string) => (await ok(get(`/api/related/rfq/${shj.id}`, c))).rows.find((r: any) => r.type === 'bill')
  assert.equal((await bill(FIN)).open, true); assert.equal((await bill(WH)).open, false)
})
