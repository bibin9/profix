import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { login, PW, setup } from './helpers.js'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'

/* Custom commission logic (31 Dec) on real documents: overdue collected releases the commission, what is held is paid later, own
   figures, the check while a rule is built, the simulator, and who may do what. Arjun and Nadia (Finance), Aisha (Sales),
   Omar (Branch Manager, Dubai), Yousuf (Warehouse), Mariam (HR), Layla (Owner). */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const req = (method: Method, url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re) }
const get = (url: string, who = 'arjun') => ok(req('GET', url, who)), post = (url: string, body: object = {}, who = 'arjun') => ok(req('POST', url, who, body))
const month = (k: number, day = 1) => { const t = today(); return new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 + k, day)).toISOString().slice(0, 10) }
let k = 0
const f = (name: string, text: string, unit = 'amount') => ({ type: 'formula', name, text, unit })
const n = (v: string) => ({ is: 'name', v }), pct = (v: string) => ({ is: 'percent', v })
const EARN = { type: 'calc', name: 'Commission earned', unit: 'amount', first: n('Gross profit'), more: [{ op: '*', by: pct('5') }] }, SHARE = { type: 'calc', name: 'Share to pay', unit: 'percent', first: n('Overdue collected %'), more: [] }
const overdue = (held = 'carry') => ({ logic: { steps: [EARN, SHARE], earned: 'Commission earned', share: 'Share to pay', held }, release: { on: 'logic' } })
const body = (userId: string, o: R, more: R = {}) => ({ name: `Logic ${++k}`, priority: 100 + k, effectiveFrom: month(-2), config: { components: [], frequency: 'monthly', release: { on: 'invoice' }, conditions: {}, scope: { salesmen: [userId] }, ...o }, ...more })
const active = async (userId: string, o: R, more: R = {}) => { const p = await post('/commission-policies', body(userId, o, more)); return post(`/commission-policies/${p.id}/activate`) }
const seller = async (name: string) => (await ok(req('POST', '/users', 'layla', { email: `${name.toLowerCase()}@marwacoast.example`, name, roleId: 'sales', branches: 'all', password: PW }))).id as string
const customer = async (creditDays: number) => (await ok(req('POST', '/customers', 'layla', { name: `Logic Client ${++k}`, city: 'Dubai', creditDays }))).id as string
const sell = async (userId: string, amount: number, date: string, creditDays = 180, o: R = {}) => { const customerId = await customer(creditDays); return { ...await ok(req('POST', '/sales-invoices', 'layla', { salesmanId: userId, customerId, date, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'SRV-L', qty: 1, unitPrice: String(amount) }], ...o })), customerId } as R }
const pay = (inv: R, amount: string, date: string) => post('/customer-receipts', { customerId: inv.customerId, date, bankAccount: '1110', amount, allocations: [{ invoiceId: inv.id, amount }] })
const calc = () => post('/commission-processing/calculate'), rows = async (userId: string, who = 'arjun') => (await get(`/commission-processing?userId=${userId}`, who)).rows as R[]
const approve = async (userId: string) => { const s = (await post('/commission-processing/sheets', { userIds: [userId] })).sheets[0]; await post(`/commission-approvals/${s.id}/submit`); return (await post(`/commission-approvals/${s.id}/approve`, {}, 'nadia')).sheet as R }

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'aisha', 'arjun', 'mariam', 'yousuf']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['nadia', 'Nadia Aziz', 'finance', 'all']] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C[u] = await login(app, `${u}@marwacoast.example`)
  }
  await ok(req('POST', '/items', 'layla', { sku: 'SRV-L', name: 'Site service', uom: 'PCS', kind: 'service', brand: 'Generic', salePrice: '100' }))
})
after(async () => teardown?.())

test('5% of profit, paid by the share of overdue collected: 70% collected pays 70%, and the rest once more is collected', async () => {
  const u = await seller('Zaid'); await active(u, overdue())
  const old = await sell(u, 1000, month(-3), 0) // 1,050 with VAT, overdue all along
  await sell(u, 10000, month(-2, 10)); await pay(old, '735.00', month(-2, 15)); await calc()
  const of = async (m: string) => (await rows(u)).find(x => x.periodStart === m)!
  let r = await of(month(-2)); assert.equal(r.calculated, '500.00'); assert.equal(r.released, '350.00', 'the month after collected nothing more'); assert.deepEqual([r.eligibility, r.approval], ['Part released', 'Ready for approval'])
  assert.equal(r.detail.logic.releases[0].share, '0.7'); assert.equal(r.detail.logic.figures.find((x: R) => x.name === 'Overdue collected %').value, '0.7')
  assert.equal((await approve(u)).total, '350.00')
  await pay(old, '315.00', month(-1, 5)); await calc(); r = await of(month(-2)); assert.equal(r.released, '500.00', 'the last of it was collected the month after')
  assert.equal((await approve(u)).total, '150.00', 'only what was held goes for approval')
  // this month is not over: it waits
  await sell(u, 2000, month(0)); await calc(); r = await of(month(0)); assert.deepEqual([r.calculated, r.released, r.eligibility], ['100.00', '0.00', 'Waiting for the period to end'])
})

test('nothing collected pays nothing; "is lost" never pays it later; no overdue at all pays in full', async () => {
  const a = await seller('Yara'), b = await seller('Wael'), c = await seller('Vera')
  await active(a, overdue()); await active(b, overdue('drop')); await active(c, overdue())
  const [oa, ob] = [await sell(a, 1000, month(-3), 0), await sell(b, 1000, month(-3), 0)]
  for (const u of [a, b, c]) await sell(u, 10000, month(-2, 10))
  await calc(); const of = async (u: string) => (await rows(u)).find(x => x.periodStart === month(-2))!
  assert.deepEqual([(await of(a)).released, (await of(a)).eligibility], ['0.00', 'Held by the rule']); assert.equal((await of(b)).released, '0.00'); assert.equal((await of(c)).released, '500.00')
  for (const inv of [oa, ob]) await pay(inv, '1050.00', month(-1, 5))
  await calc(); assert.equal((await of(a)).released, '500.00'); assert.equal((await of(b)).released, '0.00')
})

test('own figures: made, entered by month and used in a rule; a month with no sale still pays; who may do it', async () => {
  const u = await seller('Uma')
  const fig = await post('/commission-policies/figures', { name: 'Customer rating', unit: 'number', over: 'average' })
  await no(req('POST', '/commission-policies/figures', 'arjun', { name: 'customer Rating', unit: 'number', over: 'sum' }), 409, /already a figure/); await no(req('POST', '/commission-policies/figures', 'arjun', { name: 'Sales', unit: 'number', over: 'sum' }), 409)
  const p = await active(u, { logic: { steps: [f('Commission', 'IF(Customer rating >= 4, 300, 0)')], earned: 'Commission' } }); await calc(); assert.equal((await rows(u)).length, 0, 'no rating, no commission')
  const m = month(-1).slice(0, 7), put = (value: string, who = 'arjun') => req('PUT', `/commission-targets/figures/${m}`, who, { values: [{ figureId: fig.id, userId: u, value }] })
  await no(put('high'), 400); assert.equal((await ok(put('4.5'))).values[0].value, '4.5')
  const r = (await rows(u))[0]!; assert.deepEqual([r.kind, r.calculated, r.released, r.periodStart], ['period', '300.00', '300.00', month(-1)]); assert.equal((await approve(u)).total, '300.00')
  await no(req('DELETE', `/commission-policies/figures/${fig.id}`, 'arjun'), 409); assert.equal((await get('/commission-policies/figures')).own[0].usedBy[0], p.name)
  const spare = await post('/commission-policies/figures', { name: 'Attendance', unit: 'percent', over: 'average' }); await ok(req('DELETE', `/commission-policies/figures/${spare.id}`, 'arjun'))
  // everyone else is kept out, by the server and not only the screen
  for (const who of ['aisha', 'yousuf', 'mariam']) { await no(put('5', who), 403); await no(req('POST', '/commission-policies/figures', who, { name: 'Mine', unit: 'number', over: 'sum' }), 403); await no(req('GET', `/commission-targets/figures/${m}`, who), 403); await no(req('POST', '/commission-policies/check', who, { logic: overdue().logic, byShare: true, values: {} }), 403) }
  await no(req('POST', '/commission-policies/figures', 'omar', { name: 'Mine', unit: 'number', over: 'sum' }), 403); await ok(req('GET', '/commission-policies/figures', 'layla'))
})

test('a rule is checked while it is built, tested on past months, and refused with the reason when it cannot work', async () => {
  const u = await seller('Tariq'), c = await post('/commission-policies/check', { logic: overdue().logic, byShare: true, values: { 'Gross profit': '100000', 'Overdue collected %': '70' } })
  assert.deepEqual([c.problems, c.earned, c.share, c.formulas[0]], [[], '5000.00', '0.7', '[Gross profit] * 5%'])
  const bad = await post('/commission-policies/check', { logic: { steps: [f('Pay', 'Profits * 5%')], earned: 'Pay' }, byShare: false, values: {} }); assert.equal(bad.problems[0].step, 0); assert.match(bad.problems[0].text, /"Profits" is not a figure/)
  await no(req('POST', '/commission-policies', 'arjun', body(u, { logic: { steps: [f('Pay', 'Profits * 5%')], earned: 'Pay' } })), 400, /not a figure/)
  await no(req('POST', '/commission-policies', 'arjun', body(u, { logic: { steps: [f('Pay', 'Target * 5%')], earned: 'Pay' } })), 400, /target/i)
  await no(req('POST', '/commission-policies', 'arjun', body(u, { logic: { ...overdue().logic, share: null }, release: { on: 'logic' } })), 400)
  const old = await sell(u, 1000, month(-3), 0); await sell(u, 10000, month(-2, 10)); await pay(old, '735.00', month(-2, 15))
  const count = async () => (await owner.query('SELECT (SELECT count(*) FROM commission_earning) + (SELECT count(*) FROM audit_log) AS n')).rows[0]!.n, was = await count()
  const t = await post('/commission-policies/simulate', { policies: [{ policy: body(u, overdue()) }], data: 'history', from: month(-2), to: month(-1, 0) })
  assert.equal(t.policies[0].total, '500.00'); assert.equal(t.policies[0].released, '350.00'); assert.equal(t.policies[0].people[0].logic.releases[0].share, '0.7'); assert.equal(await count(), was, 'a test leaves nothing behind')
})

test('returns lower it; policies of ready methods are not touched by custom logic beside them', async () => {
  const u = await seller('Samir'), v = await seller('Rana')
  await active(u, { logic: { steps: [f('Commission', 'Sales * 10%')], earned: 'Commission' } }); await active(v, { components: [{ method: 'sales', rate: '10' }] })
  for (const x of [u, v]) { const inv = await sell(x, 0, month(0), 180, { lines: [{ sku: 'LED-12', qty: 4, unitPrice: '100' }] }); await ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, 'layla', { date: today(), reason: 'Damaged goods', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })) }
  await calc(); const total = async (x: string) => (await rows(x)).reduce((s, r) => s + Number(r.calculated), 0)
  assert.equal(await total(u), 30); assert.equal(await total(v), 30)
})

test('a calculation day and a payment day: last month on the 9th, overdue as of that day, paid on the 10th', async () => {
  const u = await seller('Qadir'), days = { on: 'logic', calcDay: 9, payDay: 10 }, passed = Number(today().slice(8)) >= 9
  const p = await active(u, { ...overdue(), release: days }); assert.deepEqual([p.config.release.calcDay, p.config.release.payDay], [9, 10])
  const old = await sell(u, 1000, month(-3), 0); await sell(u, 10000, month(-2, 10)); await sell(u, 2000, month(0))
  await pay(old, '525.00', month(-2, 15)); await pay(old, '210.00', month(-1, 9)); await pay(old, '315.00', month(-1, 10)); await calc()
  const of = async (m: string) => (await rows(u)).find(x => x.periodStart === m)!
  let r = await of(month(-2)); assert.equal(r.calculated, '500.00'); assert.equal(r.detail.logic.releases[0].share, '0.7', '525 and 210 of 1,050, not the 315 of the day after'); assert.equal(r.detail.logic.releases[0].on, month(-1, 9))
  assert.equal(r.released, passed ? '500.00' : '350.00'); assert.equal(r.detail.payOn, passed ? month(0, 10) : month(-1, 10))
  r = await of(month(0)); assert.deepEqual([r.calculated, r.released, r.eligibility, r.approval, r.detail.calcOn, r.detail.payOn], ['100.00', '0.00', 'Waiting for the calculation day', 'Not due yet', month(1, 9), month(1, 10)])
  await no(req('POST', '/commission-policies', 'arjun', body(u, { components: [{ method: 'sales', rate: '1' }], release: { on: 'full', payDay: 10 } })), 400, /calculation day/); await no(req('POST', '/commission-policies', 'arjun', body(u, { components: [{ method: 'sales', rate: '1' }], release: { on: 'full', calcDay: 32 } })), 400, /1 to 31/)
  const t = (await post('/commission-policies/simulate', { policies: [{ policy: body(u, { ...overdue('drop'), release: days }) }], data: 'history', from: month(-2), to: month(-1, 0) })).policies[0]; assert.deepEqual([t.total, t.released], ['500.00', '350.00'])
  // approved, then prepared ahead for the payment day: it can be submitted when that day comes, or sooner with its date changed
  await approve(u); const ahead = month(1, 10)
  await owner.query(`UPDATE commission_earning SET detail = detail || jsonb_build_object('payOn', $2::text) WHERE user_id=$1 AND approved <> 0`, [u, ahead])
  const owed = (await get('/commission-settlements')).owed.find((o: R) => o.userId === u); assert.equal(owed.payOn, ahead)
  const settle = (date: string, who = 'arjun') => req('POST', '/commission-settlements', who, { userIds: [u], method: 'payment', bankAccount: '1110', date })
  await no(settle(month(1, 11)), 400, /after the payment day/); for (const who of ['aisha', 'yousuf', 'omar']) await no(settle(today(), who), 403)
  const s = (await ok(settle(ahead))).settlements[0]; assert.deepEqual(s.actions, ['edit', 'discard'], 'no Submit before its day'); await no(req('POST', `/commission-settlements/${s.id}/submit`, 'arjun', {}), 409, /Submit it on that day/)
  await ok(req('PUT', `/commission-settlements/${s.id}`, 'arjun', { method: 'payment', bankAccount: '1110', date: today() })); const paid = (await post(`/commission-settlements/${s.id}/submit`)).settlement; assert.equal(paid.status, 'Paid'); assert.equal(paid.total, passed ? '500.00' : '350.00')
})

test('overhead comes off the profit, after VAT and a return are out of it', async () => {
  const u = await seller('Omnia'), v = await seller('Badr'); await active(u, { components: [{ method: 'profit', rate: '10' }], overhead: { of: 'sales', percent: '10' } }); await active(v, { components: [{ method: 'profit', rate: '10' }] })
  for (const x of [u, v]) { const inv = await sell(x, 0, month(0), 180, { lines: [{ sku: 'LED-12', qty: 4, unitPrice: '100' }] }); await ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, 'layla', { date: today(), reason: 'Damaged goods', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })) }
  await calc(); const [a, b] = [(await rows(u))[0]!, (await rows(v))[0]!]
  assert.equal(b.sales, '300.00', 'three kept, before VAT'); assert.equal(a.profit, b.profit); assert.equal(Number(b.calculated), Math.round(Number(b.profit) * 10) / 100)
  assert.equal(a.detail.overhead.amount, '30.00'); assert.equal(Number(a.calculated), Math.round((Number(a.profit) - 30) * 10) / 100)
  await no(req('POST', '/commission-policies', 'arjun', body(u, { components: [{ method: 'profit', rate: '10' }], overhead: { of: 'sales', percent: '0' } })), 400, /overhead/)
})
