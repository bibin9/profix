import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { allowCurrencies, login, PW, setup } from './helpers.js'
import { withCompany, type Db } from '../src/db.js'
import { runCalculation } from '../src/commission/service.js'
import { today } from '../src/stock.js'

/* Sales Commission Management (28 Dec) on real documents: policies set up through the API alone, sales, receipts, returns, cheques and
   currencies, approval, payment by bank and payroll, the ledger, versions, roles, branches and companies.
   Layla (Owner), Arjun and Nadia (Finance), Aisha (Sales), Omar (Branch Manager, Dubai), Yousuf (Warehouse), Mariam (HR). */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}, ids: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const req = (method: Method, url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re) }
const get = (url: string, who = 'arjun') => ok(req('GET', url, who)), post = (url: string, body: object = {}, who = 'arjun') => ok(req('POST', url, who, body))
const month = (k: number) => { const t = today(); return new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 + k, 1)).toISOString().slice(0, 10) }
const M0 = month(0), M1 = month(-1), M2 = month(-2)
const config = (o: R = {}): R => ({ components: [{ method: 'sales', rate: '10' }], scope: {}, frequency: 'monthly', release: { on: 'invoice' }, conditions: {}, ...o })
let k = 0
const make = (o: R = {}, more: R = {}) => post('/commission-policies', { name: `Policy ${++k}`, priority: 100 + k, effectiveFrom: M2, config: config(o), ...more })
/** A policy for one salesman of its own, in use. */
const active = async (userId: string, o: R = {}, more: R = {}) => { const p = await make({ ...o, scope: { salesmen: [userId], ...o.scope } }, more); return post(`/commission-policies/${p.id}/activate`) }
const seller = async (name: string, branches: unknown = 'all') => (await ok(req('POST', '/users', 'layla', { email: `${name.toLowerCase()}@marwacoast.example`, name, roleId: 'sales', branches, password: PW }))).id as string
const customer = async () => (await ok(req('POST', '/customers', 'layla', { name: `Commission Client ${++k}`, city: 'Dubai', creditDays: 180 }))).id as string
const sell = async (userId: string, amount: number, o: R = {}) => { const customerId = o.customerId ?? await customer(); return { ...await ok(req('POST', '/sales-invoices', 'layla', { salesmanId: userId, customerId, date: M0, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'SRV-C', qty: 1, unitPrice: String(amount) }], ...o })), customerId } as R }
const pay = (inv: R, amount: string, date = today()) => post('/customer-receipts', { customerId: inv.customerId, date, bankAccount: '1110', amount, allocations: [{ invoiceId: inv.id, amount }] })
const calc = (who = 'arjun') => post('/commission-processing/calculate', {}, who)
const rows = async (userId: string, who = 'arjun') => (await get(`/commission-processing?userId=${userId}`, who)).rows as R[]
const sum = (xs: R[], f: string) => xs.reduce((s, x) => s + Number(x[f]), 0).toFixed(2)
/** Prepare, submit (Arjun) and approve (Nadia) everything ready for a salesman. */
const approve = async (userId: string) => { const s = (await post('/commission-processing/sheets', { userIds: [userId] })).sheets[0]; await post(`/commission-approvals/${s.id}/submit`); return (await post(`/commission-approvals/${s.id}/approve`, {}, 'nadia')).sheet as R }
const bal = async (account: string) => Number((await owner.query(`SELECT COALESCE(sum(debit-credit),0) AS v FROM journal_line WHERE company_id='marwa' AND account=$1`, [account])).rows[0]!.v)
let EXP = '', PAY = ''

before(async () => {
  ({ app, db, owner, teardown } = await setup()); await allowCurrencies(owner)
  for (const u of ['layla', 'aisha', 'arjun', 'mariam', 'yousuf']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['nadia', 'Nadia Aziz', 'finance', 'all']] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C[u] = await login(app, `${u}@marwacoast.example`)
  }
  for (const u of (await req('GET', '/users', 'layla')).json() as R[]) ids[String(u.email).split('@')[0]!] = u.id
  await ok(req('POST', '/items', 'layla', { sku: 'SRV-C', name: 'Site service', uom: 'PCS', kind: 'service', brand: 'Generic', salePrice: '100' }))
  const s = (await get('/commission-policies')).setting; EXP = s.expenseAccount; PAY = s.payableAccount; assert.ok(EXP && PAY, 'the chart of accounts has both')
})
after(async () => teardown?.())

test('a policy is set up, tested and activated through the screens alone; what is wrong with it is said', async () => {
  const sam = await seller('Sam'), slabs = [{ from: 0, to: 50000, rate: 1 }, { from: 40000, to: '', rate: 2 }]
  await no(req('POST', '/commission-policies', 'arjun', { name: 'Bad', priority: 1, effectiveFrom: M0, config: config({ components: [{ method: 'slab', measure: 'amount', mode: 'flat', basis: 'sales', slabs }] }) }), 400, /overlap/)
  await no(req('POST', '/commission-policies', 'arjun', { name: 'Bad', priority: 1, effectiveFrom: M0, config: config({ scope: { salesmen: ['nobody'] } }) }), 400, /not in your lists/)
  const p = await make({ scope: { salesmen: [sam] } }); assert.equal(p.status, 'Draft'); assert.deepEqual(p.actions, ['edit', 'duplicate', 'activate', 'delete'])
  const inv = await sell(sam, 1000); await no(req('POST', '/commission-processing/calculate', 'yousuf', {}), 403)
  // the simulator says what it would pay, and leaves nothing behind
  const count = async () => (await owner.query(`SELECT (SELECT count(*) FROM commission_earning) + (SELECT count(*) FROM journal) + (SELECT count(*) FROM commission_calculation) + (SELECT count(*) FROM audit_log) AS n`)).rows[0]!.n, before = await count()
  const t = await post('/commission-policies/simulate', { policies: [{ id: p.id }, { policy: { name: 'Other', priority: 1, effectiveFrom: M0, config: config({ components: [{ method: 'fixed', per: 'invoice', amount: 40 }], scope: { salesmen: [sam] } }) } }], data: 'history', from: M0, to: today() })
  assert.deepEqual(t.policies.map((x: R) => x.total), ['100.00', '40.00']); assert.equal(t.policies[0].rows[0].docNo, inv.docNo); assert.equal(await count(), before)
  const s = await post('/commission-policies/simulate', { policies: [{ id: p.id }], data: 'sample', from: M0, to: today(), samples: [{ date: M0, userId: sam, sales: '5000', cost: '4000', returned: '1000', paid: '50' }] }); assert.equal(s.policies[0].total, '400.00')
  const a = await post(`/commission-policies/${p.id}/activate`); assert.equal(a.status, 'Active'); assert.deepEqual(a.actions, ['edit', 'duplicate', 'deactivate']); await no(req('POST', `/commission-policies/${p.id}/activate`, 'arjun'), 409); await no(req('DELETE', `/commission-policies/${p.id}`, 'arjun'), 409, /inactive instead/)
  const r = await rows(sam); assert.equal(r.length, 1); assert.deepEqual([r[0]!.calculated, r[0]!.released, r[0]!.calculation, r[0]!.eligibility, r[0]!.approval, r[0]!.settlement], ['100.00', '100.00', 'Calculated', 'Released', 'Ready for approval', 'Not due yet'])
  const d = await make(); assert.ok(await ok(req('DELETE', `/commission-policies/${d.id}`, 'arjun'))); await no(req('GET', `/commission-policies/${d.id}`, 'arjun'), 404)
})

test('10% of profit released on full payment: part paid waits; a reversed receipt takes the release back; approved, booked once, paid once', async () => {
  const u = await seller('Hana'); await active(u, { components: [{ method: 'profit', rate: 10 }], release: { on: 'full' } })
  const inv = await sell(u, 0, { lines: [{ sku: 'LED-12', qty: 5, unitPrice: '100' }] }); await calc()
  const cost = Number((await owner.query('SELECT sum(delivered_value) AS v FROM sales_invoice_line WHERE invoice_id=$1', [inv.id])).rows[0]!.v), due = ((500 - cost) * 0.1).toFixed(2); assert.ok(cost > 0)
  let r = (await rows(u))[0]!; assert.equal(r.calculated, due); assert.deepEqual([r.released, r.eligibility, r.approval], ['0.00', 'Waiting for payment', 'Not due yet'])
  await no(req('POST', '/commission-processing/sheets', 'arjun', { userIds: [u] }), 409, /Nothing is ready/)
  await pay(inv, '200.00'); await calc(); assert.equal((await rows(u))[0]!.released, '0.00')
  const rest = await pay(inv, '325.00'); await calc(); assert.equal((await rows(u))[0]!.released, due)
  await post(`/settlements/customer-receipts/${rest.id}/reverse`, { reason: 'Entered twice' }); await calc(); assert.equal((await rows(u))[0]!.released, '0.00')
  await pay(inv, '325.00'); await calc(); assert.equal((await calc()).changed, 0, 'a second run changes nothing')
  const e0 = await bal(EXP), p0 = await bal(PAY), s = await approve(u); assert.equal(s.status, 'Approved'); assert.equal(s.total, due); assert.equal(s.journals.length, 1)
  assert.equal((await bal(EXP) - e0).toFixed(2), due); assert.equal((p0 - await bal(PAY)).toFixed(2), due)
  await no(req('POST', `/commission-approvals/${s.id}/approve`, 'nadia'), 409, /already approved/); await no(req('POST', '/commission-processing/sheets', 'arjun', { userIds: [u] }), 409)
  // paid from the bank
  const bank = await bal('1110'), c = (await post('/commission-settlements', { userIds: [u], method: 'payment', date: today(), bankAccount: '1110', reference: 'TT 9' })).settlements[0]; assert.deepEqual([c.status, c.actions], ['Draft', ['submit', 'edit', 'discard']]); assert.equal(await bal('1110'), bank, 'a draft moves nothing')
  await no(req('POST', '/commission-settlements', 'nadia', { userIds: [u], method: 'payment', date: today(), bankAccount: '1110' }), 409, /no approved commission left/)
  const done = (await post(`/commission-settlements/${c.id}/submit`)).settlement; assert.deepEqual([done.status, done.actions], ['Paid', ['cancel']]); assert.equal((bank - await bal('1110')).toFixed(2), due); assert.equal((await bal(PAY)).toFixed(2), p0.toFixed(2)); assert.equal((await bal(EXP) - e0).toFixed(2), due, 'the expense is booked once')
  await no(req('POST', `/commission-settlements/${c.id}/submit`, 'arjun'), 409); r = (await rows(u))[0]!; assert.equal(r.settlement, 'Settled')
  // cancelled: owed again, the bank and the payable are put back
  await no(req('POST', `/commission-settlements/${c.id}/cancel`, 'arjun', {}), 400, /Say why/); await post(`/commission-settlements/${c.id}/cancel`, { reason: 'Wrong account' }); assert.equal((await bal('1110')).toFixed(2), bank.toFixed(2)); assert.equal((await rows(u))[0]!.settlement, 'Not settled')
})

test('partial collection releases in step; a cheque counts when it clears', async () => {
  const u = await seller('Karim'); await active(u, { release: { on: 'partial' } }); const inv = await sell(u, 1000); await pay(inv, '262.50'); await calc(); assert.equal((await rows(u))[0]!.released, '25.00'); assert.equal((await rows(u))[0]!.eligibility, 'Part released')
  const s = await approve(u); assert.equal(s.total, '25.00')
  const q = await post('/pdcs/receive', { customerId: inv.customerId, chequeNo: '777001', bankName: 'Emirates NBD', chequeDate: today(), amount: '787.50', invoiceIds: [inv.id] }); await calc(); assert.equal((await rows(u))[0]!.released, '25.00', 'a cheque in hand is not money yet')
  for (const step of ['deposit', 'clear']) await post(`/pdcs/${q.id}/${step}`, { bankAccount: '1110', date: today() }); await calc(); const r = (await rows(u))[0]!; assert.equal(r.released, '100.00'); assert.equal(r.approval, 'Change to approve')
  assert.equal((await approve(u)).total, '75.00', 'only the difference is approved')
})

test('returns: before approval the figure goes down; after it, the difference is taken back on the next sheet and comes off the next payment', async () => {
  const u = await seller('Nour'); await active(u); const inv = await sell(u, 0, { lines: [{ sku: 'LED-12', qty: 4, unitPrice: '100' }] })
  const back = (qty: number) => ok(req('POST', `/sales-invoices/${inv.id}/credit-note`, 'layla', { date: today(), reason: 'Damaged goods', lines: [{ lineNo: 1, qty, returnQty: qty }] }))
  await back(1); await calc(); assert.equal((await rows(u))[0]!.calculated, '30.00'); await approve(u); await back(3); await calc()
  const r = (await rows(u))[0]!; assert.deepEqual([r.calculated, r.approved, r.calculation, r.approval], ['0.00', '30.00', 'Reversed', 'Change to approve']); const e = await bal(EXP), s = await approve(u); assert.equal(s.total, '-30.00'); assert.equal((await bal(EXP) - e).toFixed(2), '-30.00')
  assert.equal((await get('/commission-reports/corrections?userId=' + u)).rows[0].what, 'Taken back'); assert.equal((await get('/commission-settlements')).owed.some((o: R) => o.userId === u), false)
})

test('figures that change while a sheet waits: it cannot be approved as it was; take it back, refresh, submit again', async () => {
  const u = await seller('Dalia'); await active(u); await sell(u, 1000); await calc(); const s = (await post('/commission-processing/sheets', { userIds: [u] })).sheets[0]; await post(`/commission-approvals/${s.id}/submit`)
  await no(req('POST', `/commission-approvals/${s.id}/approve`, 'arjun'), 403, /Someone else/)
  await ok(req('PUT', `/commission-processing/shares/${(await rows(u))[0]!.refId}`, 'arjun', { reason: 'Sold together', shares: [{ userId: u, percent: 60 }, { userId: ids.aisha, percent: 40 }] })); assert.equal((await rows(u))[0]!.calculated, '60.00')
  await no(req('POST', `/commission-approvals/${s.id}/approve`, 'nadia'), 409, /changed since/); await post(`/commission-approvals/${s.id}/recall`); await post(`/commission-approvals/${s.id}/refresh`); await post(`/commission-approvals/${s.id}/submit`); assert.equal((await post(`/commission-approvals/${s.id}/approve`, {}, 'nadia')).sheet.total, '60.00')
  await no(req('PUT', `/commission-processing/shares/${(await rows(u))[0]!.refId}`, 'arjun', { reason: 'Wrong', shares: [{ userId: u, percent: 60 }] }), 400, /come to 60%/)
})

test('rejected commission waits until someone sends it again; many sheets are decided at once, each on its own', async () => {
  const a = await seller('Faris'), b = await seller('Ghada'); for (const u of [a, b]) { await active(u); await sell(u, 500) } await calc()
  const s = (await post('/commission-processing/sheets', { userIds: [a, b] })).sheets as R[], all = s.map(x => x.id); assert.equal(s.length, 2); assert.equal((await post('/commission-approvals/many', { ids: all, step: 'submit' })).done, 2)
  await no(req('POST', '/commission-approvals/many', 'nadia', { ids: all, step: 'reject' }), 400, /Say why/); assert.equal((await post('/commission-approvals/many', { ids: [...all, 'gone'], step: 'reject', reason: 'Check the prices' }, 'nadia')).results.filter((x: R) => !x.ok).length, 1)
  const r = (await rows(a))[0]!; assert.equal(r.approval, 'Rejected'); await no(req('POST', '/commission-processing/sheets', 'arjun', { userIds: [a, b] }), 409)
  await post('/commission-processing/send-again', { ids: [r.id, (await rows(b))[0]!.id], reason: 'Prices checked' }); const n = (await post('/commission-processing/sheets', { userIds: [a, b] })).sheets as R[]; await post('/commission-approvals/many', { ids: n.map(x => x.id), step: 'submit' }); assert.equal((await post('/commission-approvals/many', { ids: n.map(x => x.id), step: 'approve' }, 'nadia')).done, 2)
})

test('a change makes a new version: approved months keep theirs; recalculating one needs a reason and brings the difference for approval', async () => {
  const u = await seller('Basil'), p = await active(u); await sell(u, 1000, { date: M1 }); await sell(u, 1000); await calc(); await approve(u)
  const edit = (rate: number, more: R = {}, rev = 1) => req('PUT', `/commission-policies/${p.id}`, 'arjun', { name: p.name, priority: p.priority, effectiveFrom: p.effectiveFrom, config: { ...p.config, components: [{ method: 'sales', rate }] }, rev, ...more })
  await no(edit(20), 400, /Say why/); await no(edit(20, { reason: 'New year rates', appliesFrom: M1.slice(0, 8) + '15' }), 400, /first day/)
  const v = await ok(edit(20, { reason: 'New year rates', appliesFrom: M1 })); assert.equal(v.versionNo, 2); assert.equal(v.versions.length, 2); await no(edit(30, { reason: 'Late save' }), 409)
  assert.equal(sum(await rows(u), 'calculated'), '200.00', 'both months are approved, so they stay')
  await sell(u, 100); await calc(); assert.equal(sum(await rows(u), 'calculated'), '210.00', 'a new sale in an approved month follows the same version')
  await no(req('POST', `/commission-policies/${p.id}/recalculate`, 'arjun', { periodStart: M1 }), 400, /Say why/); await no(req('POST', `/commission-policies/${p.id}/recalculate`, 'aisha', { periodStart: M1, reason: 'Please' }), 403)
  await post(`/commission-policies/${p.id}/recalculate`, { periodStart: M1, reason: 'Agreed with Basil' }); const by = Object.fromEntries((await rows(u)).filter(x => x.sales === '1000.00').map(x => [x.periodStart, [x.versionNo, x.calculated, x.approved]]))
  assert.deepEqual(by, { [M1]: [2, '200.00', '100.00'], [M0]: [1, '100.00', '100.00'] }); const h = (await get(`/commission-policies/${p.id}`)).history as R[]; assert.ok(h.some(x => x.action === 'recalculate' && x.after.reason === 'Agreed with Basil')); const up = h.find(x => x.action === 'update')!; assert.equal(up.before.components[0].rate, '10'); assert.equal(up.after.components[0].rate, '20'); assert.equal(up.by, 'Arjun Menon')
  await post(`/commission-policies/${p.id}/deactivate`); assert.equal((await approve(u)).total, '110.00', 'the rest of what was earned while it was in use')
})

test('sales in another currency at the rate they were posted at; adjustments need a reason and go through approval', async () => {
  const u = await seller('Yara'); await active(u, { release: { on: 'full' } }); const inv = await sell(u, 370, { fx: { currency: 'USD', rate: '3.70' } }); await calc(); const r = (await rows(u))[0]!; assert.deepEqual([r.sales, r.calculated, r.released, r.detail.currency], ['370.00', '37.00', '0.00', 'USD'])
  await ok(req('POST', '/customer-receipts/foreign', 'arjun', { invoiceId: inv.id, amount: String(inv.fxTotal ?? 105), rate: '3.60', bankAccount: '1110' })); await calc(); assert.equal((await rows(u))[0]!.released, '37.00', 'the rate on the day it was paid does not matter')
  const adj = (o: R = {}, who = 'arjun') => req('POST', '/commission-processing/adjustments', who, { userId: u, date: today(), branchId: 'BR-DXB', amount: '-7', reason: 'Advance given in cash', ...o })
  await no(adj({ reason: '' }), 400, /reason/i); await no(adj({ amount: 0 }), 400, /above zero to add/); await no(adj({}, 'aisha'), 403); const a = await ok(adj()); assert.match(a.docNo, /^ADJ/); assert.equal(a.calculation, 'Adjusted by hand'); const b = await ok(adj({ amount: 5 })); await ok(req('DELETE', `/commission-processing/adjustments/${b.id}`, 'arjun'))
  assert.equal((await approve(u)).total, '30.00'); await no(req('DELETE', `/commission-processing/adjustments/${a.id}`, 'arjun'), 409, /Enter another/)
  await no(req('POST', '/commission-processing/adjustments', 'arjun', { userId: ids.arjun, date: today(), branchId: 'BR-DXB', amount: 5, reason: 'Mine' }), 403, /your own/)
})

test('booked as it is earned, or when it is paid: a change of stage books only the difference; settings are checked', async () => {
  const u = await seller('Zain'), set = (o: R, who = 'arjun') => req('PUT', '/commission-policies/settings', who, { expenseAccount: EXP, payableAccount: PAY, stage: 'approved', settleBy: 'payroll', auto: true, ...o }); await active(u); await sell(u, 1000)
  await no(set({ expenseAccount: '1110' }), 400, /expense account/); await no(set({ payableAccount: '2100' }), 409, /still owed/); await no(set({}, 'aisha'), 403)
  const expected = async (col: string) => Number((await owner.query(`SELECT sum(${col}) AS v FROM commission_earning WHERE company_id='marwa'`)).rows[0]!.v).toFixed(2), first = await bal(EXP), start = Number(await expected('booked')), held = async () => (await bal(EXP) - first + start).toFixed(2)
  await calc(); await ok(set({ stage: 'earned' })); assert.equal(await held(), await expected('released')); await sell(u, 100); await calc(); assert.equal(await held(), await expected('released')); await approve(u); assert.equal(await held(), await expected('released'), 'approval books nothing more')
  await ok(set({ stage: 'settled' })); assert.equal(await held(), await expected('settled')); const s = (await post('/commission-settlements', { userIds: [u], method: 'payment', date: today(), bankAccount: '1110' })).settlements[0]; await post(`/commission-settlements/${s.id}/submit`); assert.equal(await held(), await expected('settled'))
  await ok(set({ stage: 'approved' })); assert.equal(await held(), await expected('approved')); const b = await owner.query(`SELECT sum(debit) - sum(credit) AS d FROM journal_line`); assert.equal(Number(b.rows[0]!.d), 0)
})

test('paid with payroll: on the payslip once, cleared from the payable, and Paid when the payroll is approved', async () => {
  await active(ids.aisha!, {}, { priority: 5 }); await sell(ids.aisha!, 2000); await calc(); await approve(ids.aisha!); const noEmp = await seller('Rami'); await active(noEmp); await sell(noEmp, 100); await calc(); await approve(noEmp)
  await no(req('POST', '/commission-settlements', 'arjun', { userIds: [noEmp], method: 'payroll', date: today() }), 409, /no active employee/)
  const c = (await post('/commission-settlements', { userIds: [ids.aisha], method: 'payroll', date: today() })).settlements[0], m = today().slice(0, 7); let run = await post('/payroll', { month: m }, 'mariam'); const mine = (r: R) => r.lines.find((l: R) => l.name.startsWith('Aisha')).commission; const base = Number(mine(run))
  await post(`/commission-settlements/${c.id}/submit`); await no(req('POST', `/payroll/${run.id}/approve`, 'arjun', {}), 409, /Recalculate/); run = await post(`/payroll/${run.id}/recalc`, {}, 'mariam'); assert.equal((Number(mine(run)) - base).toFixed(2), c.total); assert.equal((await rows(ids.aisha!))[0]!.settlement, 'In payroll')
  const p = await bal(PAY), e = await bal(EXP); await post(`/payroll/${run.id}/approve`); assert.equal((await bal(PAY) - p).toFixed(2), (Number(c.total) + base).toFixed(2)); assert.equal((await bal(EXP)).toFixed(2), e.toFixed(2)); const done = await get(`/commission-settlements/${c.id}`); assert.deepEqual([done.status, done.payrollNo, done.actions], ['Paid', run.docNo, []])
  const st = await get(`/commission-reports/statement?userId=${ids.aisha}&from=${M2}&to=${today()}`, 'aisha'); assert.equal(st.closing, '0.00'); assert.equal(st.lines.at(-1).what, 'Paid with payroll')
})

test('Sales Commissions and commission policies never pay the same sale twice', async () => {
  const u = await seller('Tariq'); await ok(req('PUT', `/commission-plans/${u}`, 'arjun', { rate: '3', basis: 'revenue' })); await active(u, { scope: { branches: [] } }, { effectiveFrom: M0 }); await sell(u, 1000); await calc()
  const line = async () => (await get(`/commissions?month=${M0.slice(0, 7)}`)).lines.find((l: R) => l.userId === u); assert.equal((await line()).commission, '30.00'); await approve(u); assert.equal(Number((await line())?.commission ?? 0), 0, 'approved here, so not there')
})

test('who sees and does what: own only for a salesperson, own branch for a branch manager, nothing for the rest; each company alone', async () => {
  const mine = await get('/commission-processing', 'aisha'); assert.ok(mine.rows.length > 0); assert.ok(mine.rows.every((r: R) => r.userId === ids.aisha)); const d = await get(`/commission-dashboard?from=${M2}&to=${today()}`, 'aisha'); assert.equal(d.all, false); assert.deepEqual(d.rows.map((r: R) => r.userId), [ids.aisha])
  await no(req('GET', `/commission-reports/statement?userId=${ids.arjun}&from=${M2}&to=${today()}`, 'aisha'), 403); const pol = await get('/commission-policies', 'aisha'); assert.ok(pol.rows.every((x: R) => !x.actions.length && x.status === 'Active')); assert.ok(pol.rows.some((x: R) => x.config.scope.salesmen.includes(ids.aisha))); assert.ok(!pol.rows.some((x: R) => x.config.scope.salesmen.length && !x.config.scope.salesmen.includes(ids.aisha)))
  for (const [m, u] of [['POST', '/commission-policies'], ['POST', '/commission-policies/simulate'], ['POST', '/commission-processing/calculate'], ['POST', '/commission-processing/sheets'], ['POST', '/commission-settlements']] as const) for (const who of ['aisha', 'omar', 'yousuf', 'mariam']) { const r = await req(m, u, who, {}); assert.ok([400, 403].includes(r.statusCode), `${who} ${u} ${r.statusCode}`); if (u !== '/commission-settlements' && u !== '/commission-processing/sheets') assert.equal(r.statusCode, 403, `${who} ${u}`) }
  for (const u of ['processing', 'approvals', 'settlements', 'reports', 'policies']) await no(req('GET', `/commission-${u}`, 'mariam'), 403)
  const omar = await get('/commission-processing', 'omar'); assert.ok(omar.rows.length && omar.rows.every((r: R) => r.branchId === 'BR-DXB')); assert.equal(omar.rights.process, false); assert.equal((await get('/commission-approvals', 'omar')).rows.length, 0)
  await ok(req('POST', '/companies', 'layla', { name: 'Marwa Coast Electricals', trn: '100000000000099', owner: { name: 'Omar Haddad', email: 'oh@marwaelectric.example', password: 'Electric-2026' }, branch: { code: 'ajm', name: 'Ajman', city: 'Ajman' } }))
  await owner.query(`UPDATE app_user SET must_change_pw=false WHERE email='oh@marwaelectric.example'`); C.other = await login(app, 'oh@marwaelectric.example', 'Electric-2026'); assert.equal((await get('/commission-policies', 'other')).rows.length, 0); assert.equal((await get('/commission-processing', 'other')).rows.length, 0)
  const some = (await get('/commission-policies')).rows[0].id; await no(req('GET', `/commission-policies/${some}`, 'other'), 404); await no(req('POST', `/commission-policies/${some}/deactivate`, 'other'), 404)
})

test('Process Setup can hold a sheet for approvals first; the approver finds it in My Tasks', async () => {
  const rule = { id: 'r-com', name: 'Commission check', gate: 'commission.submit', conditions: {}, levels: [{ name: '', need: 'any', users: [ids.mariam] }] }
  await get('/process/setup', 'layla')
  await ok(req('PUT', '/process/templates/pt-books/draft', 'layla', { definition: { approvals: [rule] } })); await post('/process/templates/pt-books/publish', { note: 'test' }, 'layla'); const u = await seller('Lina'); await active(u); await sell(u, 1000); await calc()
  const s = (await post('/commission-processing/sheets', { userIds: [u] })).sheets[0]; const w = (await post(`/commission-approvals/${s.id}/submit`)).sheet; assert.ok(w.approval, JSON.stringify(w)); assert.deepEqual([w.status, w.approval.status], ['Draft', 'pending']); await no(req('POST', `/commission-approvals/${s.id}/approve`, 'nadia'), 409)
  const t = (await get('/approvals/tasks?box=mine', 'mariam')).rows.find((x: R) => x.docType === 'commission'); assert.ok(t); await get(`/approvals/tasks/commission/${s.id}`, 'mariam'); await post(`/approvals/${t.requestId ?? t.id}/approve`, {}, 'mariam'); assert.equal((await get(`/commission-approvals/${s.id}`)).status, 'Submitted')
  const n = (await get('/approvals/tasks?box=mine', 'nadia')).rows as R[]; assert.ok(n.some(x => JSON.stringify(x).includes(s.docNo)), 'the commission approval itself is a task'); await post(`/commission-approvals/${s.id}/approve`, {}, 'nadia')
})

test('worked out by itself; dashboard and reports agree with the earnings', async () => {
  const u = await seller('Vera'); await active(u, { target: { source: 'targets', metric: 'sales' }, components: [{ method: 'target', reach: 50, pay: 'rate', rate: 10 }] }); await owner.query(`INSERT INTO salesman_target (company_id, user_id, month, amount) VALUES ('marwa',$1,$2,1000)`, [u, M0.slice(0, 7)]); await sell(u, 600)
  const due = (await owner.query(`SELECT commission_companies_due() AS id`)).rows.map(r => r.id); await owner.query(`UPDATE commission_setting SET last_run_at = now() - interval '2 hours'`); assert.ok(Array.isArray(due)); assert.deepEqual((await db.query(`SELECT commission_companies_due() AS id`)).rows.map((r: R) => r.id), ['marwa'])
  await withCompany(db, 'marwa', tx => runCalculation(tx, { companyId: 'marwa', userId: null }, { how: 'automatic' })); assert.equal((await rows(u))[0]!.calculated, '60.00'); assert.deepEqual((await db.query(`SELECT commission_companies_due() AS id`)).rows, [])
  const d = await get(`/commission-dashboard?from=${M0}&to=${today()}`), v = d.rows.find((x: R) => x.userId === u); assert.deepEqual([v.sales, v.target, v.estimated, v.pendingApproval], ['600.00', '1000.00', '60.00', '60.00']); assert.equal(d.trend.length, 12); const all = (await get(`/commission-reports?from=${M0}&to=${today()}`)).rows; assert.equal(sum(all, 'calculated'), sum(d.rows, 'estimated'))
  assert.equal((await get(`/commission-processing/preview?from=${M0}`)).rows.find((x: R) => x.userId === u).calculated, '60.00')
})
