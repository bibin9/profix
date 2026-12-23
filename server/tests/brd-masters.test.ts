import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// BRD v1.2 Phase 1 masters: Company or Individual (BR-02), calling code (BR-03), Customer type list (BR-06),
// the 13 E-Invoice / Tax Fields with the Designated Zone rule (BR-10), and UQC on units (BR-11).
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = '', WH = '', FIN = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'yousuf', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; WH = c[2]!; FIN = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<Res>, code: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.body, re) }

const TAX = { tin: '00123', peppolId: '0235:100123456700003', partyZone: 'designated_zone', freeZoneNo: '0042-JAFZA', dlnIssuer: 'DLD', dln: '000778',
  dinIssuer: 'ICP', din: '0099', agencyId: '007', legalAgencyId: 'LA-01', tradeLicenceNo: '000123', agencyName: 'Dubai Economy' }

test('BR-02/03/10: an individual and a company customer keep their profile and all 13 tax fields as text; leading zeros stay', async () => {
  const ind = await ok(send('POST', '/api/customers', { name: 'Sara Al Mansoori', partyType: 'individual', firstName: 'Sara', lastName: 'Al Mansoori', phoneCode: '+971', phone: '50 555 0101', city: 'Dubai', trn: '100123456700003', ...TAX }, OWN))
  assert.equal(ind.partyType, 'individual'); assert.equal(ind.firstName, 'Sara'); assert.equal(ind.lastName, 'Al Mansoori'); assert.equal(ind.phoneCode, '+971')
  for (const [k, v] of Object.entries(TAX)) assert.equal(ind[k], v, k)
  const back = await ok(get(`/api/customers/${ind.id}`, OWN))
  for (const [k, v] of Object.entries(TAX)) assert.equal(back[k], v, k)
  // a company customer: legal name kept; leaving the profile out of an edit keeps what is stored
  const co = await ok(send('POST', '/api/customers', { name: 'Gulf Lights', legalName: 'Gulf Lights Trading LLC', phone: '04 555 0102', city: 'Dubai' }, SAL))
  assert.equal(co.partyType, 'company'); assert.equal(co.legalName, 'Gulf Lights Trading LLC'); assert.equal(co.partyZone, '')
  const ed = await ok(send('PUT', `/api/customers/${co.id}`, { name: 'Gulf Lights', phone: '04 555 0103', city: 'Dubai', version: co.version }, SAL))
  assert.equal(ed.legalName, 'Gulf Lights Trading LLC'); assert.equal(ed.phone, '04 555 0103')
  // an existing customer from before (no profile) stays editable
  const old = (await ok(get('/api/customers', OWN))).rows.find((c: { name: string }) => !['Sara Al Mansoori', 'Gulf Lights'].includes(c.name))
  const full = await ok(get(`/api/customers/${old.id}`, OWN))
  await ok(send('PUT', `/api/customers/${old.id}`, { name: full.name, phone: full.phone || '04 555 0000', city: full.city, country: full.country, version: full.version }, OWN))
})

test('BR-10: a Designated Zone party needs its Free Zone Number; Not Applicable does not; an individual needs a first name; the calling code is checked', async () => {
  await no(send('POST', '/api/customers', { name: 'Zone Co', phone: '0501234567', city: 'Dubai', partyZone: 'designated_zone' }, OWN), 400, /Free Zone Number/)
  const na = await ok(send('POST', '/api/customers', { name: 'Mainland Co', phone: '0501234567', city: 'Dubai', partyZone: 'not_applicable' }, OWN))
  assert.equal(na.partyZone, 'not_applicable')
  // switching an existing customer to Designated Zone without a number is refused, and nothing changes
  await no(send('PUT', `/api/customers/${na.id}`, { name: 'Mainland Co', phone: '0501234567', city: 'Dubai', partyZone: 'designated_zone', version: na.version }, OWN), 400, /Free Zone Number/)
  assert.equal((await ok(get(`/api/customers/${na.id}`, OWN))).partyZone, 'not_applicable')
  await no(send('POST', '/api/customers', { name: 'X', phone: '0501234567', city: 'Dubai', partyType: 'individual' }, OWN), 400, /first name/)
  await no(send('POST', '/api/customers', { name: 'Y', phone: '0501234567', city: 'Dubai', phoneCode: '971' }, OWN), 400, /calling code/)
  await no(send('POST', '/api/customers', { name: 'Z', phone: '0501234567', city: 'Dubai', partyZone: 'free' }, OWN), 400, /./)
  // nothing half-saved by the refused ones
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM party WHERE company_id='marwa' AND name IN ('Zone Co','X','Y','Z')`)).rows[0].n, 0)
})

test('BR-06: customer type is a list; a type typed by hand joins the list once; an inactive type stays only where it already was', async () => {
  const defs = await ok(get('/api/lists', SAL))
  assert.ok(JSON.stringify(defs).includes('customer_type'), 'Customer types is a list')
  await ok(send('POST', '/api/lists/customer_type', { name: 'Project' }, SAL))
  const a = await ok(send('POST', '/api/customers', { name: 'Proj A', phone: '0501234567', city: 'Dubai', customerType: 'project' }, SAL))
  assert.equal(a.customerType, 'Project') // matched case-insensitively to the stored value
  const b = await ok(send('POST', '/api/customers', { name: 'Key B', phone: '0501234567', city: 'Dubai', customerType: 'Key account' }, SAL))
  assert.equal(b.customerType, 'Key account')
  const vals = (await owner.query(`SELECT name FROM list_value WHERE company_id='marwa' AND list='customer_type' ORDER BY name`)).rows.map(r => r.name)
  assert.ok(vals.includes('Project') && vals.includes('Key account'))
  await ok(send('POST', '/api/customers', { name: 'Key C', phone: '0501234567', city: 'Dubai', customerType: 'KEY ACCOUNT' }, SAL))
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM list_value WHERE company_id='marwa' AND list='customer_type' AND lower(name)='key account'`)).rows[0].n, 1)
  await owner.query(`UPDATE list_value SET active=false WHERE company_id='marwa' AND list='customer_type' AND name='Project'`)
  await no(send('POST', '/api/customers', { name: 'Proj D', phone: '0501234567', city: 'Dubai', customerType: 'Project' }, SAL), 400, /inactive/)
  await ok(send('PUT', `/api/customers/${a.id}`, { name: 'Proj A', phone: '0501234568', city: 'Dubai', customerType: 'Project', version: a.version }, SAL))
})

test('BR-09: supplier bank details are kept and still saved; roles without customer rights are refused', async () => {
  const s = await ok(send('POST', '/api/suppliers', { name: 'Bank Sup', phone: '0501234567', city: 'Dubai', bankName: 'Emirates NBD', iban: 'AE07 0331 2345 6789 0123 456', swift: 'EBILAEAD' }, OWN))
  assert.equal(s.bankName, 'Emirates NBD'); assert.equal(s.iban, 'AE070331234567890123456')
  await no(send('POST', '/api/customers', { name: 'HR try', phone: '0501234567', city: 'Dubai', tin: '1' }, HR), 403, /cannot/)
  await no(send('POST', '/api/customers', { name: 'WH try', phone: '0501234567', city: 'Dubai' }, WH), 403, /cannot/)
})

test('BR-11: UQC on units: create, read, edit; code, decimals and item conversions unchanged; only inventory creators may change it', async () => {
  await ok(send('POST', '/api/uoms', { code: 'BX', name: 'Box small', decimals: 0, uqc: 'bx' }, OWN))
  let u = (await ok(get('/api/uoms', OWN))).find((x: { code: string }) => x.code === 'BX')
  assert.equal(u.uqc, 'BX'); assert.equal(u.decimals, 0)
  const pcs0 = (await ok(get('/api/uoms', OWN))).find((x: { code: string }) => x.code === 'PCS')
  const conv0 = (await owner.query(`SELECT sku, uom, factor::text FROM item_unit WHERE company_id='marwa' ORDER BY sku, uom`)).rows
  const e = await ok(send('PUT', '/api/uoms/PCS', { uqc: '0PCS', name: 'Pieces' }, OWN))
  assert.equal(e.uqc, '0PCS'); assert.equal(e.decimals, pcs0.decimals)
  assert.deepEqual((await owner.query(`SELECT sku, uom, factor::text FROM item_unit WHERE company_id='marwa' ORDER BY sku, uom`)).rows, conv0)
  // a standard unit the books never stored is added on its first edit, with the decimals the screen gives
  const r = await ok(send('PUT', '/api/uoms/LEN', { name: 'Length', uqc: 'LEN', decimals: 0 }, OWN))
  assert.equal(r.uqc, 'LEN')
  await no(send('PUT', '/api/uoms/NOPE', { uqc: 'X' }, OWN), 404, /Unit/)
  await no(send('PUT', '/api/uoms/BX', { uqc: 'Y' }, FIN), 403, /./)
  u = (await ok(get('/api/uoms', FIN))).find((x: { code: string }) => x.code === 'BX')
  assert.equal(u.uqc, 'BX')
})

test('BR-08: an opening balance shows once in the ledger, statement, outstanding and monthly ageing; posting it again is refused', async () => {
  const c = await ok(send('POST', '/api/customers', { name: 'Opening Check LLC', phone: '0501234567', city: 'Dubai' }, OWN))
  const s = await ok(send('POST', '/api/suppliers', { name: 'Opening Supplier LLC', phone: '0501234567', city: 'Dubai' }, OWN))
  const d = new Date(Date.now() + 4 * 3600000 - 40 * 86400000).toISOString().slice(0, 10)
  const ci = await ok(send('POST', `/api/customers/${c.id}/opening-balance`, { amount: '1500.50', date: d, ref: 'OLD-9', dueDays: 30, branchId: 'BR-DXB' }, FIN))
  const sb = await ok(send('POST', `/api/suppliers/${s.id}/opening-balance`, { amount: '820', date: d, ref: 'SUP-77', dueDays: 30, branchId: 'BR-DXB' }, FIN))
  await no(send('POST', `/api/customers/${c.id}/opening-balance`, { amount: '1500.50', date: d, ref: 'old-9', dueDays: 30, branchId: 'BR-DXB' }, FIN), 409, new RegExp(ci.docNo))
  await no(send('POST', `/api/suppliers/${s.id}/opening-balance`, { amount: '820', date: d, ref: 'SUP-77', dueDays: 30, branchId: 'BR-DXB' }, FIN), 409, new RegExp(sb.docNo))
  // ledger: one AR line for the customer, one AP line for the supplier
  const gl = (await owner.query(`SELECT party_id, sum(debit)::float AS dr, sum(credit)::float AS cr, count(*)::int AS n FROM journal_line WHERE company_id='marwa' AND party_id = ANY($1) GROUP BY party_id`, [[c.id, s.id]])).rows
  assert.deepEqual(gl.find(r => r.party_id === c.id), { party_id: c.id, dr: 1500.5, cr: 0, n: 1 })
  assert.deepEqual(gl.find(r => r.party_id === s.id), { party_id: s.id, dr: 0, cr: 820, n: 1 })
  // outstanding (statements list) and the statement itself
  assert.equal((await ok(get('/api/statements?kind=customer', FIN))).find((r: { partyId: string }) => r.partyId === c.id).open, '1500.50')
  assert.equal((await ok(get('/api/statements?kind=supplier', FIN))).find((r: { partyId: string }) => r.partyId === s.id).open, '820.00')
  const st = await ok(get(`/api/statements/${c.id}?kind=customer&from=${d}&to=${new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)}`, FIN))
  assert.equal(JSON.stringify(st).includes(ci.docNo), true)
  // monthly ageing: once, overdue (due 10 days ago)
  const ag = await ok(get('/api/monthly-ageing?kind=customer', FIN))
  const row = ag.rows.find((r: { partyId: string }) => r.partyId === c.id)
  assert.equal(row.total, '1500.50'); assert.equal(row.docs, 1); assert.equal(row.overdue, '1500.50')
  const ags = await ok(get('/api/monthly-ageing?kind=supplier', FIN))
  assert.equal(ags.rows.find((r: { partyId: string }) => r.partyId === s.id).total, '820.00')
})
