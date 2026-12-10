import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

// Personal Home layout (home redesign 10 Dec): saved per user and company on the server, read back after a new sign-in,
// never visible to another user, validated, and removable to go back to the role's default.
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const layout = { v: 1, starter: 'sales', period: 'ytd', kpis: [{ id: 'so' }, { id: 'sales', theme: 'teal' }], widgets: [{ id: 'trend', kind: 'trend', size: 'l', viz: 'combo', theme: 'auto' }, { id: 'category', kind: 'category', size: 'm', viz: 'bar', theme: 'violet', hidden: true }] }

test('no layout until one is saved; saved layout reads back after signing in again; another user does not see it', async () => {
  const r0 = await req('GET', '/api/me/home-layout', SAL); assert.equal(r0.statusCode, 200, r0.body); assert.equal(r0.json().layout, null)
  const s = await req('PUT', '/api/me/home-layout', SAL, layout); assert.equal(s.statusCode, 200, s.body); assert.ok(s.json().updated)
  const again = await login(app, 'aisha@marwacoast.example')
  assert.deepEqual((await req('GET', '/api/me/home-layout', again)).json().layout, layout)
  assert.equal((await req('GET', '/api/me/home-layout', OWN)).json().layout, null)
})

test('a layout that is not one is refused, and Restore default removes the saved one', async () => {
  assert.equal((await req('PUT', '/api/me/home-layout', SAL, { ...layout, kpis: [{ id: 'x'.repeat(80) }] })).statusCode, 400)
  assert.equal((await req('PUT', '/api/me/home-layout', SAL, { ...layout, figures: { sales: 1 } })).statusCode, 400)
  assert.equal((await req('PUT', '/api/me/home-layout', SAL, { ...layout, widgets: [{ id: 'a', kind: 'a', theme: 'pink' }] })).statusCode, 400)
  const d = await req('DELETE', '/api/me/home-layout', SAL); assert.equal(d.statusCode, 200, d.body)
  assert.equal((await req('GET', '/api/me/home-layout', SAL)).json().layout, null)
})

test('signed out: no layout', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/me/home-layout' })).statusCode, 401)
})
