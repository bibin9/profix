import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, PW } from './helpers.js'

/* Security and load review of 8 December 2026: S01 secure cookie and HSTS on HTTPS, S03 headers, L01 request ids. */
let app: FastifyInstance, teardown: () => Promise<void>
before(async () => ({ app, teardown } = await setup()))
after(async () => teardown?.())
const signIn = (proto?: string) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'layla@marwacoast.example', password: PW }, headers: proto ? { 'x-forwarded-proto': proto } : {} })

test('S01: behind HTTPS the session cookie is Secure, HttpOnly and SameSite=Lax, and HSTS is sent', async () => {
  const r = await signIn('https')
  assert.equal(r.statusCode, 200, r.body)
  const c = String(r.headers['set-cookie'])
  assert.match(c, /; Secure/); assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/)
  assert.match(String(r.headers['strict-transport-security']), /max-age=31536000/)
})

test('plain HTTP (local development) still signs in, without Secure or HSTS', async () => {
  const r = await signIn()
  assert.equal(r.statusCode, 200, r.body)
  assert.doesNotMatch(String(r.headers['set-cookie']), /Secure/)
  assert.equal(r.headers['strict-transport-security'], undefined)
})

test('S03 and L01: framing by other sites refused, referrer and permissions policies, an enforced content policy (report-only until the 8 Dec review), and a request id', async () => {
  const r = await app.inject({ method: 'GET', url: '/api/health', headers: { 'x-request-id': 'load-test-0001' } })
  assert.equal(r.headers['x-frame-options'], 'SAMEORIGIN')
  assert.equal(r.headers['referrer-policy'], 'strict-origin-when-cross-origin')
  assert.match(String(r.headers['permissions-policy']), /camera=\(\)/)
  assert.match(String(r.headers['content-security-policy']), /frame-ancestors 'self'/)
  assert.equal(r.headers['x-request-id'], 'load-test-0001')
  assert.match(String((await app.inject({ method: 'GET', url: '/api/health' })).headers['x-request-id']), /^[0-9a-f-]{36}$/)
})

test('L01: ?full=1 returns each listed order, purchase order, transfer and quotation with its lines in one request', async () => {
  const { login } = await import('./helpers.js')
  const o = await login(app, 'layla@marwacoast.example')
  for (const path of ['/api/sales-orders', '/api/purchase-orders', '/api/transfers', '/api/quotations']) {
    const plain = (await app.inject({ method: 'GET', url: path, headers: { cookie: o } })).json() as { id: string }[]
    const r = await app.inject({ method: 'GET', url: `${path}?full=1`, headers: { cookie: o } })
    assert.equal(r.statusCode, 200, r.body)
    const full = r.json() as { id: string; lines: unknown[]; actions: unknown }[]
    assert.deepEqual(full.map(x => x.id), plain.map(x => x.id), path)
    for (const x of full.slice(0, 300)) { assert.ok(Array.isArray(x.lines), path); assert.ok(x.actions, path) }
    if (full[0]) assert.deepEqual(full[0].lines, (await app.inject({ method: 'GET', url: `${path}/${full[0].id}`, headers: { cookie: o } })).json().lines, path)
  }
})
