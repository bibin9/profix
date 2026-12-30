import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { allowCurrencies, setup, login } from './helpers.js'
import { today } from '../src/stock.js'

/* 26 Dec: Edit on the records that had none. Each is corrected by the role that may create it, in its own branch, for as long as
   it is open; what is already posted stays; a save over someone else's change is refused; the audit trail keeps old and new. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', HR = '', CUST = '', CUST2 = ''
before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!; HR = c[4]!
  const cs = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='customer' AND active AND currency='AED' ORDER BY id LIMIT 2`)).rows
  CUST = cs[0].id; CUST2 = cs[1].id
})
after(async () => teardown?.())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie } })
const post = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url: `/api${url}`, payload, headers: { cookie } })
const put = (url: string, payload: object, cookie: string) => app.inject({ method: 'PUT', url: `/api${url}`, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => Row }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<{ statusCode: number; body: string }>, status: number, words?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (words) assert.match(x.body, words) }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const ym = (back: number) => { const [y, m] = today().split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) - back; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const audits = async (type: string, id: string) => (await owner.query(`SELECT before, after FROM audit_log WHERE company_id='marwa' AND action='update' AND entity=$1 AND entity_id=$2 ORDER BY id`, [type, id])).rows as Row[]

test('a fixed asset: all of it until a month is depreciated, then its name and category; not once sold', async () => {
  const b = { name: 'Forklift', category: 'Equipment', account: '1500', branchId: 'BR-SHJ', purchaseDate: `${ym(3)}-10`, cost: '12600', salvage: '600', lifeMonths: 60 }
  const a = await ok(post('/assets', b, FIN)); assert.equal(a.canEdit, true); assert.equal(a.locked, false)
  for (const who of [SAL, WH, HR]) await no(put(`/assets/${a.id}`, { ...b, rev: a.rev }, who), 403)
  await no(put(`/assets/${a.id}`, { ...b, salvage: '12600', rev: a.rev }, FIN), 400, /less than the cost/)
  await no(put(`/assets/${a.id}`, { ...b, account: '1110', rev: a.rev }, FIN), 400, /fixed asset account/)
  const e = await ok(put(`/assets/${a.id}`, { ...b, cost: '6600', branchId: 'BR-DXB', rev: a.rev }, FIN)); assert.equal(Number(e.cost), 6600); assert.equal(e.branchId, 'BR-DXB')
  await no(put(`/assets/${a.id}`, { ...b, rev: a.rev }, OWN), 409, /changed by someone else/)
  assert.equal(Number((await audits('fixed_asset', a.id))[0]!.before.cost), 12600)
  await ok(post('/assets/depreciate', { month: ym(1) }, FIN))
  const l = ((await ok(get('/assets', FIN))) as unknown as Row[]).find(x => x.id === a.id)!; assert.equal(l.locked, true); assert.equal(Number(l.depreciated[0].amount), 100)
  const now = { ...b, cost: '6600', branchId: 'BR-DXB' }
  await no(put(`/assets/${a.id}`, { ...now, cost: '7000', rev: l.rev }, FIN), 409, /only its name and category/)
  const r = await ok(put(`/assets/${a.id}`, { ...now, name: 'Forklift 3T', category: 'Warehouse equipment', rev: l.rev }, FIN)); assert.equal(r.name, 'Forklift 3T')
  await ok(post(`/assets/${a.id}/dispose`, { date: today(), proceeds: 0 }, FIN))
  await no(put(`/assets/${a.id}`, { ...now, rev: r.rev }, FIN), 409, /disposed/)
})

test('a prepaid schedule: its amount stays once paid from the bank, its months once one is posted, nothing once all is charged', async () => {
  const b = { name: 'Rent', expenseAccount: '6100', amount: '1200', start: ym(2), months: 2, costCentre: 'BR-SHJ' }
  const free = await ok(post('/amortizations', { ...b, name: 'Insurance from a bill' }, FIN)); assert.deepEqual(free.locks, [])
  const f2 = await ok(put(`/amortizations/${free.id}`, { ...b, name: 'Insurance', amount: '900', months: 3, costCentre: 'BR-DXB', rev: free.rev }, FIN))
  assert.deepEqual([Number(f2.amount), f2.months, f2.branchId, f2.costCentre], [900, 3, 'BR-DXB', null] /* since 334 a branch is not a cost centre: its name only picks the branch */)
  await no(put(`/amortizations/${free.id}`, { ...b, rev: free.rev }, FIN), 409, /changed by someone else/)
  const a = await ok(post('/amortizations', { ...b, paidFrom: '1110' }, FIN)); assert.deepEqual(a.locks, ['booked'])
  await no(put(`/amortizations/${a.id}`, { ...b, rev: a.rev }, SAL), 403)
  await no(put(`/amortizations/${a.id}`, { ...b, amount: '1300', rev: a.rev }, FIN), 409, /already posted/)
  const c = await ok(put(`/amortizations/${a.id}`, { ...b, name: 'Warehouse rent', rev: a.rev }, FIN)); assert.equal(c.name, 'Warehouse rent')
  await ok(post('/amortizations/post', { month: ym(2) }, FIN))
  const p = ((await ok(get('/amortizations', FIN))) as unknown as Row[]).find(x => x.id === a.id)!; assert.deepEqual(p.locks, ['booked', 'months'])
  await no(put(`/amortizations/${a.id}`, { ...b, months: 6, rev: p.rev }, FIN), 409, /months/)
  await ok(post('/amortizations/post', { month: ym(1) }, FIN))
  const z = ((await ok(get('/amortizations', FIN))) as unknown as Row[]).find(x => x.id === a.id)!; assert.equal(z.canEdit, false)
  await no(put(`/amortizations/${a.id}`, { ...b, rev: z.rev }, FIN), 409, /completed/)
})

test('a letter of credit: its number, dates and terms until the documents are in; its posted margin never moves', async () => {
  const sup = (await owner.query(`SELECT id FROM party WHERE company_id='marwa' AND kind='supplier' AND active ORDER BY id LIMIT 1`)).rows[0].id
  const base = { supplierId: sup, bankAccount: '1110', currency: 'USD', amountFx: '1000', rate: '3.6725', marginPct: '10', charges: '50', terms: 'sight', lastShipment: day(20), expiry: day(40), incoterm: 'CFR', port: 'Jebel Ali' }
  const lc = await ok(post('/lcs', { ...base, bankRef: 'EDIT/1' }, FIN)); await ok(post('/lcs', { ...base, bankRef: 'EDIT/2' }, FIN))
  const e = { rev: lc.rev, bankRef: 'EDIT/1A', terms: 'usance', usanceDays: 60, lastShipment: day(30), expiry: day(60), incoterm: 'CIF', port: 'Khalifa' }
  await no(put(`/lcs/${lc.id}`, e, SAL), 403); await no(put(`/lcs/${lc.id}`, { ...e, bankRef: 'edit/2' }, FIN), 409, /already recorded/)
  await no(put(`/lcs/${lc.id}`, { ...e, usanceDays: undefined }, FIN), 400); await no(put(`/lcs/${lc.id}`, { ...e, expiry: day(5) }, FIN), 400, /expire/)
  const r = await ok(put(`/lcs/${lc.id}`, { ...e, amountFx: '9' }, FIN)); assert.deepEqual([r.bankRef, r.usanceDays, r.port, Number(r.amountFx), Number(r.margin)], ['EDIT/1A', 60, 'Khalifa', 1000, 367.25])
  await no(put(`/lcs/${lc.id}`, e, FIN), 409, /changed by someone else/)
  const d = await ok(post(`/lcs/${lc.id}/docs`, {}, FIN)); assert.ok(!d.actions.includes('edit')); await no(put(`/lcs/${lc.id}`, { ...e, rev: d.rev }, FIN), 409)
})

test('a service call until it is resolved: the warranty is checked again when the serial number or customer changes', async () => {
  const s = (await owner.query(`SELECT serial_no, sku, party_id FROM item_serial WHERE company_id='marwa' AND status='out' AND out_kind='issue' AND party_id IS NOT NULL ORDER BY out_date DESC LIMIT 1`)).rows[0]
  const c = await ok(post('/service-calls', { customerId: CUST, issue: 'Flickers', priority: 'Low' }, SAL)); assert.equal(c.warranty, null)
  await no(put(`/service-calls/${c.id}`, { customerId: CUST, issue: 'x', priority: 'Low', rev: c.rev }, FIN), 403)
  await no(put(`/service-calls/${c.id}`, { customerId: CUST, issue: ' ', priority: 'Low', rev: c.rev }, SAL), 400)
  let e = await ok(put(`/service-calls/${c.id}`, { customerId: CUST2, issue: 'Panel trips', serial: 'NOPE-9', priority: 'Urgent', rev: c.rev }, SAL))
  assert.deepEqual([e.customerId, e.issue, e.warranty, e.warrantyNote, e.priority], [CUST2, 'Panel trips', false, 'Serial number not found', 'Urgent']); assert.ok(e.due < c.due)
  await no(put(`/service-calls/${c.id}`, { customerId: CUST, issue: 'x', priority: 'Low', rev: c.rev }, WH), 409, /changed by someone else/)
  if (s) { e = await ok(put(`/service-calls/${c.id}`, { customerId: s.party_id, issue: 'Panel trips', serial: s.serial_no, priority: 'Urgent', rev: e.rev }, SAL)); assert.equal(e.sku, s.sku); assert.notEqual(e.warrantyNote, 'Serial number not found') }
  const r = await ok(post(`/service-calls/${c.id}/resolve`, { resolution: 'Reset', charge: 0 }, SAL)); assert.ok(!r.actions.includes('edit'))
  await no(put(`/service-calls/${c.id}`, { customerId: CUST, issue: 'x', priority: 'Low', rev: r.rev }, SAL), 409, /resolved/)
})

test('a task while its project is open, and only in the branches of the user', async () => {
  const p = await ok(post('/projects', { name: 'Edit tasks', customerId: CUST, branchId: 'BR-DXB', start: day(-2), end: day(20), billing: 'fixed', contractValue: '1000', budgetCost: '0', rate: '0' }, SAL))
  const t = await ok(post(`/projects/${p.id}/tasks`, { title: 'Wirng', due: day(3), estHours: 4 }, SAL))
  const read = async () => (await ok(get('/projects', SAL))).tasks.find((x: Row) => x.id === t.id) as Row
  const rev = (await read()).rev, b = { title: 'Wiring', empId: 'e4', due: day(5), estHours: '6.5', rev }
  await no(put(`/project-tasks/${t.id}`, b, FIN), 403); await no(put(`/project-tasks/${t.id}`, b, WH), 404)
  await ok(put(`/project-tasks/${t.id}`, b, SAL)); const x = await read(); assert.deepEqual([x.title, x.empId, x.due, Number(x.estHours), x.status], ['Wiring', 'e4', day(5), 6.5, 'To do'])
  await no(put(`/project-tasks/${t.id}`, b, OWN), 409, /changed by someone else/)
  await ok(post(`/projects/${p.id}/status`, { status: 'On hold' }, OWN)); await no(put(`/project-tasks/${t.id}`, { ...b, rev: x.rev }, SAL), 409, /on hold/)
})

test('a draft estimate: customer, job and site; its trade until it has BOQ lines; nothing once submitted', async () => {
  const e = await ok(post('/estimates', { customerId: CUST, title: 'Villa', trade: 'mep', branchId: 'BR-DXB' }, SAL))
  const b = { customerId: CUST2, title: 'Villa 12', trade: 'fitout', site: 'Jumeirah', version: e.version }
  await no(put(`/estimates/${e.id}/details`, b, FIN), 403); await no(put(`/estimates/${e.id}/details`, b, WH), 403)
  const r = await ok(put(`/estimates/${e.id}/details`, b, SAL)); assert.deepEqual([r.customerId, r.title, r.trade, r.site], [CUST2, 'Villa 12', 'fitout', 'Jumeirah'])
  await no(put(`/estimates/${e.id}/details`, b, OWN), 409, /changed by someone else/)
  const line = { id: 'l1', section: 'Joinery', description: 'Door', unit: 'No', qty: 1, matPer: 1, matRate: 500, wastage: 0, labourHrs: 0, crew: 'Carpenter', equipHrs: 0, equipRate: 0 }
  const s = await ok(put(`/estimates/${e.id}`, { overheadPct: 10, contingencyPct: 0, markupPct: 40, supply: 'turnkey', validDays: 30, lines: [line], version: r.version }, SAL))
  await no(put(`/estimates/${e.id}/details`, { ...b, trade: 'mep', version: s.version }, SAL), 409, /trade/)
  const k = await ok(put(`/estimates/${e.id}/details`, { ...b, title: 'Villa 14', version: s.version }, SAL)); assert.equal(k.lines.length, 1)
  const z = await ok(post(`/estimates/${e.id}/submit`, {}, SAL)); await no(put(`/estimates/${e.id}/details`, { ...b, version: z.version }, SAL), 409, /submitted/)
})

test('a job opening and its applicants, until filled, hired or rejected', async () => {
  const jb = { title: 'Driver', department: 'Warehouse', branchId: 'BR-DXB', positions: 2, payMin: '2000', payMax: '3000', minYears: 1, skills: ['Licence'], description: '' }
  const j = await ok(post('/job-openings', jb, HR)); await no(put(`/job-openings/${j.id}`, { ...jb, rev: j.rev }, SAL), 403)
  await no(put(`/job-openings/${j.id}`, { ...jb, payMax: '100', rev: j.rev }, HR), 400, /pay range/)
  const e = await ok(put(`/job-openings/${j.id}`, { ...jb, title: 'Truck driver', payMax: '4000', rev: j.rev }, HR)); assert.deepEqual([e.title, Number(e.payMax)], ['Truck driver', 4000])
  await no(put(`/job-openings/${j.id}`, { ...jb, rev: j.rev }, OWN), 409, /changed by someone else/)
  const a = await ok(post(`/job-openings/${j.id}/applicants`, { name: 'Ali Raza', phone: '+971501112233' }, HR)); await ok(post(`/job-openings/${j.id}/applicants`, { name: 'Sam Lee', email: 'sam@example.com' }, HR))
  const ab = { name: 'Ali Raza Khan', phone: '+971501112244', email: 'ali@example.com', source: 'Referral', years: 4, skills: ['Licence'], expected: '2500', rev: a.rev }
  await no(put(`/applicants/${a.id}`, ab, FIN), 403); await no(put(`/applicants/${a.id}`, { ...ab, email: 'sam@example.com' }, HR), 409, /already applied/); await no(put(`/applicants/${a.id}`, { ...ab, email: '', phone: '' }, HR), 400)
  const x = await ok(put(`/applicants/${a.id}`, ab, HR)); assert.deepEqual([x.name, x.email, x.years, Number(x.expected), x.stage], ['Ali Raza Khan', 'ali@example.com', 4, 2500, 'Applied'])
  await ok(post(`/applicants/${a.id}/shortlist`, {}, HR)); await ok(post(`/applicants/${a.id}/interview`, { date: today(), with: 'Mariam' }, HR)); await ok(post(`/applicants/${a.id}/score`, { score: 4 }, HR))
  await ok(post(`/applicants/${a.id}/offer`, { basic: '2500', joinDate: day(10) }, HR)); const h = await ok(post(`/applicants/${a.id}/hire`, {}, HR))
  await no(put(`/applicants/${a.id}`, { ...ab, rev: h.rev }, HR), 409, /hired/)
  const now = (await ok(get('/recruitment', HR))).openings.find((o: Row) => o.id === j.id)
  await no(put(`/job-openings/${j.id}`, { ...jb, positions: 1, rev: now.rev }, HR), 400, /already hired/)
  const c = await ok(post(`/job-openings/${j.id}/status`, { status: 'Closed' }, HR)); await no(put(`/job-openings/${j.id}`, { ...jb, rev: c.rev }, HR), 409, /closed/)
})

test('a compound unit, without touching the packs on items', async () => {
  const c = await ok(post('/uom-compounds', { first: 'CTN', factor: 48, second: 'PCS' }, WH)); await ok(post('/uom-compounds', { first: 'CTN', factor: 60, second: 'PCS' }, WH))
  const packs = async () => JSON.stringify((await owner.query(`SELECT * FROM item_unit WHERE company_id='marwa' ORDER BY 1,2,3`)).rows), was = await packs()
  const at = `/uom-compounds/${encodeURIComponent(c.code)}`
  await no(put(at, { first: 'CTN', factor: 50, second: 'PCS' }, HR), 403); await no(put(at, { first: 'CTN', factor: 60, second: 'PCS' }, WH), 409, /already exists/); await no(put(at, { first: 'CTN', factor: 50, second: 'ZZZ' }, WH), 400)
  assert.equal((await ok(put(at, { first: 'CTN', factor: 50, second: 'PCS' }, WH))).code, 'CTN of 50 PCS'); await no(put(at, { first: 'CTN', factor: 51, second: 'PCS' }, WH), 404)
  assert.equal(await packs(), was)
})

test('a till between shifts, by the Owner and Finance; one that has sold stays in its branch', async () => {
  const t = await ok(post('/pos/terminals', { name: 'Edit till', wh: 'WH-DXB-MAIN' }, FIN)); await ok(post('/pos/terminals', { name: 'Other till', wh: 'WH-DXB-MAIN' }, FIN))
  await no(put(`/pos/terminals/${t.id}`, { name: 'x', wh: 'WH-DXB-MAIN' }, SAL), 403); await no(put(`/pos/terminals/${t.id}`, { name: 'other TILL', wh: 'WH-DXB-MAIN' }, FIN), 409)
  await ok(put(`/pos/terminals/${t.id}`, { name: 'Sharjah till', wh: 'WH-SHJ' }, FIN)); await ok(put(`/pos/terminals/${t.id}`, { name: 'Dubai till', wh: 'WH-DXB-MAIN' }, FIN))
  const s = await ok(post('/pos/shifts', { terminalId: t.id, float: '0', date: today() }, SAL)); await no(put(`/pos/terminals/${t.id}`, { name: 'x', wh: 'WH-DXB-MAIN' }, FIN), 409, /open shift/)
  await ok(post(`/pos/shifts/${s.id}/close`, { counted: '0', date: today() }, SAL)); await no(put(`/pos/terminals/${t.id}`, { name: 'Dubai till', wh: 'WH-SHJ' }, FIN), 409, /its branch/)
  assert.equal((await ok(put(`/pos/terminals/${t.id}`, { name: 'Showroom', wh: 'WH-DXB-MAIN' }, FIN))).name, 'Showroom')
})

test('a punching machine: name, model, serial, address and place, by HR', async () => {
  const b = { name: 'Gate', model: 'ZKTeco K40', serial: 'ED1', branchId: 'BR-DXB' }
  const d = await ok(post('/punch-devices', b, HR)); await ok(post('/punch-devices', { ...b, name: 'Two', serial: 'ED2' }, HR))
  await no(put(`/punch-devices/${d.id}`, b, WH), 403); await no(put(`/punch-devices/${d.id}`, { ...b, serial: 'ed2' }, HR), 409); await no(put(`/punch-devices/${d.id}`, { ...b, ip: '10.1' }, HR), 400)
  await ok(put(`/punch-devices/${d.id}`, { ...b, name: 'Main gate', serial: 'ED1X', ip: '192.168.1.20', branchId: 'BR-SHJ' }, HR))
  const x = (await ok(get('/punch-devices', HR))).devices.find((v: Row) => v.id === d.id); assert.deepEqual([x.name, x.serial, x.ip, x.branchId], ['Main gate', 'ED1X', '192.168.1.20', 'BR-SHJ'])
})

test('the database itself keeps what is posted, whatever the screen sends', async () => {
  const as = (await owner.query(`SELECT asset_id FROM asset_depreciation ORDER BY month LIMIT 1`)).rows[0].asset_id, sc = (await owner.query(`SELECT amortization_id FROM amortization_post LIMIT 1`)).rows[0].amortization_id
  await assert.rejects(owner.query('UPDATE fixed_asset SET cost=cost+1 WHERE id=$1', [as]), /disposed|depreciated/); await assert.rejects(owner.query('DELETE FROM fixed_asset WHERE id=$1', [as]), /cannot be deleted/)
  await assert.rejects(owner.query('UPDATE amortization SET amount=amount+1 WHERE id=$1', [sc]), /already in the books/); await assert.rejects(owner.query('UPDATE amortization SET months=months+1 WHERE id=$1', [sc]), /keeps its months/)
  await assert.rejects(owner.query('DELETE FROM amortization WHERE id=$1', [sc]), /cannot be deleted/); await assert.rejects(owner.query('UPDATE asset_depreciation SET amount=1'), /append-only/); await assert.rejects(owner.query('UPDATE amortization_post SET amount=1'), /append-only/)
})
