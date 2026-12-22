import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 22 Dec: a fixed price for a whole customer group, for a period. One price per group, item and unit on any date; a member's
   own price may run at the same time; shown on the member's prices; history, alert, import, who may set it, and the group's delete. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', G = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  G = (await ok(req('POST', '/api/customer-groups', SAL, { name: 'Schools', customerIds: ['c1', 'c2'] }))).id
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const code = async (r: ReturnType<typeof req>) => (await r).statusCode
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
const sku = 'LED-12'
let p: R

test('Sales sets a price for a group; it is listed for the group and on each member, not on others', async () => {
  p = await ok(req('POST', '/api/customer-prices', SAL, { customerGroupId: G, sku, price: '35', validFrom: day(-1), validTo: day(5) }))
  assert.deepEqual([p.customerGroupId, p.customerId, p.customerName, p.price], [G, '', 'Schools', '35.0000'])
  for (const [c, n] of [['c1', 1], ['c2', 1], ['c3', 0]] as const) assert.equal((await ok(req('GET', `/api/customer-prices?customerId=${c}&sku=${sku}`, WH))).length, n, c)
})
test('for a customer or a group, never both or neither; an unknown group is refused; below cost too', async () => {
  const b = { sku, price: '35', validFrom: day(0) }
  assert.equal(await code(req('POST', '/api/customer-prices', OWN, b)), 400)
  assert.equal(await code(req('POST', '/api/customer-prices', OWN, { ...b, customerId: 'c3', customerGroupId: G })), 400)
  assert.equal(await code(req('POST', '/api/customer-prices', OWN, { ...b, customerGroupId: 'nope' })), 404)
  assert.equal(await code(req('POST', '/api/customer-prices', OWN, { ...b, customerGroupId: G, validFrom: day(30), price: '0.01' })), 400)
})
test('one price for the group on any date; a member may have their own for the same dates', async () => {
  const clash = await req('POST', '/api/customer-prices', FIN, { customerGroupId: G, sku, price: '34', validFrom: day(5) })
  assert.equal(clash.statusCode, 409); assert.match(clash.json().message, /^Schools already has a price for LED-12/)
  await ok(req('POST', '/api/customer-prices', FIN, { customerId: 'c1', sku, price: '33', validFrom: day(-1), validTo: day(60) }))
  const ch = await ok(req('PUT', `/api/customer-prices/${p.id}`, FIN, { price: '34.5', version: p.version }))
  assert.deepEqual([ch.price, ch.customerGroupId], ['34.5000', G])
  assert.deepEqual(((await ok(req('GET', `/api/customer-prices/${p.id}/history`, SAL))) as unknown as R[]).map(h => h.action), ['changed', 'set'])
  p = ch
})
test('the warehouse sees it and cannot set it; HR does not see it', async () => {
  assert.equal(await code(req('POST', '/api/customer-prices', WH, { customerGroupId: G, sku, price: '35', validFrom: day(40) })), 403)
  assert.equal(await code(req('GET', '/api/customer-prices', HR)), 403)
})
test('ending within 7 days it is in the alerts by the group\'s name; a following group price takes over', async () => {
  const rows = async () => ((await ok(req('GET', '/api/smart-alerts?rule=customerPrices', SAL))).alerts.find((x: R) => x.id === 'customerPrices')?.rows ?? []) as R[]
  assert.match((await rows()).find(r => r.key === p.id)!.label, /^Schools · LED-12/)
  const next = await ok(req('POST', '/api/customer-prices', OWN, { customerGroupId: G, sku, price: '36', validFrom: day(6) }))
  assert.equal((await rows()).some(r => r.key === p.id), false)
  await ok(req('DELETE', `/api/customer-prices/${next.id}`, OWN))
})
test('import: a group by its name; a row with both, neither or an unknown group is named and nothing is saved', async () => {
  const base = { sku: 'LED-18', price: '46', validFrom: '2027-03-01' }
  const bad = await ok(req('POST', '/api/customer-prices/import', FIN, { rows: [{ ...base, customerGroup: 'schools' }, { ...base, customer: 'C-001', customerGroup: 'Schools' }, base, { ...base, customerGroup: 'Nobody' }] }))
  assert.deepEqual([bad.ok, bad.saved, bad.errors.map((e: R) => e.row)], [false, 0, [3, 4, 5]])
  const good = await ok(req('POST', '/api/customer-prices/import', FIN, { rows: [{ ...base, customerGroup: 'schools' }, { ...base, customer: 'C-001' }] }))
  assert.deepEqual([good.ok, good.saved], [true, 2])
})
test('an empty group is deleted with its prices; customers\' own prices stay', async () => {
  const g = ((await ok(req('GET', '/api/customer-groups', OWN))) as unknown as R[]).find(x => x.id === G)!
  await ok(req('PUT', `/api/customer-groups/${G}`, OWN, { name: g.name, customerIds: [], version: g.version }))
  await ok(req('DELETE', `/api/records/customer_group/${G}`, SAL))
  const left = (await ok(req('GET', '/api/customer-prices', OWN))) as unknown as R[]
  assert.equal(left.some(x => x.customerGroupId), false)
  assert.equal(left.filter(x => x.customerId === 'c1').length, 2)
})
