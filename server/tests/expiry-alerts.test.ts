import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { withCompany, type Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* 26 Dec: every expiry date PROfixs keeps is required where the record needs one, and alerted ahead of the day to the
   people who can act on it, for their branches: trade licences, visas, Emirates IDs, passports, stock batches,
   quotations and letters of credit. A record that should have a date and does not is an alert of its own. */
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, db, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
  // start with no document near its end, so each test makes its own
  await owner.query(`UPDATE employee SET visa_expiry = CASE WHEN visa_type='National' THEN NULL ELSE CURRENT_DATE + 900 END, eid_expiry = CURRENT_DATE + 900, passport_expiry = CURRENT_DATE + 900 WHERE company_id='marwa'`)
})
after(async () => teardown?.())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<Res>, re: RegExp, code = 400) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.json().message, re) }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10) // Dubai date, n days from today
const alert = async (who: string, id: string, branch = '') => (await ok(get(`/smart-alerts${branch ? `?branch=${branch}` : ''}`, who))).alerts.find((a: Row) => a.id === id) as Row | undefined
const UAE = { contact: 'Huda Salem', email: 'accounts@test.example', phone: '04 555 0100', phoneCode: '+971', city: 'Dubai', country: 'AE', address: 'Bay Sq 4', state: 'Dubai' }

test('trade licence: required for a UAE company, customer or supplier; not for a person or a company abroad', async () => {
  const reg = { ...UAE, vatStatus: 'registered', trn: '100123456790013' }
  await no(send('POST', '/customers', { ...reg, name: 'No Date Trading' }, SAL), /required fields: Trade licence expiry\.$/)
  await no(send('POST', '/suppliers', { ...reg, name: 'No Date Supplies' }, OWN), /required fields: Trade licence expiry\.$/)
  await no(send('POST', '/customers', { ...UAE, name: 'Small Shop', vatStatus: 'unregistered', tradeLicenceNo: 'TL-9' }, SAL), /Trade licence expiry/)
  await ok(send('POST', '/customers', { ...UAE, name: 'Mr Ahmed Ali', partyType: 'individual', title: 'Mr', firstName: 'Ahmed', lastName: 'Ali', vatStatus: 'unregistered' }, SAL))
  await ok(send('POST', '/suppliers', { ...UAE, name: 'Riyadh Steel', country: 'SA', phone: '11 555 0101', phoneCode: '+966', state: '', vatStatus: 'outside' }, OWN))
  await ok(send('POST', '/customers', { ...reg, name: 'Dated Trading', tradeLicenceExpiry: day(300) }, SAL))
})

test('a company saved before the rule can still get other changes, and turns up as a record with no date; a person made a company needs one', async () => {
  const c = await ok(send('POST', '/customers', { ...UAE, name: 'Old File Co', vatStatus: 'registered', trn: '100123456790024', tradeLicenceExpiry: day(300) }, SAL))
  await owner.query(`UPDATE party SET trade_licence_expiry=NULL WHERE company_id='marwa' AND id=$1`, [c.id])
  await ok(send('PUT', `/customers/${c.id}`, { ...UAE, name: 'Old File Co', address: 'Bay Sq 5', vatStatus: 'registered', trn: '100123456790024', version: c.version }, SAL))
  const m = (await alert(SAL, 'missingExpiry'))!
  assert.equal(m.count, 1); assert.match(m.detail, /^1 customer\./); assert.deepEqual(m.rows[0].open, { kind: 'party', type: 'customers', id: c.id })
  const i = await ok(send('POST', '/customers', { ...UAE, name: 'Ms Rana Said', partyType: 'individual', title: 'Ms', firstName: 'Rana', lastName: 'Said', vatStatus: 'unregistered' }, SAL))
  await no(send('PUT', `/customers/${i.id}`, { ...UAE, name: 'Rana Trading', partyType: 'company', vatStatus: 'unregistered', tradeLicenceNo: 'TL-3', version: i.version }, SAL), /Trade licence expiry/)
  await owner.query(`UPDATE party SET trade_licence_expiry=CURRENT_DATE + 300 WHERE company_id='marwa' AND id=$1`, [c.id])
  assert.equal(await alert(SAL, 'missingExpiry'), undefined, 'the alert goes once the date is in')
})

test('trade licence alert: 30 days ahead and no sooner, worst first; each role sees the customers or suppliers it may open, HR neither; the days are a setting', async () => {
  const at = (id: string, n: number) => owner.query(`UPDATE party SET trade_licence_expiry=$2 WHERE company_id='marwa' AND id=$1`, [id, day(n)])
  await at('c1', 30); await at('c2', 31); await at('s1', 5)
  let a = (await alert(OWN, 'licenceExpiry'))!
  assert.deepEqual(a.rows.map((r: Row) => [r.key, r.days]), [['s1', 5], ['c1', 30]]); assert.equal(a.severity, 'medium')
  assert.match(a.title, /^2 trade licences expiring within 30 days$/)
  await at('c1', -1)
  a = (await alert(OWN, 'licenceExpiry'))!
  assert.equal(a.severity, 'high'); assert.match(a.title, /2 trade licences: 1 expired, 1 expiring within 30 days/); assert.match(a.rows[0].sub, /expired 1 day ago/)
  assert.deepEqual((await alert(SAL, 'licenceExpiry'))!.rows.map((r: Row) => r.key), ['c1', 's1'], 'the CRM opens both')
  const seen = [(await get('/customers?limit=1', WH)).statusCode === 200 ? 'c1' : '', (await get('/suppliers?limit=1', WH)).statusCode === 200 ? 's1' : ''].filter(Boolean)
  assert.deepEqual((await alert(WH, 'licenceExpiry'))?.rows.map((r: Row) => r.key) ?? [], seen, 'the warehouse, as its own lists')
  assert.equal(await alert(HR, 'licenceExpiry'), undefined)
  const cur = (await ok(get('/settings/alerts', OWN))).settings
  await no(send('PUT', '/settings/alerts', cur, SAL), /administrator/, 403)
  await ok(send('PUT', '/settings/alerts', { ...cur, licenceExpiry: { on: true, days: 31 } }, OWN))
  assert.ok((await alert(OWN, 'licenceExpiry'))!.rows.some((r: Row) => r.key === 'c2'))
  await ok(send('PUT', '/settings/alerts', { ...cur, licenceExpiry: { on: false, days: 30 } }, OWN))
  assert.equal(await alert(OWN, 'licenceExpiry'), undefined)
  await ok(send('PUT', '/settings/alerts', cur, OWN))
})

const EMP = { name: 'Nadia Test', nationality: 'Indian', department: 'Sales', designation: 'Clerk', branchId: 'BR-DXB', joinDate: day(-100), basic: '3000', payMethod: 'cash' }
const DATES = { visaExpiry: day(700), eidExpiry: day(700), passportExpiry: day(700) }
test('employee: visa, Emirates ID and passport expiry are required, unless ticked as not issued yet; a national has no visa, a mission visa comes later', async () => {
  await no(send('POST', '/employees', EMP, HR), /expiry date of: Visa, Emirates ID, Passport\./)
  await no(send('POST', '/employees', { ...EMP, ...DATES, passportExpiry: null }, HR), /expiry date of: Passport\./)
  await no(send('POST', '/employees', { ...EMP, visaType: 'National' }, HR), /expiry date of: Emirates ID, Passport\./)
  await ok(send('POST', '/employees', { ...EMP, ...DATES, name: 'Hamad National', visaType: 'National', visaExpiry: null }, HR))
  await ok(send('POST', '/employees', { ...EMP, ...DATES, name: 'Mission Man', visaType: 'Mission', visaExpiry: null }, HR))
  const e = await ok(send('POST', '/employees', { ...EMP, ...DATES }, HR))
  const cur = await ok(get(`/employees/${e.id}`, HR))
  assert.deepEqual(cur.missingDocs, [])
  await no(send('PUT', `/employees/${e.id}`, { ...EMP, ...DATES, eidExpiry: null, version: cur.version }, HR), /expiry date of: Emirates ID\./)
})

test('a joiner whose documents are not issued yet: saved, listed until filled in, then the alert goes', async () => {
  const e = await ok(send('POST', '/employees', { ...EMP, name: 'New Joiner', visaExpiry: null, eidExpiry: null, passportExpiry: day(700), docsLater: true }, HR))
  const row = (await ok(get('/employees', HR))).rows.find((r: Row) => r.id === e.id)
  assert.deepEqual(row.missingDocs, ['Visa', 'Emirates ID'])
  let m = (await alert(HR, 'missingExpiry'))!
  assert.ok(m.rows.some((r: Row) => r.label === 'New Joiner' && /Visa, Emirates ID/.test(r.sub)))
  assert.ok(m.rows.some((r: Row) => r.label === 'Mission Man'), 'a mission not started yet')
  assert.ok(!m.rows.some((r: Row) => r.label === 'Hamad National'))
  // other changes are not stopped by a date missing from before
  await ok(send('PUT', `/employees/${e.id}`, { ...EMP, name: 'New Joiner', basic: '3500', visaExpiry: null, eidExpiry: null, passportExpiry: day(700), version: row.version }, HR))
  for (const doc of ['Visa', 'Emirates ID']) await ok(send('POST', `/employees/${e.id}/renew`, { doc, expiry: day(600) }, HR))
  m = (await alert(HR, 'missingExpiry'))!
  assert.ok(!m.rows.some((r: Row) => r.label === 'New Joiner'))
})

test('staff documents: 60 days ahead, HR and the Owner only, by branch; someone who left is not alerted', async () => {
  assert.equal(await alert(HR, 'staffDocs'), undefined)
  const at = (id: string, col: string, n: number) => owner.query(`UPDATE employee SET ${col}=$2 WHERE company_id='marwa' AND id=$1`, [id, day(n)])
  await at('e2', 'visa_expiry', 60); await at('e2', 'passport_expiry', 61); await at('e4', 'eid_expiry', 10)
  const a = (await alert(OWN, 'staffDocs'))!
  assert.deepEqual(a.rows.map((r: Row) => r.key), ['e4-Emirates ID', 'e2-Visa']); assert.equal(a.severity, 'high'); assert.deepEqual(a.report, { module: 'hr', page: 'documents' })
  assert.deepEqual((await alert(OWN, 'staffDocs', 'BR-SHJ'))!.rows.map((r: Row) => r.key), ['e4-Emirates ID'])
  assert.deepEqual((await alert(OWN, 'staffDocs', 'BR-DXB'))!.rows.map((r: Row) => r.key), ['e2-Visa'])
  for (const who of [SAL, WH]) assert.equal(await alert(who, 'staffDocs'), undefined)
  await owner.query(`UPDATE employee SET status='Left' WHERE company_id='marwa' AND id='e4'`)
  assert.deepEqual((await alert(OWN, 'staffDocs'))!.rows.map((r: Row) => r.key), ['e2-Visa'])
  await owner.query(`UPDATE employee SET status='Active' WHERE company_id='marwa' AND id='e4'`)
})

test('stock batches: 30 days ahead, in the stores of the user\'s branches; an old batch with no date is listed, and its next receipt fills the date', async () => {
  await ok(send('PUT', '/settings/batches', { batchTracking: true }, OWN))
  const sku = (await ok(send('POST', '/items', { brand: 'Generic', name: 'Silicone Sealant bulk', uom: 'KG', category: 'Accessories', salePrice: '18', batchTracked: true, hasExpiry: true }, OWN))).sku as string
  const found = (wh: string, batchNo: string, qty: number, expiryDate?: string) => send('POST', '/adjustments', { wh, reason: 'found', lines: [{ sku, qty, unitCost: '9', batches: [{ batchNo, qty, ...(expiryDate ? { expiryDate } : {}) }] }] }, OWN)
  await no(found('WH-DXB-MAIN', 'B-X', 5), /expiry date of batch B-X/)
  await ok(found('WH-DXB-MAIN', 'B-30', 5, day(30))); await ok(found('WH-DXB-MAIN', 'B-31', 5, day(31))); await ok(found('WH-DXB-MAIN', 'B-0', 2.5, day(0)))
  const shj = (await owner.query(`SELECT id FROM warehouse WHERE company_id='marwa' AND branch_id='BR-SHJ' ORDER BY id LIMIT 1`)).rows[0].id as string
  await ok(found(shj, 'B-S', 7, day(3)))
  const a = (await alert(OWN, 'batchExpiry'))!
  assert.deepEqual(a.rows.map((r: Row) => r.key.split('@')[2]), ['B-0', 'B-S', 'B-30']); assert.equal(a.severity, 'high')
  assert.match(a.title, /3 stock batches: 1 expired, 2 expiring/, 'a batch cannot be sold on its expiry day'); assert.match(a.rows[0].sub, /^2\.5 KG in .*expires today/)
  assert.deepEqual((await alert(WH, 'batchExpiry'))!.rows.map((r: Row) => r.key.split('@')[2]), ['B-S'], 'the Sharjah warehouse sees its own store')
  assert.equal(await alert(HR, 'batchExpiry'), undefined)
  // a batch from before the rule
  await owner.query(`UPDATE item_batch SET expiry_date=NULL WHERE company_id='marwa' AND sku=$1 AND batch_no='B-31'`, [sku])
  assert.ok((await alert(OWN, 'missingExpiry'))!.rows.some((r: Row) => r.label.includes('batch B-31')))
  await ok(found('WH-DXB-MAIN', 'B-31', 1, day(200)))
  assert.ok(!(await alert(OWN, 'missingExpiry'))?.rows.some((r: Row) => r.label.includes('batch B-31')))
  await no(found('WH-DXB-MAIN', 'B-31', 1, day(100)), /already recorded with expiry/)
  // the database itself keeps a recorded date: the application may fill a blank one, never change one or anything else
  const app1 = async (q: string) => withCompany(db, 'marwa', async tx => (await tx.query(q)).rowCount)
  assert.equal(await app1(`UPDATE item_batch SET expiry_date='2099-01-01' WHERE batch_no='B-31'`), 0)
  assert.equal(await app1(`UPDATE item_batch SET mfg_date='2020-01-01' WHERE batch_no='B-31'`), 0)
  await assert.rejects(app1(`UPDATE item_batch SET batch_no='B-99' WHERE batch_no='B-31'`), /permission denied/)
})

test('quotations: 7 days ahead, not once expired, drafted or ordered; Sales for their branch', async () => {
  const q = (n: number, x: object = {}) => ok(send('POST', '/quotations', { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(0), validDays: n, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '60' }], ...x }, SAL))
  const near = await q(7), far = await q(8), draft = await q(3, { draft: true }), taken = await q(5)
  await ok(send('POST', `/quotations/${taken.id}/convert`, { wh: 'WH-DXB-MAIN' }, SAL))
  const a = (await alert(SAL, 'quoteExpiry'))!
  const keys = a.rows.map((r: Row) => r.key)
  assert.deepEqual(keys, [near.id], JSON.stringify([far.id, draft.id])); assert.deepEqual(a.rows[0].open, { kind: 'quote', id: near.id })
  assert.equal(await alert(HR, 'quoteExpiry'), undefined); assert.equal(await alert(OWN, 'quoteExpiry', 'BR-SHJ'), undefined)
  await owner.query(`UPDATE quotation SET valid_until=$2 WHERE company_id='marwa' AND id=$1`, [near.id, day(-1)])
  assert.equal(await alert(SAL, 'quoteExpiry'), undefined)
})

test('letters of credit: 14 days ahead for Finance, while the documents have not come', async () => {
  const lc = (bankRef: string, n: number) => ok(send('POST', '/lcs', { supplierId: 's4', branchId: 'BR-DXB', bankAccount: '1110', bankRef, currency: 'AED', amountFx: '1000', rate: '1', marginPct: '10', terms: 'sight', lastShipment: day(1), expiry: day(n) }, FIN))
  await no(send('POST', '/lcs', { supplierId: 's4', branchId: 'BR-DXB', bankAccount: '1110', bankRef: 'NODATE', currency: 'AED', amountFx: '1000', rate: '1', marginPct: '10', terms: 'sight', lastShipment: day(1), expiry: '' }, FIN), /./)
  const near = await lc('LC-14', 14); await lc('LC-15', 15)
  const a = (await alert(FIN, 'lcExpiry'))!
  assert.deepEqual(a.rows.map((r: Row) => r.key), [near.id]); assert.deepEqual(a.report, { module: 'procurement', page: 'lcs' })
  for (const who of [SAL, WH, HR]) assert.equal(await alert(who, 'lcExpiry'), undefined)
  await ok(send('POST', `/lcs/${near.id}/cancel`, { reason: 'Order changed' }, FIN))
  assert.equal(await alert(FIN, 'lcExpiry'), undefined)
})
