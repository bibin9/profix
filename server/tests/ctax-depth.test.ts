import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { D } from '../src/money.js'
import { computePeriod, periodFor, periodByKey, dueDate, firstPeriodProblem, sbrCheck, blankProfile, type Adjust } from '../src/ctaxcalc.js'

/* Report step 8 (21 Dec): corporate tax depth. The worked examples of the audit (reports/ct-audit/ct-audit.md, section 4)
   with their expected tax, Small Business Relief to 31 Dec 2029 with the every-earlier-period test, the free zone and
   MNE exclusions, a non-January financial year and a first period, the loss register across three periods with an SBR
   year, marking final and reopening by role, every role's access, and the fields that were there before. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const C: Record<string, string> = {}
const who = ['layla', 'arjun', 'aisha', 'yousuf', 'mariam'] as const
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(who.map(u => login(app, `${u}@marwacoast.example`)))
  who.forEach((u, i) => { C[u] = c[i]! })
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, u: string, payload?: object) => app.inject({ method, url: '/api' + url, payload, headers: { cookie: C[u]! } })
const ok = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, u: string, payload?: object) => { const r = await req(method, url, u, payload); assert.equal(r.statusCode, 200, `${method} ${url}: ${r.body}`); return r.json() }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const Y = today.slice(0, 4)

// one balanced journal a year: revenue to an income account, expenses to an expense account, the bank between
let seq = 0
async function post(date: string, revenue: number, expenses: number) {
  const acc = async (type: string) => (await owner.query(`SELECT code FROM account WHERE company_id='marwa' AND type=$1 AND coalesce(purpose,'') NOT IN ('ct_expense') AND NOT bank ORDER BY code LIMIT 1`, [type])).rows[0].code as string
  const inc = await acc('Income'), exp = await acc('Expense')
  const bank = (await owner.query(`SELECT code FROM account WHERE company_id='marwa' AND type='Asset' ORDER BY code LIMIT 1`)).rows[0].code as string
  const id = `ctd-${++seq}`, br = 'BR-DXB'
  const c = await owner.connect()
  try {
    await c.query('BEGIN')
    await c.query(`INSERT INTO journal (company_id, id, doc_no, journal_date, branch_id, source_type, source_id, narration) VALUES ('marwa',$1,$1,$2,$3,'test',$1,'CT depth test')`, [id, date, br])
    const line = (a: string, dr: number, cr: number) => c.query(`INSERT INTO journal_line (company_id, journal_id, account, branch_id, debit, credit) VALUES ('marwa',$1,$2,$3,$4,$5)`, [id, a, br, dr, cr])
    if (revenue) { await line(bank, revenue, 0); await line(inc, 0, revenue) }
    if (expenses) { await line(exp, expenses, 0); await line(bank, 0, expenses) }
    await c.query('COMMIT')
  } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
}
const zero = { entertainment: 0, fines: 0, exemptIncome: 0, lossBroughtForward: 0, sbr: false }
const adj = (a: Partial<Record<keyof Adjust, number>>): Adjust => ({ entertainment: D(a.entertainment ?? 0), fines: D(a.fines ?? 0), exemptIncome: D(a.exemptIncome ?? 0), donations: D(a.donations ?? 0),
  nonBusiness: D(a.nonBusiness ?? 0), otherNd: D(a.otherNd ?? 0), exemptUaeDiv: D(a.exemptUaeDiv ?? 0), exemptParticipation: D(a.exemptParticipation ?? 0), exemptOther: D(a.exemptOther ?? 0) })
const L = (revenue: number, profit: number) => ({ revenue: D(revenue), expenses: D(revenue - profit), taxBooked: D(0) })

/* ---------------- the rules alone ---------------- */
test('worked examples 1 to 4 (rules alone): 0, 74,520, 0 under SBR, 2,250 and the 225,000 carried forward', () => {
  const e1 = computePeriod(L(5000000, 340000), adj({ entertainment: 20000, fines: 5000 }), D(0), false, false)
  assert.equal(e1.adjusted.toFixed(2), '355000.00'); assert.equal(e1.tax.toFixed(2), '0.00')
  const e2 = computePeriod(L(12000000, 1200000), adj({ entertainment: 60000, fines: 8000, donations: 15000, exemptUaeDiv: 50000 }), D(0), false, false)
  assert.equal(e2.taxable.toFixed(2), '1203000.00'); assert.equal(e2.tax.toFixed(2), '74520.00')
  const e3 = computePeriod(L(2400000, 500000), adj({}), D(0), true, false)
  assert.equal(e3.tax.toFixed(2), '0.00')
  assert.equal(computePeriod(L(2400000, 500000), adj({}), D(0), false, false).tax.toFixed(2), '11250.00', 'without SBR')
  const y25 = computePeriod(L(4000000, -600000), adj({}), D(0), false, false)
  assert.equal(y25.lossIncurred.toFixed(2), '600000.00'); assert.equal(y25.lossCarried.toFixed(2), '600000.00'); assert.equal(y25.tax.toFixed(2), '0.00')
  const y26 = computePeriod(L(5000000, 1000000), adj({}), y25.lossCarried, false, false)
  assert.equal(y26.lossUsed.toFixed(2), '600000.00'); assert.equal(y26.lossCarried.toFixed(2), '0.00'); assert.equal(y26.taxable.toFixed(2), '400000.00'); assert.equal(y26.tax.toFixed(2), '2250.00')
  const v = computePeriod(L(5000000, 500000), adj({}), D(600000), false, false)
  assert.equal(v.lossUsed.toFixed(2), '375000.00'); assert.equal(v.lossCarried.toFixed(2), '225000.00'); assert.equal(v.taxable.toFixed(2), '125000.00'); assert.equal(v.tax.toFixed(2), '0.00')
  const sbrYear = computePeriod(L(2500000, 500000), adj({}), D(600000), true, false)
  assert.equal(sbrYear.lossUsed.toFixed(2), '0.00'); assert.equal(sbrYear.lossCarried.toFixed(2), '600000.00'); assert.equal(sbrYear.tax.toFixed(2), '0.00')
  // a loss in an SBR year is not accrued
  assert.equal(computePeriod(L(2500000, -100000), adj({}), D(0), true, false).lossCarried.toFixed(2), '0.00')
})
test('periods: a March year end is due 31 December; a 15-month first period; the settings key is the year the period ends in', () => {
  const apr = { ...blankProfile, fyStartMonth: 4 }
  assert.deepEqual(periodFor(apr, '2026-06-30'), { from: '2026-04-01', end: '2027-03-31', key: '2027', first: false })
  assert.deepEqual(periodFor(apr, '2027-02-01'), { from: '2026-04-01', end: '2027-03-31', key: '2027', first: false })
  assert.equal(dueDate('2027-03-31'), '2027-12-31'); assert.equal(dueDate('2026-12-31'), '2027-09-30'); assert.equal(dueDate('2027-06-30'), '2028-03-31')
  assert.equal(computePeriod(L(6000000, 900000), adj({}), D(0), false, false).tax.toFixed(2), '47250.00', 'example 6')
  const first = { ...blankProfile, firstFrom: '2025-10-01', firstTo: '2026-12-31' }
  assert.equal(firstPeriodProblem(first), null)
  assert.deepEqual(periodFor(first, '2026-02-01'), { from: '2025-10-01', end: '2026-12-31', key: '2026', first: true })
  assert.deepEqual(periodByKey(first, '2027'), { from: '2027-01-01', end: '2027-12-31', key: '2027', first: false })
  assert.match(firstPeriodProblem({ ...blankProfile, firstFrom: '2026-08-01', firstTo: '2026-12-31' })!, /6 and 18 months/)
  assert.match(firstPeriodProblem({ ...blankProfile, firstFrom: '2025-06-01', firstTo: '2026-12-31' })!, /6 and 18 months/)
  assert.match(firstPeriodProblem({ ...blankProfile, firstFrom: '2025-10-01', firstTo: '2026-11-30' })!, /day before a financial year starts/)
})
test('SBR: periods ending by 31 Dec 2029; not after; never with an earlier period over AED 3m, a free zone person or an MNE group member', () => {
  const p27 = periodFor(blankProfile, '2027-05-01'), p30 = periodFor(blankProfile, '2030-05-01')
  assert.equal(sbrCheck(blankProfile, p27, D(2400000), []).eligible, true)
  assert.deepEqual(sbrCheck(blankProfile, p30, D(1), []).reasons, [{ code: 'ends-after-2029' }])
  assert.deepEqual(sbrCheck(blankProfile, p27, D(2400000), [{ end: '2025-12-31', revenue: D(3100000), source: 'typed' }]).reasons,
    [{ code: 'prior', periods: [{ end: '2025-12-31', revenue: '3100000.00', source: 'typed' }] }])
  assert.deepEqual(sbrCheck({ ...blankProfile, qfzp: true, mneMember: true }, p27, D(1), []).reasons.map(r => r.code), ['qfzp', 'mne'])
  assert.deepEqual(sbrCheck(blankProfile, p27, D(3000000.01), []).reasons.map(r => r.code), ['revenue'])
})

/* ---------------- through the server ---------------- */
test('the fields that were there before keep their meaning: calendar year, 30 September, the 9% rule, the old settings', async () => {
  const c = await ok('GET', `/corporate-tax?to=${today}`, 'arjun')
  assert.equal(c.year, Y); assert.equal(c.from, `${Y}-01-01`); assert.equal(c.end, `${Y}-12-31`); assert.equal(c.due, `${Number(Y) + 1}-09-30`); assert.equal(c.to, today)
  for (const k of ['entertainment', 'fines', 'exemptIncome', 'lossBroughtForward', 'sbr']) assert.ok(k in c.settings, k)
  for (const k of ['revenue', 'profit', 'entertainment', 'fines', 'exempt', 'adjusted', 'lossUsed', 'taxable', 'zeroBand', 'ninePct', 'tax', 'taxBooked', 'toBook']) assert.match(c[k], /^-?\d+\.\d\d$/, k)
  assert.equal(Number(c.tax), Math.round(Math.max(0, Number(c.taxable) - 375000) * 9) / 100)
  // an older caller that sends only the first five fields keeps the newer lines it did not send
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2033', ...zero, donations: 1000, notes: { donations: 'Gift to a school club' } })
  const s = await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2033', ...zero, fines: 200 })
  assert.equal(s.settings.donations, '1000.00'); assert.equal(s.settings.notes.donations, 'Gift to a school club'); assert.equal(s.settings.fines, '200.00')
  assert.equal(s.adjusted, '1200.00', 'fines and donations both added back')
  assert.equal((await req('PUT', '/corporate-tax/settings', 'arjun', { year: '2033', ...zero, otherNd: 500 })).statusCode, 400, 'other non-deductible needs a description')
})

test('every role: Owner and Finance see it; Sales, Warehouse and HR get 403 everywhere', async () => {
  for (const u of ['layla', 'arjun']) assert.equal((await req('GET', '/corporate-tax', u)).statusCode, 200, u)
  for (const u of ['aisha', 'yousuf', 'mariam']) {
    assert.equal((await req('GET', '/corporate-tax', u)).statusCode, 403, u)
    assert.equal((await req('GET', '/corporate-tax/pack', u)).statusCode, 403, u)
    assert.equal((await req('PUT', '/corporate-tax/profile', u, { fyStartMonth: 1 })).statusCode, 403, u)
    assert.equal((await req('POST', '/corporate-tax/prior-revenue', u, { periodEnd: '2025-12-31', revenue: 1 })).statusCode, 403, u)
    assert.equal((await req('POST', '/corporate-tax/final', u, { year: '2025', filedOn: '2026-03-01' })).statusCode, 403, u)
    assert.equal((await req('POST', '/corporate-tax/reopen', u, { year: '2025', reason: 'Correction needed' })).statusCode, 403, u)
    assert.equal((await req('PUT', '/corporate-tax/settings', u, { year: '2025', ...zero })).statusCode, 403, u)
  }
})

test('example 3: SBR for 2027 is allowed (MD 131 of 2026); a typed earlier period over AED 3m refuses it, with the reason', async () => {
  await post('2027-06-30', 2400000, 1900000)
  const set = await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2027', ...zero, sbr: true })
  assert.equal(set.sbrEligible, true, JSON.stringify(set.sbrReasons)); assert.equal(set.sbr, true); assert.equal(set.tax, '0.00')
  assert.equal(set.periodRevenue, '2400000.00'); assert.equal(set.profit, '500000.00')
  // 2025 revenue of AED 3.1m from before PROfix: no SBR for 2027, and the screen gets the reason
  assert.equal((await req('POST', '/corporate-tax/prior-revenue', 'arjun', { periodEnd: '2023-01-31', revenue: 1 })).statusCode, 400)
  await ok('POST', '/corporate-tax/prior-revenue', 'arjun', { periodEnd: '2025-12-31', revenue: 3100000, note: 'From the 2025 audited accounts' })
  const no = await ok('GET', '/corporate-tax?to=2027-12-31', 'arjun')
  assert.equal(no.sbrEligible, false); assert.equal(no.sbr, false); assert.equal(no.tax, '11250.00')
  assert.deepEqual(no.sbrReasons, [{ code: 'prior', periods: [{ end: '2025-12-31', revenue: '3100000.00', source: 'typed' }] }])
  const del = await ok('DELETE', '/corporate-tax/prior-revenue/2025-12-31', 'arjun')
  assert.deepEqual(del.priorRevenue, [])
  assert.equal((await ok('GET', '/corporate-tax?to=2027-12-31', 'arjun')).tax, '0.00')
  const log = (await owner.query(`SELECT action FROM audit_log WHERE company_id='marwa' AND entity='ct_prior_revenue' ORDER BY id`)).rows.map(r => r.action)
  assert.deepEqual(log, ['create', 'delete'])
})

test('the loss register across three periods with an SBR year between (example 4, SBR variant): the loss carries past it', async () => {
  await post('2028-06-30', 2500000, 3100000) // loss of 600,000, no SBR elected
  await post('2029-06-30', 2500000, 2000000) // profit of 500,000, SBR elected
  await post('2030-06-30', 4000000, 3000000) // taxable before relief 1,000,000
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2029', ...zero, sbr: true })
  const c28 = await ok('GET', '/corporate-tax?to=2028-12-31', 'arjun')
  assert.equal(c28.adjusted, '-600000.00'); assert.equal(c28.lossIncurred, '600000.00'); assert.equal(c28.lossCarried, '600000.00'); assert.equal(c28.tax, '0.00')
  const c29 = await ok('GET', '/corporate-tax?to=2029-12-31', 'arjun')
  assert.equal(c29.sbr, true); assert.equal(c29.tax, '0.00'); assert.equal(c29.lossBf, '600000.00'); assert.equal(c29.lossUsed, '0.00'); assert.equal(c29.lossCarried, '600000.00')
  const c30 = await ok('GET', '/corporate-tax?to=2030-12-31', 'arjun')
  assert.deepEqual(c30.sbrReasons.map((r: { code: string }) => r.code), ['ends-after-2029', 'revenue'])
  assert.equal(c30.lossBf, '600000.00'); assert.equal(c30.lossUsed, '600000.00'); assert.equal(c30.lossCarried, '0.00'); assert.equal(c30.taxable, '400000.00'); assert.equal(c30.tax, '2250.00')
  const reg = c30.register.filter((r: { key: string }) => ['2028', '2029', '2030'].includes(r.key)).map((r: { key: string; bf: string; incurred: string; used: string; carried: string; sbr: boolean }) => [r.key, r.bf, r.incurred, r.used, r.carried, r.sbr])
  assert.deepEqual(reg, [['2028', '0.00', '600000.00', '0.00', '600000.00', false], ['2029', '600000.00', '0.00', '0.00', '600000.00', true], ['2030', '600000.00', '0.00', '600000.00', '0.00', false]])
  // a figure Finance types for a later period is kept, as it was used before step 8: 999,999 brought forward, used up to
  // 75% of 1,000,000; the register's own figure stands again once the typed one is cleared
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2030', ...zero, lossBroughtForward: 999999 })
  const again = await ok('GET', '/corporate-tax?to=2030-12-31', 'arjun')
  assert.equal(again.lossTypedUsed, true); assert.equal(again.lossBf, '999999.00'); assert.equal(again.lossUsed, '750000.00'); assert.equal(again.taxable, '250000.00'); assert.equal(again.tax, '0.00')
  assert.equal(again.registerStart, '2027')
  assert.equal(again.register.find((r: { key: string }) => r.key === '2030').typed, true)
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2030', ...zero })
  const cleared = await ok('GET', '/corporate-tax?to=2030-12-31', 'arjun')
  assert.equal(cleared.lossTypedUsed, false); assert.equal(cleared.lossUsed, '600000.00')
})

test('examples 1 and 2 through the server: 0 with SBR not available, and 74,520 with the donation and UAE dividend', async () => {
  await post('2031-06-30', 5000000, 4660000)
  const e1 = await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2031', ...zero, entertainment: 20000, fines: 5000 })
  assert.equal(e1.adjusted, '355000.00'); assert.equal(e1.tax, '0.00'); assert.equal(e1.sbrEligible, false)
  await post('2032-06-30', 12000000, 10800000)
  const e2 = await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2032', ...zero, entertainment: 60000, fines: 8000, donations: 15000, exemptUaeDiv: 50000,
    notes: { entertainment: 'Customer dinners and supplier visits', donations: 'Charity not on the approved list' }, netInterest: 13000000, cpMax: 400000 })
  assert.equal(e2.taxable, '1203000.00'); assert.equal(e2.tax, '74520.00'); assert.equal(e2.exempt, '50000.00')
  assert.deepEqual(e2.checks.map((x: { code: string; over: boolean | null }) => [x.code, x.over]), [['interest', true], ['rp-total', null], ['rp-category', null], ['connected', false]])
  // the pack: the return guide's order, whole dirhams, an estimate for the accountant
  const pk = await ok('GET', '/corporate-tax/pack?to=2032-12-31', 'arjun')
  assert.match(pk.notice, /Estimate for the accountant\. PROfix does not file with the FTA/)
  const main = pk.lines.filter((l: { sub?: boolean }) => !l.sub).map((l: { field: string; amount: string | null }) => [l.field, l.amount])
  assert.deepEqual(main, [['7.1.1', '1200000'], ['9.1.1', '30000'], ['9.1.3', '15000'], ['9.1.7', '0'], ['9.1.8', '8000'], ['7.7', '50000'], ['10.1.1', '1203000'], ['10.4.1', '1203000'], ['10.4.2', '74520'], ['10.4.5', '74520']])
  assert.equal(pk.lines.find((l: { field: string }) => l.field === '9.1.1').note, 'Customer dinners and supplier visits')
  assert.equal(pk.revenue, '12000000'); assert.equal(pk.company, 'Marwa Coast Trading LLC')
  for (const l of pk.lines) if (l.amount !== null) assert.match(l.amount, /^-?\d+$/, l.label)
})

test('a free zone person: no SBR and no mainland band; the tax is left to the accountant and no provision is booked. An MNE member: no SBR', async () => {
  await ok('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, qfzp: true, ctTrn: '100000000000999' })
  const q = await ok('GET', '/corporate-tax?to=2027-12-31', 'arjun')
  assert.equal(q.sbrEligible, false); assert.deepEqual(q.sbrReasons.map((r: { code: string }) => r.code), ['qfzp']); assert.equal(q.taxComputed, false); assert.equal(q.toBook, '0.00')
  assert.equal((await ok('GET', '/corporate-tax/pack?to=2032-12-31', 'arjun')).lines.find((l: { field: string }) => l.field === '10.4.2').amount, null)
  assert.equal((await req('POST', '/corporate-tax/book', 'arjun', { to: today })).statusCode, 409)
  await ok('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, mneMember: true })
  const m = await ok('GET', '/corporate-tax?to=2027-12-31', 'arjun')
  assert.deepEqual(m.sbrReasons.map((r: { code: string }) => r.code), ['mne']); assert.equal(m.taxComputed, true)
  assert.equal((await req('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, ctTrn: '200000000000003' })).statusCode, 400, 'a CT TRN starts with 1')
  assert.equal((await req('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, ctTrn: '1000' })).statusCode, 400, 'and has 15 digits')
  await ok('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1 })
  const audits = (await owner.query(`SELECT count(*)::int n FROM audit_log WHERE company_id='marwa' AND entity='ct_profile'`)).rows[0].n
  assert.equal(audits, 3)
})

test('a non-January financial year: April to March, keyed by the year it ends in, due 31 December; a 15-month first period', async () => {
  await ok('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 4 })
  const a = await ok('GET', '/corporate-tax?to=2027-02-15', 'arjun')
  assert.equal(a.year, '2027'); assert.equal(a.from, '2026-04-01'); assert.equal(a.end, '2027-03-31'); assert.equal(a.due, '2027-12-31')
  const s = await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2028', ...zero, fines: 100 })
  assert.equal(s.from, '2027-04-01'); assert.equal(s.end, '2028-03-31')
  assert.equal(s.revenue, '2400000.00', 'the 2027 posting (30 June 2027) falls in FY April 2027 to March 2028')
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2028', ...zero })
  // a first period of 15 months, October 2025 to December 2026, then calendar years
  assert.equal((await req('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, firstFrom: '2026-08-01', firstTo: '2026-12-31' })).statusCode, 400)
  assert.equal((await req('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, firstFrom: '2025-05-01', firstTo: '2026-12-31' })).statusCode, 400)
  await ok('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1, firstFrom: '2025-10-01', firstTo: '2026-12-31' })
  const f = await ok('GET', '/corporate-tax?to=2026-03-31', 'arjun')
  assert.equal(f.from, '2025-10-01'); assert.equal(f.end, '2026-12-31'); assert.equal(f.period.first, true); assert.equal(f.year, '2026'); assert.equal(f.due, '2027-09-30')
  assert.equal((await req('GET', '/corporate-tax?to=2025-09-30', 'arjun')).statusCode, 400, 'before the first period')
  const next = await ok('GET', '/corporate-tax?to=2027-12-31', 'arjun')
  assert.deepEqual(next.periods.map((p: { key: string }) => p.key), ['2026', '2027'])
  await ok('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 1 })
})

test('final and reopen: Finance marks an ended period final; it is then read only and not booked; only the Owner reopens, with a reason', async () => {
  await post('2025-06-30', 1000000, 400000)
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2025', ...zero, fines: 1000 })
  assert.equal((await req('POST', '/corporate-tax/final', 'arjun', { year: Y, filedOn: today })).statusCode, 400, 'the current period has not ended')
  assert.equal((await req('POST', '/corporate-tax/final', 'arjun', { year: '2025', filedOn: '2025-12-31' })).statusCode, 400, 'filed after the period ends')
  const before = await ok('GET', '/corporate-tax?to=2025-12-31', 'arjun')
  assert.equal(before.canFinal, true); assert.equal(before.canReopen, false); assert.equal(before.final, null)
  const f = await ok('POST', '/corporate-tax/final', 'arjun', { year: '2025', filedOn: '2026-03-15' })
  assert.equal(f.final.on, '2026-03-15'); assert.ok(f.final.byName); assert.equal(f.canFinal, false); assert.equal(f.canReopen, false, 'Finance does not reopen')
  assert.equal(f.changedSinceFinal, false)
  assert.equal((await req('POST', '/corporate-tax/final', 'arjun', { year: '2025', filedOn: '2026-03-15' })).statusCode, 409)
  assert.equal((await req('PUT', '/corporate-tax/settings', 'arjun', { year: '2025', ...zero })).statusCode, 409, 'read only')
  assert.equal((await req('POST', '/corporate-tax/book', 'arjun', { to: '2025-12-31' })).statusCode, 409, 'no provision for a final period')
  assert.equal((await req('PUT', '/corporate-tax/profile', 'arjun', { fyStartMonth: 4 })).statusCode, 409, 'the financial year cannot change under a final period')
  assert.equal((await req('POST', '/corporate-tax/reopen', 'arjun', { year: '2025', reason: 'Correction needed' })).statusCode, 403, 'Finance cannot reopen')
  const o = await ok('GET', '/corporate-tax?to=2025-12-31', 'layla')
  assert.equal(o.canReopen, true)
  assert.equal((await req('POST', '/corporate-tax/reopen', 'layla', { year: '2025', reason: 'no' })).statusCode, 400, 'a reason is needed')
  const r = await ok('POST', '/corporate-tax/reopen', 'layla', { year: '2025', reason: 'The accountant found a missed fine' })
  assert.equal(r.final, null)
  await ok('PUT', '/corporate-tax/settings', 'arjun', { year: '2025', ...zero, fines: 2000 })
  const log = (await owner.query(`SELECT action, after FROM audit_log WHERE company_id='marwa' AND entity='ct_settings' AND entity_id='2025' ORDER BY id`)).rows
  assert.deepEqual(log.map(x => x.action), ['update', 'final', 'reopen', 'update'])
  assert.equal(log[2].after.reason, 'The accountant found a missed fine')
  // reopened, the provision for 2025 can be booked: (600,000 + 2,000 − 375,000) × 9% = 20,430
  const b = await ok('POST', '/corporate-tax/book', 'arjun', { to: '2025-12-31' })
  assert.equal(b.booked, '20430.00'); assert.equal(b.toBook, '0.00')
})
