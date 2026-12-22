import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 22 Dec: customer groups for pricing. A group's name, discount and price list, the customers in it (one group each, moved
   when chosen for another), who may set and see them, the customer form, the price list kept while a group uses it,
   the suggested rate, and deleting an empty group. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const code = async (r: ReturnType<typeof req>) => (await r).statusCode
const cust = (id: string) => ok(req('GET', `/api/customers/${id}`, OWN))
const group = async (id: string) => (await ok(req('GET', '/api/customer-groups', OWN)) as unknown as R[]).find(g => g.id === id)!
let list = '', a = '', b = ''

test('sales staff make a group with a discount, a price list and several customers; a name is used once', async () => {
  list = (await ok(req('POST', '/api/price-lists', SAL, { name: 'Schools list', pct: '-3' }))).id
  const g = await ok(req('POST', '/api/customer-groups', SAL, { name: 'Schools', discount: '4.5', priceListId: list, customerIds: ['c1', 'c2', 'c2'] }))
  a = g.id
  assert.equal(g.customers, 2)
  assert.deepEqual([(await cust('c1')).customerGroupId, (await cust('c2')).customerGroupId, (await cust('c3')).customerGroupId], [a, a, null])
  assert.deepEqual([(await group(a)).discount, (await group(a)).priceListId], ['4.50', list])
  assert.equal(await code(req('POST', '/api/customer-groups', SAL, { name: 'schools' })), 409)
})

test('refused: no name, a discount outside 0 to 99.99, an unknown price list or customer; nothing is saved', async () => {
  for (const x of [{ name: ' ' }, { name: 'X', discount: '100' }, { name: 'X', discount: '-1' }, { name: 'X', discount: 'abc' }, { name: 'X', priceListId: 'nope' }, { name: 'X', customerIds: ['c3', 'nope'] }, { name: 'X', customerIds: ['s1'] }])
    assert.equal(await code(req('POST', '/api/customer-groups', OWN, x)), 400, JSON.stringify(x))
  assert.equal((await ok(req('GET', '/api/customer-groups', OWN)) as unknown as R[]).length, 1)
  assert.equal((await cust('c3')).customerGroupId, null)
})

test('who: Owner and Sales set groups; Finance and the warehouse see them only; HR does not see them', async () => {
  for (const c of [FIN, WH]) {
    assert.equal(await code(req('GET', '/api/customer-groups', c)), 200)
    assert.equal(await code(req('POST', '/api/customer-groups', c, { name: 'Y' })), 403)
    assert.equal(await code(req('PUT', `/api/customer-groups/${a}`, c, { name: 'Y', version: 1 })), 403)
  }
  assert.equal(await code(req('GET', '/api/customer-groups', HR)), 403)
})

test('a customer chosen for a second group moves there; one left out leaves; an old copy of the group or the customer is refused', async () => {
  const c2 = await cust('c2')
  b = (await ok(req('POST', '/api/customer-groups', OWN, { name: 'Hotels', discount: 2, customerIds: ['c2', 'c3'] }))).id
  assert.deepEqual([(await cust('c1')).customerGroupId, (await cust('c2')).customerGroupId], [a, b])
  assert.equal(await code(req('PUT', '/api/customers/c2', OWN, { ...c2, creditLimit: String(c2.creditLimit) })), 409)
  await ok(req('PUT', `/api/customer-groups/${b}`, OWN, { name: 'Hotels and cafes', discount: '3', customerIds: ['c3'], version: 1 }))
  assert.deepEqual([(await cust('c2')).customerGroupId, (await cust('c3')).customerGroupId, (await group(b)).name], [null, b, 'Hotels and cafes'])
  assert.equal(await code(req('PUT', `/api/customer-groups/${b}`, OWN, { name: 'Late', version: 1 })), 409)
  // customers left out of the request: they stay
  await ok(req('PUT', `/api/customer-groups/${b}`, OWN, { name: 'Hotels', discount: '3', version: 2 }))
  assert.equal((await cust('c3')).customerGroupId, b)
})

test('the suggested rate takes the group\'s price list, and the customer\'s own list before it', async () => {
  const sku = 'LED-12'
  const at = (await ok(req('GET', '/api/price-lists', OWN)) as unknown as R[]).find(l => l.id === list)!.prices[sku]
  const before = (await cust('c1')).priceListId
  await ok(req('PUT', '/api/customers/c1/price-list', OWN, { priceListId: null }))
  const s = await ok(req('GET', `/api/item-insight?sku=${sku}&mode=sales&party=c1`, OWN))
  assert.equal(Number(s.suggestedRate), Number(at)); assert.match(s.rateReason, /group Schools, Schools list/)
  const own = (await ok(req('POST', '/api/price-lists', OWN, { name: 'c1 own', pct: '-1' }))).id
  await ok(req('PUT', '/api/customers/c1/price-list', OWN, { priceListId: own }))
  assert.match((await ok(req('GET', `/api/item-insight?sku=${sku}&mode=sales&party=c1`, OWN))).rateReason, /^The customer's price list, c1 own/)
  await ok(req('PUT', '/api/customers/c1/price-list', OWN, { priceListId: before }))
})

test('a price list a group buys on cannot be switched off or deleted; a group with customers cannot be deleted, an empty one can', async () => {
  const off = await req('PUT', `/api/price-lists/${list}`, OWN, { name: 'Schools list', active: false, version: 1 })
  assert.equal(off.statusCode, 409); assert.match(off.json().message, /Schools/)
  assert.equal((await ok(req('GET', `/api/records/price_list/${list}/dependents`, OWN))).deletable, false)
  assert.equal((await ok(req('GET', `/api/records/customer_group/${b}/dependents`, OWN))).deletable, false)
  await ok(req('PUT', `/api/customer-groups/${b}`, OWN, { name: 'Hotels', discount: '3', customerIds: [], version: 3 }))
  assert.equal((await ok(req('GET', `/api/records/customer_group/${b}/dependents`, OWN))).deletable, true)
  await ok(req('DELETE', `/api/records/customer_group/${b}`, SAL))
  assert.equal(await group(b), undefined)
})
