import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { createCompany } from '../src/company.js'
import type { Db } from '../src/db.js'

/* 20 Dec: BRD BR-07 (customers and suppliers only picked on documents) is a company switch. Off by default, so documents
   offer "+ New customer" and "+ New supplier" to the roles that may create them; only an administrator switches it; it
   is kept with the company's features, survives a features save, and another company never sees it. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', WH = '', SAL = '', FIN = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number) => { const x = await r; assert.equal(x.statusCode, code, x.body) }
const pickOnly = async (c: string) => !!(await ok(req('GET', '/api/company', c))).features?.partyPickOnly

test('off by default; only an administrator switches it; every role reads it; audited', async () => {
  assert.equal(await pickOnly(OWN), false)
  for (const c of [SAL, FIN, WH, HR]) await fails(req('PUT', '/api/company/party-new', c, { pickOnly: true }), 403)
  await fails(req('PUT', '/api/company/party-new', OWN, { pickOnly: 'yes' }), 400)
  assert.deepEqual(await ok(req('PUT', '/api/company/party-new', OWN, { pickOnly: true })), { partyPickOnly: true })
  for (const c of [SAL, FIN, WH, HR]) assert.equal(await pickOnly(c), true)
  // saving industries and features keeps it
  const co = await ok(req('GET', '/api/company', OWN))
  await ok(req('PUT', '/api/company/features', OWN, { industries: co.features?.industries ?? ['trading'], hiddenPages: [], hiddenModules: [], edition: 'business' }))
  assert.equal(await pickOnly(OWN), true)
  await ok(req('PUT', '/api/company/party-new', OWN, { pickOnly: false }))
  assert.equal(await pickOnly(SAL), false)
  const a = await owner.query(`SELECT before, after FROM audit_log WHERE company_id='marwa' AND entity='company_party_new' ORDER BY id`)
  assert.equal(a.rows.length, 2)
  assert.deepEqual(a.rows[0].after, { partyPickOnly: true })
})

test('another company keeps its own switch', async () => {
  await createCompany(owner, { id: 'pn-other-co', name: 'PN Other Co', owner: { email: 'zed@pnother.example', name: 'Zed', password: 'Pn-other-2026' } })
  const z = await login(app, 'zed@pnother.example', 'Pn-other-2026')
  await ok(req('PUT', '/api/company/party-new', OWN, { pickOnly: true }))
  assert.equal(await pickOnly(z), false)
  await ok(req('PUT', '/api/company/party-new', OWN, { pickOnly: false }))
})
