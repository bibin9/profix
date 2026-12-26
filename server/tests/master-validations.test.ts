import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// Every master refuses a phone, email, ID, bank number or name that cannot be real (23 Dec: "we are able to add n number of digits
// on mobile number ... please validate all the place"), whichever screen it comes from; a record saved before the rule still saves.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = '', FIN = '', HR = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha', 'arjun', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!; FIN = c[2]!; HR = c[3]!
})
after(async () => teardown?.())
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const send = (method: 'POST' | 'PUT' | 'PATCH' | 'GET', url: string, payload: object | undefined, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<Res>, re: RegExp) => { const x = await r; assert.equal(x.statusCode, 400, x.body); assert.match(x.json().error?.message ?? x.json().message ?? x.body, re) }

const LONG = '050123456789012345678'
const PARTY = { name: 'Gulf Checks LLC', phoneCode: '+971', phone: '50 123 4567', city: 'Dubai' }
const EMP = { visaExpiry: '2098-01-01', eidExpiry: '2098-01-01', passportExpiry: '2098-01-01', name: 'Nadia Farouk', branchId: 'BR-DXB', joinDate: '2024-01-01', basic: '4000', payMethod: 'bank', bankName: 'ADCB', iban: 'AE070331234567890123456', laborCardNo: '10000000000099', routingCode: '600310101', phone: '0501234567', eidNo: '784-1990-7654321-1', passportNo: 'N1234567' }

for (const kind of ['customers', 'suppliers'] as const) test(`${kind}: phone, email, bank details, PO Box and names are checked on a new record`, async () => {
  const add = (x: object) => send('POST', `/api/${kind}`, { ...PARTY, ...x }, OWN)
  await no(add({ phone: LONG }), /UAE number has 9 digits/)
  await no(add({ phone: '12345' }), /UAE number has 9 digits/)
  await no(add({ phone: 'call me' }), /digits only/)
  await no(add({ phoneCode: '+91', phone: '98450' }), /after \+91 must have/)
  await no(add({ iban: 'AE070331234567890123457' }), /not a valid IBAN/)
  await no(add({ bankAccountNo: 'abc' }), /account number/)
  await no(add({ poBox: 'near the mall' }), /PO Box is a number/)
  await no(add({ contact: '12345' }), /in letters/)
  await no(add({ name: '---' }), /letters or numbers/)
  await no(add({ partyType: 'individual', firstName: 'Ahmed', idNo: '784-12' }), /Emirates ID number has 15 digits/)
  const good = await ok(add({ poBox: '12345', iban: 'AE070331234567890123456', contact: 'Ahmed Ali', phoneCode: '+91', phone: '098450 12345' }))
  assert.equal(good.phone, '98450 12345')
})

test('a customer saved long ago with a bad phone still saves; changing the phone or its calling code to a bad one does not', async () => {
  const c = await ok(send('POST', '/api/customers', { ...PARTY, name: 'Old Record LLC' }, SAL))
  await owner.query(`UPDATE party SET phone='12345678901234', po_box='Deira' WHERE company_id='marwa' AND id=$1`, [c.id])
  const keep = { ...PARTY, name: 'Old Record LLC', poBox: 'Deira', phone: '12345678901234' }
  const e = await ok(send('PUT', `/api/customers/${c.id}`, { ...keep, name: 'Old Record Trading LLC', version: c.version }, SAL))
  assert.equal(e.name, 'Old Record Trading LLC'); assert.equal(e.phone, '12345678901234')
  await no(send('PUT', `/api/customers/${c.id}`, { ...keep, phone: '999', version: e.version }, SAL), /UAE number/)
  const f = await ok(send('PUT', `/api/customers/${c.id}`, { ...keep, phone: '04 123 4567', poBox: '', version: e.version }, SAL))
  await no(send('PUT', `/api/customers/${c.id}`, { ...PARTY, phoneCode: '+91', phone: '04 123 4567', version: f.version }, SAL), /after \+91/)
})

test('an extra delivery address checks its phone, contact and PO Box', async () => {
  const c = await ok(send('POST', '/api/customers', { ...PARTY, name: 'Two Sites LLC' }, SAL))
  const add = (x: object) => send('POST', `/api/customers/${c.id}/addresses`, { label: 'Site A', address: 'Plot 4', ...x }, SAL)
  await no(add({ phone: LONG }), /UAE number/); await no(add({ poBox: 'x' }), /PO Box/)
  const a = await ok(add({ phone: '055 123 4567', poBox: '777' }))
  await no(send('PUT', `/api/customers/${c.id}/addresses/${a.id}`, { label: 'Site A', address: 'Plot 4', phone: '1', version: a.version }, SAL), /UAE number/)
})

test('employees: mobile, email, Emirates ID, passport, labour card, IBAN and routing code are checked; renewal too', async () => {
  const add = (x: object) => send('POST', '/api/employees', { ...EMP, ...x }, HR)
  await no(add({ phone: LONG }), /UAE number/); await no(add({ email: 'nadia@' }), /email/); await no(add({ eidNo: '784-1990' }), /Emirates ID/)
  await no(add({ passportNo: '#1' }), /passport/); await no(add({ laborCardNo: 'ABC' }), /labour card/); await no(add({ iban: 'AE070331234567890123457' }), /IBAN/)
  await no(add({ routingCode: '12' }), /routing code/); await no(add({ name: '12345' }), /in letters/)
  const e = await ok(add({}))
  await no(send('POST', `/api/employees/${e.id}/renew`, { doc: 'Emirates ID', expiry: '2099-01-01', number: '123' }, HR), /Emirates ID/)
  await no(send('POST', `/api/employees/${e.id}/renew`, { doc: 'Passport', expiry: '2099-01-01', number: '!' }, HR), /passport/)
})
test('an employee kept from before with numbers the rule would refuse can still get a new salary', async () => {
  const id = (await ok(send('POST', '/api/employees', { ...EMP, name: 'Old Staff', eidNo: '784-1990-7654322-1' }, HR))).id
  await owner.query(`UPDATE employee SET iban='AE070331234567890123457', eid_no='784', phone='123' WHERE company_id='marwa' AND id=$1`, [id])
  const cur = await ok(send('GET', `/api/employees/${id}`, undefined, HR))
  const keep = { ...EMP, name: 'Old Staff', iban: 'AE070331234567890123457', eidNo: '784', phone: '123', basic: '4500', version: cur.version }
  await no(send('PUT', `/api/employees/${id}`, { ...keep, phone: '1234' }, HR), /UAE number/)
  await ok(send('PUT', `/api/employees/${id}`, keep, HR))
})

test('salesmen, CRM contacts, leads and job applicants check the phone and email', async () => {
  await no(send('POST', '/api/salesmen', { name: 'Route Man', phone: LONG }, OWN), /UAE number/)
  await no(send('POST', '/api/salesmen', { name: '123', phone: '' }, OWN), /in letters/)
  const s = await ok(send('POST', '/api/salesmen', { name: 'Route Man', phone: '0551234567' }, OWN))
  await no(send('PUT', `/api/salesmen/${s.id}`, { phone: '12' }, OWN), /UAE number/)
  const c = await ok(send('POST', '/api/customers', { ...PARTY, name: 'Contact Home LLC' }, SAL))
  await no(send('POST', '/api/contacts', { name: 'Sara', partyId: c.id, phone: LONG }, SAL), /UAE number/)
  await no(send('POST', '/api/contacts', { name: 'Sara', partyId: c.id, email: 'sara@x' }, SAL), /email/)
  await no(send('POST', '/api/leads', { name: 'Omar', phone: LONG, source: 'Website' }, SAL), /UAE number/)
  const l = await ok(send('POST', '/api/leads', { name: 'Omar', phone: '+966 50 123 4567', source: 'Website' }, SAL))
  await no(send('PUT', `/api/leads/${l.id}`, { name: 'Omar', phone: '+966 50', source: 'Website', version: l.version }, SAL), /after \+966/)
})

test('company profile: TRN, phone and email are checked when they change', async () => {
  const c = await ok(send('GET', '/api/company', undefined, OWN))
  const put = (x: object) => send('PUT', '/api/company', { name: c.name, legalName: c.legalName, trn: c.trn, address: c.address, phone: c.phone, email: c.email, logoUrl: c.logoUrl, version: c.version, ...x }, OWN)
  await no(put({ trn: '123' }), /15 digits starting with 1/); await no(put({ phone: LONG }), /UAE number/); await no(put({ email: 'office' }), /email/)
  await ok(put({ phone: '+971 4 123 4567' }))
})

test('items, warehouses, branches, lists, accounts, banks and groups refuse a name of symbols; HS code is digits', async () => {
  const R = /letters or numbers/
  await no(send('POST', '/api/items', { sku: 'CHK-1', name: '***', uom: 'PCS' }, OWN), R)
  await no(send('POST', '/api/items', { sku: 'CHK-1', name: 'Lamp', uom: 'PCS', hsCode: 'LAMP' }, OWN), /HS code/)
  await ok(send('POST', '/api/items', { sku: 'CHK-1', name: 'Lamp', uom: 'PCS', hsCode: '9405.11.00' }, OWN))
  await no(send('POST', '/api/warehouses', { code: 'Q1', name: '---', branchId: 'BR-DXB' }, OWN), R)
  await no(send('POST', '/api/branches', { code: 'Q1', name: '...', city: 'Dubai' }, OWN), R)
  await no(send('PATCH', '/api/branches/BR-DXB', { name: '!!' }, OWN), R)
  await no(send('POST', '/api/lists/brand', { name: '??' }, OWN), R)
  await no(send('POST', '/api/list-defs', { label: '??' }, OWN), R)
  await no(send('POST', '/api/accounts', { name: '--', type: 'Expense' }, FIN), R)
  await no(send('POST', '/api/bank-accounts', { bankName: '--', accountNo: '123456' }, FIN), R)
  await no(send('POST', '/api/bank-accounts', { bankName: 'ADCB', accountNo: 'x' }, FIN), /account number/)
  await no(send('POST', '/api/customer-groups', { name: '--', customerIds: [] }, OWN), R)
  await no(send('POST', '/api/price-lists', { name: '--' }, OWN), R)
  await no(send('POST', '/api/uoms', { code: 'ZZ', name: '--' }, OWN), R)
  await no(send('POST', '/api/punch-devices', { name: 'Gate', model: 'zkteco', serial: 'S1', ip: '999.1.1.1', branchId: 'BR-DXB' }, HR), /IP address|model|Invalid/i)
})
