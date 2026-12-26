import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Known gap (14 Dec): the customer form showed a Price list but did not save it. The customer's own save now carries it:
// left out = unchanged, blank = standard selling prices. Only a change is checked (sales staff only, an active list).
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<Res>, code: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.body, re) }
const NEW = { contact: 'Huda Salem', email: 'accounts@test.example', phone: '04 555 0177', phoneCode: '+971', city: 'Dubai', country: 'AE', vatStatus: 'registered', trn: '100123456799993', address: 'Bay Sq 7', state: 'Dubai', tradeLicenceExpiry: '2099-06-30' }
const edit = async (id: string, cookie: string, extra: object) => {
  const cur = await ok(get(`/api/customers/${id}`, cookie))
  return send('PUT', `/api/customers/${id}`, { ...cur, ...extra, version: cur.version }, cookie)
}

test('a new customer saved with a price list keeps it, on the record and in the books', async () => {
  const c = await ok(send('POST', '/api/customers', { name: 'Price List Trading', ...NEW, priceListId: 'pl-wholesale' }, SAL))
  assert.equal(c.priceListId, 'pl-wholesale')
  assert.equal((await ok(get(`/api/customers/${c.id}`, SAL))).priceListId, 'pl-wholesale')
  // the price list screen shows the same customer on the same list
  const { rows } = await owner.query<{ price_list_id: string }>('SELECT price_list_id FROM party WHERE id=$1', [c.id])
  assert.equal(rows[0]!.price_list_id, 'pl-wholesale')
})

test('editing a customer changes, keeps or clears its price list', async () => {
  const c = await ok(send('POST', '/api/customers', { name: 'Edit List LLC', ...NEW, trn: '100123456788883' }, SAL))
  assert.equal(c.priceListId, null)
  assert.equal((await ok(edit(c.id, SAL, { priceListId: 'pl-wholesale' }))).priceListId, 'pl-wholesale')
  // a save that leaves the price list out keeps it
  const cur = await ok(get(`/api/customers/${c.id}`, SAL)); delete cur.priceListId
  assert.equal((await ok(send('PUT', `/api/customers/${c.id}`, { ...cur, contact: 'Omar' }, SAL))).priceListId, 'pl-wholesale')
  // blank = back to the standard selling prices
  assert.equal((await ok(edit(c.id, SAL, { priceListId: null }))).priceListId, null)
  assert.equal((await ok(edit(c.id, SAL, { priceListId: 'pl-wholesale' }))).priceListId, 'pl-wholesale')
  assert.equal((await ok(edit(c.id, SAL, { priceListId: '' }))).priceListId, null)
  // an unknown list is refused, and nothing changes
  await no(edit(c.id, SAL, { priceListId: 'nope' }), 400, /Price list not found/)
  assert.equal((await ok(get(`/api/customers/${c.id}`, SAL))).priceListId, null)
  // the change is in the record's history
  const { rows } = await owner.query<{ n: string }>(`SELECT count(*) AS n FROM audit_log WHERE entity='customer' AND entity_id=$1 AND after->>'priceListId'='pl-wholesale'`, [c.id])
  assert.ok(Number(rows[0]!.n) >= 2)
})

test('only sales staff change a price list; a role that edits customers but not prices saves with it unchanged', async () => {
  const c = await ok(send('POST', '/api/customers', { name: 'Finance Edits Co', ...NEW, trn: '100123456777773', priceListId: 'pl-wholesale' }, OWN))
  assert.equal(c.priceListId, 'pl-wholesale')
  // the default roles that edit customers can all change prices, so finance is given customer editing (CRM create) here
  await owner.query(`UPDATE role SET perms = jsonb_set(perms, '{crm}', '["view","create"]') WHERE company_id='marwa' AND id='finance'`)
  const fin = await login(app, 'arjun@marwacoast.example')
  const cur = await ok(get(`/api/customers/${c.id}`, fin))
  const kept = await ok(send('PUT', `/api/customers/${c.id}`, { ...cur, contact: 'Finance contact', version: cur.version }, fin))
  assert.equal(kept.priceListId, 'pl-wholesale'); assert.equal(kept.contact, 'Finance contact')
  await no(edit(c.id, fin, { priceListId: null }), 403, /price lists/)
  await no(send('POST', '/api/customers', { name: 'Finance New Co', ...NEW, trn: '100123456755553', priceListId: 'pl-wholesale' }, fin), 403, /price lists/)
  assert.equal((await ok(get(`/api/customers/${c.id}`, OWN))).priceListId, 'pl-wholesale')
  // a list since switched off stays on a customer who already had it, but cannot be newly given
  await owner.query(`UPDATE price_list SET active=false WHERE company_id='marwa' AND id='pl-contractor'`)
  await owner.query(`UPDATE party SET price_list_id='pl-contractor' WHERE company_id='marwa' AND id=$1`, [c.id])
  assert.equal((await ok(edit(c.id, SAL, { contact: 'Still contractor' }))).priceListId, 'pl-contractor')
  const c2 = await ok(send('POST', '/api/customers', { name: 'Late Contractor', ...NEW, trn: '100123456744443' }, SAL))
  await no(edit(c2.id, SAL, { priceListId: 'pl-contractor' }), 400, /Price list not found/)
  await owner.query(`UPDATE price_list SET active=true WHERE company_id='marwa' AND id='pl-contractor'`)
})

test('a supplier save ignores a price list', async () => {
  const s = await ok(send('POST', '/api/suppliers', { name: 'No List Supplies', ...NEW, trn: '100123456766663', priceListId: 'pl-wholesale' }, OWN))
  assert.equal(s.priceListId, null)
})
