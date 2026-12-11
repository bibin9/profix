import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Duplicate check on customers and suppliers (11 Dec): a second customer, or a second supplier, with the
// same TRN is refused; a customer and a supplier may share one, and old records that already share one can
// still be edited.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = '', OTHER = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())

const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const TRN = '100987654300003'

let first = ''
test('a second customer with the same TRN is refused, naming the one on file', async () => {
  const a = await send('POST', '/api/customers', { name: 'Gulf Tide Trading', contact: 'Rana', phone: '0501112233', city: 'Dubai', trn: TRN, creditDays: 30 }, SAL)
  assert.equal(a.statusCode, 200, a.body)
  first = a.json().id
  const code = a.json().code
  const b = await send('POST', '/api/customers', { name: 'Gulf Tide Trading LLC', contact: 'Rana', phone: '0501112233', city: 'Dubai', trn: TRN, creditDays: 30 }, SAL)
  assert.equal(b.statusCode, 409, b.body)
  assert.match(b.json().message ?? b.json().error ?? b.body, new RegExp(`TRN ${TRN} is already on customer ${code}`))
  // nothing was added
  const n = await owner.query(`SELECT count(*)::int AS n FROM party WHERE company_id='marwa' AND kind='customer' AND trn=$1`, [TRN])
  assert.equal(n.rows[0].n, 1)
})

test('a supplier may carry the same TRN as a customer (the same company on both sides)', async () => {
  const s = await send('POST', '/api/suppliers', { name: 'Gulf Tide Trading', contact: 'Rana', phone: '0501112233', city: 'Dubai', trn: TRN, creditDays: 30 }, OWN)
  assert.equal(s.statusCode, 200, s.body)
  OTHER = s.json().id
  // but not a second supplier
  const s2 = await send('POST', '/api/suppliers', { name: 'Tide Gulf', contact: 'X', phone: '0509998877', city: 'Dubai', trn: TRN, creditDays: 30 }, OWN)
  assert.equal(s2.statusCode, 409, s2.body)
})

test('changing another customer to a TRN already on file is refused; changing to a free one works', async () => {
  const c = (await get('/api/customers/c1', OWN)).json()
  const r = await send('PUT', '/api/customers/c1', { ...c, trn: TRN }, OWN)
  assert.equal(r.statusCode, 409, r.body)
  const ok = await send('PUT', '/api/customers/c1', { ...c, trn: '100555444300003' }, OWN)
  assert.equal(ok.statusCode, 200, ok.body)
})

test('a customer saved again with its own TRN unchanged is fine', async () => {
  const c = (await get(`/api/customers/${first}`, OWN)).json()
  const r = await send('PUT', `/api/customers/${first}`, { ...c, contact: 'Rana K' }, OWN)
  assert.equal(r.statusCode, 200, r.body)
})

test('old records that already shared a TRN before this check can still be edited', async () => {
  await owner.query(`UPDATE party SET trn='100777666500003' WHERE company_id='marwa' AND kind='customer' AND id IN ('c2','c3')`)
  const c = (await get('/api/customers/c3', OWN)).json()
  const r = await send('PUT', '/api/customers/c3', { ...c, contact: 'Updated contact' }, OWN)
  assert.equal(r.statusCode, 200, r.body)
})

test('a blank TRN is never a duplicate', async () => {
  for (const name of ['No TRN One', 'No TRN Two']) {
    const r = await send('POST', '/api/customers', { name, contact: 'A', phone: '0501231231', city: 'Dubai', trn: '', creditDays: 0 }, SAL)
    assert.equal(r.statusCode, 200, r.body)
  }
})

test('a linked customer taking a TRN that another supplier has is refused, since its supplier side would take it too', async () => {
  assert.ok(OTHER)
  // link c4 as a supplier, then try to give c4 the TRN the Gulf Tide supplier already has
  const l = await send('POST', '/api/customers/c4/link', {}, OWN)
  assert.equal(l.statusCode, 200, l.body)
  const c = (await get('/api/customers/c4', OWN)).json()
  await owner.query(`UPDATE party SET trn=NULL WHERE company_id='marwa' AND kind='customer' AND trn=$1`, [TRN]) // free it on the customer side
  const r = await send('PUT', '/api/customers/c4', { ...c, trn: TRN }, OWN)
  assert.equal(r.statusCode, 409, r.body)
  assert.match(r.body, /supplier/)
})
