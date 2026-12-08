import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'
import { createCompany } from '../src/company.js'

let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', SALES = 'aisha@marwacoast.example'
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
// a 1x1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('company profile and logo: the Owner sets them, other roles read them, a stale or unsafe change is refused', async () => {
  const o = await login(app, OWNER), f = await login(app, FIN), s = await login(app, SALES)
  const c = (await get('/api/company', o)).json()
  assert.equal(c.id, 'marwa'); assert.equal(c.logoUrl, ''); assert.equal(c.groupId, 'marwa')
  const saved = await send('PUT', '/api/company', { ...c, legalName: 'Marwa Coast Trading L.L.C.', address: 'Al Quoz 3, Dubai', logoUrl: PNG }, o)
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().logoUrl, PNG); assert.equal(saved.json().version, c.version + 1)
  // every role sees the letterhead
  assert.equal((await get('/api/company', s)).json().logoUrl, PNG)
  // a second save on the old version is refused
  assert.equal((await send('PUT', '/api/company', { ...c, name: 'Stale' }, o)).statusCode, 409)
  // finance has no settings right
  assert.equal((await send('PUT', '/api/company', { ...saved.json() }, f)).statusCode, 403)
  // only an image or an https link is accepted, and not too large
  for (const bad of ['javascript:alert(1)', 'http://example.com/logo.png', 'data:text/html;base64,PGI+', 'data:image/png;base64,' + 'A'.repeat(600_000)])
    assert.equal((await send('PUT', '/api/company', { ...saved.json(), logoUrl: bad }, o)).statusCode, 400, bad.slice(0, 30))
  // removing the logo
  const cleared = await send('PUT', '/api/company', { ...saved.json(), logoUrl: '' }, o)
  assert.equal(cleared.json().logoUrl, '')
  // the change is in the audit trail, without the image itself
  const a = await owner.query(`SELECT after FROM audit_log WHERE company_id='marwa' AND entity='company' AND action='update' ORDER BY id`)
  assert.ok(a.rows.length >= 2); assert.ok(!JSON.stringify(a.rows).includes('iVBOR'))
})

test('a new company in the group: only the Owner adds it; it has its own Owner, empty books and no view of the first company', async () => {
  const o = await login(app, OWNER), f = await login(app, FIN)
  const body = { name: 'Marwa Coast Electricals', trn: '100000000000099', owner: { name: 'Omar Haddad', email: 'omar@marwaelectric.example', password: 'Electric-2026' }, branch: { code: 'ajm', name: 'Ajman', city: 'Ajman' } }
  assert.equal((await send('POST', '/api/companies', body, f)).statusCode, 403)
  assert.equal((await send('POST', '/api/companies', { ...body, owner: { ...body.owner, password: 'short' } }, o)).statusCode, 400)
  // an email of another group of companies cannot be this company's Owner (one in this group can: see group.test.ts)
  await createCompany(owner, { id: 'other-group-co', name: 'Other Group Co', owner: { email: 'zed@othergroup.example', name: 'Zed', password: 'Other-group-2026' } })
  assert.equal((await send('POST', '/api/companies', { ...body, owner: { ...body.owner, email: 'zed@othergroup.example' } }, o)).statusCode, 400)
  const r = await send('POST', '/api/companies', body, o)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().id, 'marwa-coast-electricals'); assert.equal(r.json().groupId, 'marwa')
  // the same name again gets its own id
  const r2 = await send('POST', '/api/companies', { ...body, owner: { ...body.owner, email: 'omar2@marwaelectric.example' } }, o)
  assert.equal(r2.json().id, 'marwa-coast-electricals-2')
  // the group list, from either company
  const list = (await get('/api/companies', o)).json()
  assert.deepEqual(list.map((x: { id: string }) => x.id), ['marwa', 'marwa-coast-electricals', 'marwa-coast-electricals-2'])
  assert.equal(list.find((x: { current: boolean }) => x.current).id, 'marwa')
  // the new Owner signs in to the new company only
  const n = await login(app, 'omar@marwaelectric.example', 'Electric-2026')
  const me = (await get('/api/auth/me', n)).json()
  assert.equal((me.company?.id ?? me.companyId), 'marwa-coast-electricals')
  assert.equal((await get('/api/company', n)).json().name, 'Marwa Coast Electricals')
  assert.equal((await get('/api/items', n)).json().total, 0)
  const br = (await get('/api/branches', n)).json()
  assert.deepEqual(br.map((b: { id: string }) => b.id), ['BR-AJM']); assert.equal(br[0].warehouses[0].id, 'WH-AJM-MAIN')
  assert.ok((await get('/api/accounts', n)).json().length > 10, 'starts with a chart of accounts')
  assert.equal((await get('/api/companies', n)).json().length, 3)
  // the first company's books are unchanged and unseen
  assert.ok((await get('/api/items', o)).json().total > 0)
  // the creation is audited in the company that made it
  const a = await owner.query(`SELECT entity_id FROM audit_log WHERE company_id='marwa' AND entity='company' AND action='create'`)
  assert.ok(a.rows.some(x => x.entity_id === 'marwa-coast-electricals'))
})
