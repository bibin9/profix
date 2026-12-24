import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

// Lead assignment rules on the server (full test 9 Dec): by city first, else in turn; the turn moves on; only CRM post may set them.
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', SAL = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; FIN = c[2]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const lead = (city: string, owner = '') => req('POST', '/api/leads', SAL, { name: `Lead ${city} ${Math.random().toString(36).slice(2, 6)}`, company: 'Acme', email: '', phone: '05' + String(10000000 + Math.floor(Math.random() * 89999999)), city, source: 'Website', rating: 'Warm', owner })

test('manual by default: a new lead with no owner stays unassigned', async () => {
  const r = await req('GET', '/api/lead-routing', SAL); assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().mode, 'manual')
  const l = await lead('Dubai'); assert.equal(l.statusCode, 200, l.body); assert.equal(l.json().owner, 'Unassigned')
})

test('by city, else in turn; a named owner is kept; Finance cannot change the rules', async () => {
  assert.equal((await req('PUT', '/api/lead-routing', FIN, { mode: 'round-robin', owners: ['A'] })).statusCode, 403)
  assert.equal((await req('PUT', '/api/lead-routing', OWN, { mode: 'round-robin', owners: [] })).statusCode, 400)
  const s = await req('PUT', '/api/lead-routing', OWN, { mode: 'by-city', owners: ['Aisha Khan', 'Rohan Das'], cityOwners: { Sharjah: 'Rohan Das' } }); assert.equal(s.statusCode, 200, s.body)
  const a = (await lead('sharjah')).json(); assert.equal(a.owner, 'Rohan Das'); assert.match(a.assignedBy, /Sharjah leads go to/)
  const b = (await lead('Dubai')).json(); const c = (await lead('Dubai')).json()
  assert.deepEqual([b.owner, c.owner], ['Aisha Khan', 'Rohan Das']); assert.match(b.assignedBy, /in turn/)
  // CRM stage 0: a first name that is one user's becomes that user, shown by the full name
  assert.equal((await lead('Dubai', 'Layla')).json().owner, 'Layla Haddad')
  assert.equal((await req('GET', '/api/lead-routing', SAL)).json().next, 0)
})
