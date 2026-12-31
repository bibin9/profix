/* Shift Roster and Custom Fields on the server (31 Dec): both said "This step is not connected to the server yet".
 * Layla (Owner), Mariam (HR), Yousuf (Warehouse, Sharjah), Aisha (Sales, Dubai and Abu Dhabi), Hana (HR, Sharjah only). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re) }
const one = async (sql: string, args: unknown[] = []) => (await owner.query<R>(sql, args)).rows[0]!

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'mariam', 'yousuf', 'aisha']) C[u] = await login(app, `${u}@marwacoast.example`)
  const r = await ok(req('POST', '/users', 'layla', { email: 'hana@marwacoast.example', name: 'Hana Said', roleId: 'hr', branches: ['BR-SHJ'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id])
  C.hana = await login(app, 'hana@marwacoast.example')
})
after(async () => teardown?.())

test('a shift is saved for a day, changed, taken off, and copied to the next week without people on leave', async () => {
  const W = '2027-01-04'
  const week = await ok(req('GET', `/shifts?from=${W}`, 'mariam'))
  assert.equal(week.canEdit, true); assert.ok(week.employees.length > 2)
  const [a, b] = week.employees as R[]
  await ok(req('PUT', '/shifts', 'mariam', { empId: a!.id, date: W, shiftId: 'sh-am' }))
  await ok(req('PUT', '/shifts', 'mariam', { empId: a!.id, date: W, shiftId: 'sh-pm' }))
  await ok(req('PUT', '/shifts', 'mariam', { empId: b!.id, date: '2027-01-06', shiftId: 'sh-off' }))
  assert.deepEqual((await ok(req('GET', `/shifts?from=${W}`, 'layla'))).shifts.map((s: R) => [s.empId, s.date, s.shiftId]).sort(), [[a!.id, W, 'sh-pm'], [b!.id, '2027-01-06', 'sh-off']].sort())
  // b is on leave the Wednesday after: the copy leaves that day out, and it cannot be given by hand
  await owner.query(`INSERT INTO leave_request (company_id, id, doc_no, emp_id, type, from_date, to_date, days, status) SELECT company_id, 'lv-t', 'LV-T', id, 'Annual', '2027-01-13', '2027-01-13', 1, 'Approved' FROM employee WHERE id=$1`, [b!.id])
  assert.deepEqual(await ok(req('POST', '/shifts/copy', 'mariam', { from: W })), { copied: 1, onLeave: 1 })
  await no(req('PUT', '/shifts', 'mariam', { empId: b!.id, date: '2027-01-13', shiftId: 'sh-am' }), 409, /on approved leave/)
  const next = await ok(req('GET', '/shifts?from=2027-01-11', 'mariam'))
  assert.deepEqual(next.shifts, [{ empId: a!.id, date: '2027-01-11', shiftId: 'sh-pm' }]); assert.equal(next.leaves.length, 1)
  await ok(req('PUT', '/shifts', 'mariam', { empId: a!.id, date: W, shiftId: '' }))
  assert.equal((await ok(req('GET', `/shifts?from=${W}`, 'mariam'))).shifts.length, 1)
  await no(req('POST', '/shifts/copy', 'mariam', { from: '2027-03-01' }), 400, /no shifts to copy/)
  await no(req('PUT', '/shifts', 'mariam', { empId: a!.id, date: '2027-02-30', shiftId: 'sh-am' }), 400)
  await no(req('PUT', '/shifts', 'mariam', { empId: a!.id, date: W, shiftId: 'night' }), 400)
})

test('the roster: finance reads it, sales and warehouse do not, and HR of one branch plans only its people', async () => {
  assert.equal((await ok(req('GET', '/shifts?from=2027-01-04', 'arjun'))).canEdit, false)
  const all = (await ok(req('GET', '/shifts?from=2027-01-04', 'mariam'))).employees as R[], mine = (await ok(req('GET', '/shifts?from=2027-01-04', 'hana'))).employees as R[]
  assert.ok(mine.length < all.length)
  const other = all.find(e => !mine.some(m => m.id === e.id))!
  await no(req('PUT', '/shifts', 'hana', { empId: other.id, date: '2027-01-05', shiftId: 'sh-am' }), 404)
  await no(req('PUT', '/shifts', 'arjun', { empId: other.id, date: '2027-01-05', shiftId: 'sh-am' }), 403)
  for (const u of ['aisha', 'yousuf']) await no(req('GET', '/shifts?from=2027-01-04', u), 403)
})

test('a custom field is added by the owner, filled in by whoever changes the record, and seen by whoever sees it', async () => {
  const add = (b: object, who = 'layla') => req('POST', '/custom-fields', who, b)
  const { id: mgr } = await ok(add({ doctype: 'customer', label: 'Account manager', type: 'select', options: ['Aisha', ' Rohan ', ''], showInList: true }))
  const { id: exp } = await ok(add({ doctype: 'customer', label: 'Licence expiry', type: 'date', required: true }))
  const { id: org } = await ok(add({ doctype: 'item', label: 'Origin', type: 'text' }))
  await no(add({ doctype: 'customer', label: 'account MANAGER', type: 'text' }), 409, /already exists/)
  await no(add({ doctype: 'customer', label: 'Tier', type: 'select', options: [' '] }), 400, /List the choices/)
  await no(add({ doctype: 'customer', label: 'X', type: 'text' }, 'aisha'), 403)
  const cust = await one(`SELECT id FROM party WHERE kind='customer' ORDER BY id LIMIT 1`)
  const put = (who: string, d: string, rec: string, values: object) => req('PUT', `/custom-values/${d}/${rec}`, who, { values })
  await no(put('aisha', 'customer', cust.id, { [mgr]: 'Aisha' }), 400, /Licence expiry is required/)
  await no(put('aisha', 'customer', cust.id, { [mgr]: 'Omar', [exp]: '2027-05-01' }), 400, /choose one of Aisha, Rohan/)
  await no(put('aisha', 'customer', cust.id, { [exp]: '2027-02-31' }), 400, /enter the date/)
  await ok(put('aisha', 'customer', cust.id, { [mgr]: 'Rohan', [exp]: '2027-05-01', stray: 'x' }))
  await ok(put('yousuf', 'item', 'LED-12', { [org]: 'China' }))
  await no(put('yousuf', 'customer', cust.id, { [exp]: '2027-05-01' }), 403)
  await no(put('aisha', 'customer', 'nobody', { [exp]: '2027-05-01' }), 404)
  const seen = await ok(req('GET', '/custom-fields', 'aisha'))
  assert.deepEqual(seen.fields.filter((f: R) => f.doctype === 'customer').map((f: R) => f.label), ['Account manager', 'Licence expiry'])
  assert.deepEqual(seen.values[`customer:${cust.id}`], { [mgr]: 'Rohan', [exp]: '2027-05-01' })
  assert.deepEqual((await ok(req('GET', '/custom-fields', 'yousuf'))).values['item:LED-12'], { [org]: 'China' })
  assert.equal((await ok(req('GET', '/custom-fields', 'mariam'))).values[`customer:${cust.id}`], undefined)
  // a person of a branch the user does not work in: neither seen nor changed
  const { id: uni } = await ok(add({ doctype: 'employee', label: 'Uniform size', type: 'text' }))
  const far = await one(`SELECT id FROM employee WHERE branch_id<>'BR-SHJ' ORDER BY id LIMIT 1`)
  await ok(put('mariam', 'employee', far.id, { [uni]: 'L' }))
  await no(put('hana', 'employee', far.id, { [uni]: 'M' }), 404)
  assert.equal((await ok(req('GET', '/custom-fields', 'hana'))).values[`employee:${far.id}`], undefined)
  assert.equal((await ok(req('GET', '/custom-fields', 'arjun'))).values[`employee:${far.id}`][uni], 'L')
  // removing a field takes what was filled in, and the audit log keeps it
  await no(req('DELETE', `/custom-fields/${mgr}`, 'aisha'), 403)
  assert.deepEqual(await ok(req('DELETE', `/custom-fields/${mgr}`, 'layla')), { records: 1 })
  assert.deepEqual((await ok(req('GET', '/custom-fields', 'aisha'))).values[`customer:${cust.id}`], { [exp]: '2027-05-01' })
  assert.equal((await one(`SELECT before FROM audit_log WHERE entity='custom_field' AND action='delete'`)).before.values[cust.id], 'Rohan')
  // a record that is deleted takes its values with it
  const made = await ok(req('POST', '/items', 'layla', { brand: 'Generic', name: 'Short lived', uom: 'PCS', category: 'Accessories', salePrice: '4' }))
  await ok(put('layla', 'item', made.sku, { [org]: 'UAE' }))
  await owner.query('DELETE FROM item WHERE sku=$1', [made.sku])
  assert.equal(Number((await one(`SELECT count(*) AS n FROM custom_value WHERE record_id=$1`, [made.sku])).n), 0)
})
