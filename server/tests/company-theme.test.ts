import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Theme and brand colour (UAT 14 Dec): picking one on Company Profile said "This step is not connected to the server yet".
   It is now kept for the company on the server, only someone with the settings right changes it, and changing the
   industries or edition afterwards keeps it (both live in the company's features). */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }

test('the owner picks a theme; every role then sees it; roles without the settings right cannot change it', async () => {
  assert.deepEqual(await ok(req('PUT', '/api/company/theme', OWN, { theme: 'plum' })), { theme: 'plum' })
  for (const c of [OWN, WH, SAL, FIN, HR]) assert.equal((await ok(req('GET', '/api/company', c))).features.theme, 'plum')
  for (const c of [WH, SAL, FIN, HR]) await fails(req('PUT', '/api/company/theme', c, { theme: 'teal' }), 403)
  assert.equal((await ok(req('GET', '/api/company', OWN))).features.theme, 'plum')
})

test('a brand colour is kept with the custom theme; a bad or missing colour is refused', async () => {
  await fails(req('PUT', '/api/company/theme', OWN, { theme: 'custom' }), 400, /brand colour/i)
  await fails(req('PUT', '/api/company/theme', OWN, { theme: 'custom', brandColor: 'red' }), 400, /hex/i)
  await fails(req('PUT', '/api/company/theme', OWN, { theme: '<script>' }), 400)
  assert.deepEqual(await ok(req('PUT', '/api/company/theme', OWN, { theme: 'custom', brandColor: '#0F766E' })), { theme: 'custom', brandColor: '#0f766e' })
  const f = (await ok(req('GET', '/api/company', SAL))).features
  assert.equal(f.theme, 'custom'); assert.equal(f.brandColor, '#0f766e')
})

test('changing industries or edition keeps the theme, and changing the theme keeps the industries', async () => {
  await ok(req('PUT', '/api/company/features', OWN, { industries: ['trading', 'retail'], hiddenPages: [], hiddenModules: [], edition: 'business' }))
  let f = (await ok(req('GET', '/api/company', OWN))).features
  assert.equal(f.theme, 'custom'); assert.equal(f.brandColor, '#0f766e'); assert.deepEqual(f.industries, ['trading', 'retail'])
  await ok(req('PUT', '/api/company/theme', OWN, { theme: 'qanat' }))
  f = (await ok(req('GET', '/api/company', OWN))).features
  assert.equal(f.theme, 'qanat'); assert.deepEqual(f.industries, ['trading', 'retail']); assert.equal(f.edition, 'business')
})
