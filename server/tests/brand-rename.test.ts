import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'
import { GREEN, LOGO, renameSampleCompany } from '../src/brand-rename.js'

/* 26 Dec: the owner's Delmon logo and name on the sample company, put on once by the release. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
before(async () => { ({ app, owner, teardown } = await setup()) })
after(async () => { await teardown?.() })
const company = async (cookie: string) => (await app.inject({ method: 'GET', url: '/api/company', headers: { cookie } })).json() as Record<string, string | number>

test('Marwa Coast becomes Delmon with the logo, everywhere the company\'s own name is kept; sign-ins stay', async () => {
  await owner.query(`UPDATE company SET legal_name='Marwa Coast Trading LLC', print_bank='Account: Marwa Coast Trading LLC' WHERE id='marwa'`)
  await owner.query(`UPDATE party SET name='Marwa Coast Abu Dhabi LLC' WHERE company_id='marwa' AND id='c5'`)
  assert.equal(await renameSampleCompany(owner), 1)
  const cookie = await login(app, 'layla@marwacoast.example')
  const c = await company(cookie)
  assert.equal(c.name, 'Delmon Trading LLC'); assert.equal(c.legalName, 'Delmon Trading LLC'); assert.equal(c.printBank, 'Account: Delmon Trading LLC')
  assert.equal(c.trn, '100000000000003'); assert.equal(c.logoUrl, LOGO()); assert.match(LOGO(), /^data:image\/png;base64,iVBOR/)
  assert.equal((await owner.query(`SELECT features->'paper'->>'accent' AS a FROM company WHERE id='marwa'`)).rows[0].a, GREEN)
  assert.equal((await owner.query(`SELECT name FROM party WHERE company_id='marwa' AND id='c5'`)).rows[0].name, 'Delmon Abu Dhabi LLC')
})

test('the next release changes nothing: a name and logo chosen later in Company Profile stay', async () => {
  const cookie = await login(app, 'layla@marwacoast.example'), c = await company(cookie)
  const r = await app.inject({ method: 'PUT', url: '/api/company', headers: { cookie }, payload: { version: c.version, name: 'Delmon Foods LLC', legalName: '', trn: c.trn, address: '', phone: '', email: '', logoUrl: '' } })
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(await renameSampleCompany(owner), 0)
  const now = await company(cookie); assert.equal(now.name, 'Delmon Foods LLC'); assert.equal(now.logoUrl, '')
})
