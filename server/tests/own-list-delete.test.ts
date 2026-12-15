import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 15 Dec: Settings › Your Own Lists. A list of your own, and each of its values, can be deleted while no item, customer or
   supplier holds it (a value is kept on them in attrs, not in a column of the list's name). Its values go with the list. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('a value held by an item or a customer cannot be deleted; an unused one can, also on a switched-off list', async () => {
  await ok(req('POST', '/api/list-defs', OWN, { label: 'Warranty', appliesTo: ['item', 'customer'] }))
  await ok(req('POST', '/api/lists/u_warranty', OWN, { name: '1 year' }))
  await ok(req('POST', '/api/lists/u_warranty', OWN, { name: '2 years' }))
  await ok(req('POST', '/api/lists/u_warranty', OWN, { name: '5 years' }))
  await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'WD-1', name: 'Floodlight 200W', uom: 'PCS', attrs: { u_warranty: '2 years' } }))
  await ok(req('POST', '/api/customers', OWN, { name: 'Warranty Customer LLC', attrs: { u_warranty: '5 years' } }))

  const used = await ok(req('GET', '/api/records/list:u_warranty/2%20years/dependents', OWN))
  assert.equal(used.deletable, false)
  assert.ok(used.blockers.some((b: { label: string; no: string }) => b.label === 'Item' && b.no === 'WD-1'), JSON.stringify(used))
  assert.equal((await req('DELETE', '/api/records/list:u_warranty/2%20years', OWN)).statusCode, 409)
  const cust = await ok(req('GET', '/api/records/list:u_warranty/5%20years/dependents', OWN))
  assert.ok(cust.blockers.some((b: { label: string; no: string }) => b.label === 'Customer' && b.no === 'Warranty Customer LLC'), JSON.stringify(cust))

  // switch the list off: its unused value can still be deleted
  const lists = await ok(req('GET', '/api/lists', OWN))
  const d = lists.find((l: { list: string }) => l.list === 'u_warranty')
  await ok(req('PUT', '/api/list-defs/u_warranty', OWN, { label: d.label, appliesTo: d.appliesTo, active: false, version: d.version }))
  const free = await ok(req('GET', '/api/records/list:u_warranty/1%20year/dependents', OWN))
  assert.equal(free.deletable, true)
  await ok(req('DELETE', '/api/records/list:u_warranty/1%20year', OWN))
  const vals = (await ok(req('GET', '/api/list-values', OWN))).filter((v: { list: string }) => v.list === 'u_warranty').map((v: { code: string }) => v.code).sort()
  assert.deepEqual(vals, ['2 years', '5 years'])
})

test('a list: only the owner or admin deletes it, not while a record holds one of its values; its values go with it', async () => {
  // still held by WD-1 and the customer
  for (const c of [FIN, SAL, WH]) {
    const x = await ok(req('GET', '/api/records/listdef/u_warranty/dependents', c))
    assert.equal(x.allowed, false); assert.equal(x.deletable, false)
    assert.equal((await req('DELETE', '/api/records/listdef/u_warranty', c)).statusCode, 403)
  }
  const held = await ok(req('GET', '/api/records/listdef/u_warranty/dependents', OWN))
  assert.equal(held.deletable, false)
  assert.ok(held.blockers.length >= 2, JSON.stringify(held))
  assert.equal((await req('DELETE', '/api/records/listdef/u_warranty', OWN)).statusCode, 409)

  // clear it on the item and the customer, then it goes, with its values
  const it = await ok(req('GET', '/api/items/WD-1', OWN))
  await ok(req('PUT', '/api/items/WD-1', OWN, { name: it.name, uom: 'PCS', attrs: { u_warranty: '' }, version: it.version }))
  const cs = (await ok(req('GET', '/api/customers', OWN)))
  const cu = (Array.isArray(cs) ? cs : cs.rows ?? cs.customers).find((x: { name: string }) => x.name === 'Warranty Customer LLC')
  const full = await ok(req('GET', `/api/customers/${cu.id}`, OWN))
  await ok(req('PUT', `/api/customers/${cu.id}`, OWN, { ...full, attrs: { u_warranty: '' }, version: full.version }))
  const now = await ok(req('GET', '/api/records/listdef/u_warranty/dependents', OWN))
  assert.equal(now.deletable, true, JSON.stringify(now))
  await ok(req('DELETE', '/api/records/listdef/u_warranty', OWN))
  const lists = await ok(req('GET', '/api/lists', OWN))
  assert.equal(lists.some((l: { list: string }) => l.list === 'u_warranty'), false)
  const vals = (await ok(req('GET', '/api/list-values', OWN))).filter((v: { list: string }) => v.list === 'u_warranty')
  assert.equal(vals.length, 0)
  // the name can be used again
  await ok(req('POST', '/api/list-defs', OWN, { label: 'Warranty', appliesTo: ['item'] }))
  assert.equal((await req('GET', '/api/records/listdef/u_nothing/dependents', OWN)).statusCode, 404)
})
