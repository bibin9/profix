import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

// Customer portal access on the server (full test 9 Dec): invite once per customer and email, remove, by role.
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', SAL = '', FIN = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'arjun', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; FIN = c[2]!; WH = c[3]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })

test('Sales invites a buyer; the same customer or email cannot be invited twice; removing frees both; Finance sees, the warehouse cannot', async () => {
  const cust = (await get('/api/customers', OWN)).json().rows as { id: string; name: string }[]
  const r = await send('/api/portal-access', { customerId: cust[0]!.id, email: 'Buyer@Majaz.example' }, SAL)
  assert.equal(r.statusCode, 200, r.body); const a = r.json()
  assert.equal(a.email, 'buyer@majaz.example'); assert.equal(a.invitedByName, 'Aisha Karim')
  assert.equal((await send('/api/portal-access', { customerId: cust[0]!.id, email: 'other@majaz.example' }, SAL)).statusCode, 409)
  assert.equal((await send('/api/portal-access', { customerId: cust[1]!.id, email: 'buyer@majaz.example' }, OWN)).statusCode, 409)
  assert.equal((await send('/api/portal-access', { customerId: cust[1]!.id, email: 'not-an-email' }, OWN)).statusCode, 400)
  assert.equal((await send('/api/portal-access', { customerId: cust[1]!.id, email: 'x@y.example' }, FIN)).statusCode, 403)
  assert.equal((await get('/api/portal-access', FIN)).json().length, 1)
  assert.equal((await send('/api/portal-access', { customerId: cust[1]!.id, email: 'w@y.example' }, WH)).statusCode, 403)
  assert.equal((await send(`/api/portal-access/${a.id}/revoke`, {}, SAL)).statusCode, 200)
  assert.equal((await get('/api/portal-access', SAL)).json().length, 0)
  assert.equal((await send('/api/portal-access', { customerId: cust[0]!.id, email: 'buyer@majaz.example' }, SAL)).statusCode, 200)
})
