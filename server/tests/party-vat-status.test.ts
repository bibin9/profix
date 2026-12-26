import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Customer and supplier master, round 3 (13 Dec, owner's approved list): title, VAT status and the fields it makes
// required, Emirates ID or passport, a foreign party's tax number, and the VAT treatment that follows the status.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = '', FIN = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; FIN = c[2]!
})
after(async () => teardown?.())
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<Res>, code: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.body, re) }
const UAE = { contact: 'Huda Salem', email: 'accounts@test.example', phone: '04 555 0100', phoneCode: '+971', city: 'Dubai', country: 'AE', tradeLicenceExpiry: '2099-06-30' }

test('the Titles list is there for every company, with Mr, Mrs, Ms, Miss, Dr and Eng in that order', async () => {
  const vals = await ok(get('/api/lists/title', SAL))
  const rows = (vals.rows ?? vals) as { code: string }[]
  assert.deepEqual(rows.map(v => v.code).slice(0, 6), ['Mr', 'Mrs', 'Ms', 'Miss', 'Dr', 'Eng'])
})

test('UAE VAT registered: TRN, address line 1 and emirate are required; the TRN starts with 1', async () => {
  await no(send('POST', '/api/customers', { name: 'Reg One', ...UAE, vatStatus: 'registered' }, SAL), 400, /TRN, Address line 1, Emirate/)
  await no(send('POST', '/api/customers', { name: 'Reg One', ...UAE, vatStatus: 'registered', trn: '200123456700003', address: 'Bay Sq 4', state: 'Dubai' }, SAL), 400, /starting with 1/)
  const c = await ok(send('POST', '/api/customers', { name: 'Reg One', ...UAE, vatStatus: 'registered', trn: '100123456711113', address: 'Bay Sq 4', state: 'Dubai' }, SAL))
  assert.equal(c.vatStatus, 'registered'); assert.equal(c.vatTreatment, 'standard')
  // the same rules for a supplier
  await no(send('POST', '/api/suppliers', { name: 'Reg Sup', ...UAE, vatStatus: 'registered' }, OWN), 400, /TRN, Address line 1, Emirate/)
})

test('UAE not registered: no TRN; a company gives its trade licence; an individual gives a title and first name', async () => {
  await no(send('POST', '/api/suppliers', { name: 'Small Co', ...UAE, vatStatus: 'unregistered' }, OWN), 400, /Trade licence number/)
  await no(send('POST', '/api/suppliers', { name: 'Small Co', ...UAE, vatStatus: 'unregistered', tradeLicenceNo: 'TL-77', trn: '100123456722223' }, OWN), 400, /has no TRN/)
  const s = await ok(send('POST', '/api/suppliers', { name: 'Small Co', ...UAE, vatStatus: 'unregistered', tradeLicenceNo: 'TL-77' }, OWN))
  assert.equal(s.vatStatus, 'unregistered'); assert.equal(s.tradeLicenceNo, 'TL-77')
  await no(send('POST', '/api/suppliers', { name: 'Ahmed Ali', partyType: 'individual', firstName: 'Ahmed', lastName: 'Ali', ...UAE, vatStatus: 'unregistered' }, OWN), 400, /Title/)
  await no(send('POST', '/api/suppliers', { name: 'Ahmed Ali', partyType: 'individual', title: 'Sir', firstName: 'Ahmed', ...UAE, vatStatus: 'unregistered' }, OWN), 400, /not in titles/)
  const i = await ok(send('POST', '/api/suppliers', { name: 'Ahmed Ali', partyType: 'individual', title: 'Mr', firstName: 'Ahmed', lastName: 'Ali', idNo: '784-1990-1234567-1', ...UAE, vatStatus: 'unregistered' }, OWN))
  assert.equal(i.title, 'Mr'); assert.equal(i.idNo, '784-1990-1234567-1'); assert.equal(i.partyType, 'individual')
})

test('outside the UAE: only address and city; UAE tax fields optional; zero-rated customer, reverse-charge supplier', async () => {
  await no(send('POST', '/api/customers', { name: 'Mumbai Prints', contact: 'Ravi Menon', email: 'ravi@mumbai.example', phone: '98450 12345', phoneCode: '+91', city: 'Dubai', country: 'IN', vatStatus: 'outside' }, SAL), 400, /Address line 1/)
  const c = await ok(send('POST', '/api/customers', { name: 'Mumbai Prints', contact: 'Ravi Menon', email: 'ravi@mumbai.example', phone: '98450 12345', phoneCode: '+91', city: 'Dubai', country: 'IN', vatStatus: 'outside', address: 'MG Road 12', foreignTaxNo: '27ABCDE1234F1Z5' }, SAL))
  assert.equal(c.vatTreatment, 'zero'); assert.equal(c.foreignTaxNo, '27ABCDE1234F1Z5'); assert.equal(c.trn, null)
  const s = await ok(send('POST', '/api/suppliers', { name: 'Riyadh Steel', phone: '11 555 0101', phoneCode: '+966', city: 'Dubai', country: 'SA', vatStatus: 'outside', address: 'King Fahd Rd 1' }, OWN))
  assert.equal(s.vatTreatment, 'overseas')
  // the status and the country must agree
  await no(send('POST', '/api/customers', { name: 'Wrong Way', ...UAE, vatStatus: 'outside', address: 'x' }, SAL), 400, /country other than the UAE/)
  await no(send('POST', '/api/customers', { name: 'Wrong Way', phone: '0501234567', city: 'Dubai', country: 'IN', vatStatus: 'registered', address: 'x' }, SAL), 400, /Outside UAE/)
})

test('designated zone also needs the free zone number', async () => {
  await no(send('POST', '/api/customers', { name: 'Jafza Co', ...UAE, vatStatus: 'designated_zone', partyZone: 'designated_zone', trn: '100123456733333', address: 'JAFZA S1', state: 'Dubai' }, OWN), 400, /Free Zone Number/)
  const c = await ok(send('POST', '/api/customers', { name: 'Jafza Co', ...UAE, vatStatus: 'designated_zone', partyZone: 'designated_zone', freeZoneNo: 'FZ-9', trn: '100123456733333', address: 'JAFZA S1', state: 'Dubai' }, OWN))
  assert.equal(c.vatStatus, 'designated_zone')
})

test('saves without a VAT status (imports, the other side of a linked party, older screens) work as before, and old records keep what they have', async () => {
  const c = await ok(send('POST', '/api/customers', { name: 'Old Style Co', phone: '0501234567', city: 'Dubai' }, SAL))
  assert.equal(c.vatStatus, ''); assert.equal(c.vatTreatment, 'standard')
  const ed = await ok(send('PUT', `/api/customers/${c.id}`, { name: 'Old Style Co', phone: '0501234568', city: 'Dubai', vatTreatment: 'zero', version: c.version }, SAL))
  assert.equal(ed.vatTreatment, 'zero', 'the treatment as sent when no status is given')
  // the same record edited from the new form is held to its status, and nothing changes when refused
  await no(send('PUT', `/api/customers/${c.id}`, { name: 'Old Style Co', phone: '0501234569', city: 'Dubai', vatStatus: 'registered', version: ed.version }, SAL), 400, /TRN/)
  assert.equal((await ok(get(`/api/customers/${c.id}`, SAL))).phone, '0501234568')
  // every party saved before keeps a blank status
  const n = (await owner.query(`SELECT count(*)::int AS n FROM party WHERE company_id='marwa' AND vat_status <> '' AND name NOT IN ('Reg One','Small Co','Ahmed Ali','Mumbai Prints','Riyadh Steel','Jafza Co')`)).rows[0].n
  assert.equal(n, 0)
})

test('finance sees the new fields on the supplier list', async () => {
  const back = await ok(get('/api/suppliers', FIN))
  assert.ok(back.rows.some((r: { title: string }) => r.title === 'Mr'))
})

test('26 Dec: an individual needs no tax details, whatever the VAT status; a TRN given is still checked; a company turned into one can be saved', async () => {
  const person = { partyType: 'individual', title: 'Mr', firstName: 'Omar', ...UAE }
  for (const [i, extra] of [{ vatStatus: 'registered' }, { vatStatus: 'designated_zone', partyZone: 'designated_zone' }, { vatStatus: 'unregistered' }].entries()) {
    await ok(send('POST', '/api/customers', { ...person, name: `Mr Omar ${'ABC'[i]}`, lastName: 'ABC'[i], address: 'Villa 3', ...extra }, SAL))
    await ok(send('POST', '/api/suppliers', { ...person, name: `Mr Omar S${'ABC'[i]}`, lastName: `S${'ABC'[i]}`, ...extra }, OWN))
  }
  await no(send('POST', '/api/customers', { ...person, name: 'Mr Omar Nine', lastName: 'Nine', address: 'Villa 3', vatStatus: 'registered', trn: '200123456700003' }, SAL), 400, /starting with 1/)
  await no(send('POST', '/api/customers', { ...person, name: 'Mr Omar Nine', lastName: 'Nine', vatStatus: 'registered' }, SAL), 400, /^(?!.*TRN).*Address line 1/)
  const c = await ok(send('POST', '/api/customers', { name: 'Was A Company', phone: '0501234567', city: 'Dubai' }, SAL))
  await no(send('PUT', `/api/customers/${c.id}`, { ...UAE, name: 'Was A Company', address: 'x', vatStatus: 'registered', version: c.version }, SAL), 400, /TRN/)
  await ok(send('PUT', `/api/customers/${c.id}`, { ...person, name: 'Mr Omar Was', lastName: 'Was', address: 'Villa 3', vatStatus: 'registered', version: c.version }, SAL))
})
