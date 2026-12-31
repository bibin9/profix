import { test } from 'node:test'
import assert from 'node:assert/strict'
import { D } from '../src/money.js'
import { calculate, type Due, type Policy, type Sale, type World } from '../src/commission/engine.js'
import { policyProblems, PolicyZ } from '../src/commission/policy.js'
import { lastDay, nextDay, paidOn } from '../../src/lib/commissionDays.js'

/* The calculation day and the payment day of a commission policy (31 Dec): the month before is worked out on a day such as the 9th, with
   what is paid and overdue as of that day, and paid on another, such as the 10th. No database: figures in, figures out. */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const f = (name: string, text: string, unit = 'amount') => ({ type: 'formula', name, text, unit })
const sale = (id: string, date: string, profit: number, paid: [string, number][] = [], o: R = {}): Sale => ({ kind: 'invoice', id, no: id.toUpperCase(), date, branchId: 'dubai', customerId: 'c1', customer: 'Client', groupId: null, currency: 'AED', rate: '1', net: D(profit * 5), due: D(profit * 5), paid: D(paid.reduce((s, p) => s + p[1], 0)), money: paid.map(([date, a]) => ({ date, no: 'RV', amount: D(a) })), discountPct: D(0), till: false, newCustomer: false,
  sellers: [{ userId: 'sam', percent: '100' }], lines: [{ no: 1, sku: 'S1', name: 'Item', category: '', brand: '', qty: D(1), net: D(profit * 5), profit: D(profit) }], ...o })
const due = (id: string, dueDate: string, amount: number, paid: [string, number][] = []): Due => ({ id, date: '2025-12-01', dueDate, branchId: 'dubai', customerId: 'c1', groupId: null, amount: D(amount), money: paid.map(([date, a]) => ({ date, no: 'RV', amount: D(a) })), sellers: [{ userId: 'sam', percent: '100' }] })
const RULE = { steps: [f('Commission earned', 'Gross profit * 5%'), f('Share to pay', 'Overdue collected %', 'percent')], earned: 'Commission earned', share: 'Share to pay' }
let k = 0
const config = (o: R) => ({ components: [], scope: {}, frequency: 'monthly', conditions: {}, ...o })
const parse = (o: R) => PolicyZ.parse({ name: 'Days', priority: 1, effectiveFrom: '2026-01-01', config: config(o) })
const policy = (o: R): Policy => { const p = parse(o); assert.deepEqual(policyProblems(p), []); return { id: `d${++k}`, code: 'CP-0001', inactiveFrom: null, pinned: new Map(), versions: [{ no: 1, appliesFrom: p.effectiveFrom, ...p }] } }
const overdue = (release: R = {}, held = 'carry') => policy({ logic: { ...RULE, held }, release: { on: 'logic', calcDay: 9, payDay: 10, ...release } })
const flat = (on: string, release: R = {}, o: R = {}) => policy({ components: [{ method: 'profit', rate: '10' }], release: { on, reach: '100', calcDay: 9, payDay: 10, ...release }, ...o })
const run = (p: Policy, today: string, w: Partial<World> = {}) => calculate({ sales: [], policies: [p], teams: new Map(), targetOf: () => null, ...w, today })
const row = (r: ReturnType<typeof run>, start = '2026-01-01') => { const e = r.earned.filter(x => x.period.start === start); return [e.reduce((s, x) => s.plus(x.released), D(0)).toFixed(2), e[0]?.waits, e[0]?.calcOn, e[0]?.payOn] }

test('a day of the month: the next one, the last one, and months too short for it', () => {
  assert.deepEqual([nextDay('2026-12-31', 9), nextDay('2026-01-09', 9), nextDay('2026-01-31', 31), nextDay('2026-02-28', 31), nextDay('2028-01-31', 30)], ['2027-01-09', '2026-02-09', '2026-02-28', '2026-03-31', '2028-02-29'])
  assert.deepEqual([lastDay('2026-02-09', 9), lastDay('2026-02-08', 9), lastDay('2026-01-05', 31), lastDay('2026-02-28', 31)], ['2026-02-09', '2026-01-09', '2025-12-31', '2026-02-28'])
  assert.deepEqual([paidOn('2026-01-09', 10), paidOn('2026-01-09', 9), paidOn('2026-01-28', 5), paidOn('2026-01-28', 31)], ['2026-01-10', '2026-01-09', '2026-02-05', '2026-01-31'])
})

test('the 9th: last month is worked out that day, with the overdue collected up to and on it', () => {
  const p = overdue(), sales = [sale('a', '2026-01-05', 100000)], pool = (paid: [string, number][]) => ({ sales, dues: [due('x', '2026-01-10', 1000, paid)] })
  assert.deepEqual(row(run(p, '2026-02-08', pool([['2026-01-20', 300]]))), ['0.00', 'day', '2026-02-09', '2026-02-10'], 'nothing before the day')
  assert.deepEqual(row(run(p, '2026-02-09', pool([['2026-01-20', 300]]))), ['1500.00', 'rule', '2026-02-09', '2026-02-10'])
  assert.equal(row(run(p, '2026-02-09', pool([['2026-01-20', 300], ['2026-02-09', 400]])))[0], '3500.00', 'collected on the day itself counts')
  assert.equal(row(run(p, '2026-02-20', pool([['2026-01-20', 300], ['2026-02-10', 400]])))[0], '1500.00', 'collected the day after waits for next month')
  assert.deepEqual(row(run(p, '2026-03-09', pool([['2026-01-20', 300], ['2026-02-10', 700]]))), ['5000.00', '', '2026-03-09', '2026-03-10'], 'the rest is paid on the next one')
})

test('overdue means past its due date, by the end of the month worked out', () => {
  const of = (dues: Due[], today = '2026-02-09') => row(run(overdue(), today, { sales: [sale('a', '2026-01-05', 100000)], dues }))[0]
  assert.equal(of([due('x', '2026-02-05', 1000)]), '5000.00', 'due after the month ended: it belongs to the next month')
  assert.equal(of([due('x', '2026-01-31', 1000)]), '5000.00', 'on its due date it is not overdue yet'); assert.equal(of([due('x', '2026-01-30', 1000)]), '0.00')
})

test('money is counted once: what January counted up to the 9th is not February\'s', () => {
  const p = overdue({}, 'drop'), sales = [sale('a', '2026-01-05', 100000), sale('b', '2026-02-05', 100000)], dues = [due('x', '2026-01-10', 1000, [['2026-02-05', 600], ['2026-02-20', 100]])]
  const r = run(p, '2026-03-09', { sales, dues }); assert.equal(row(r)[0], '3000.00', '600 of 1,000'); assert.equal(row(r, '2026-02-01')[0], '1250.00', '100 of the 400 left')
  // one that fell due between the first and the ninth, and was paid late before the ninth, is February's
  const late = run(p, '2026-03-09', { sales, dues: [due('y', '2026-02-02', 1000, [['2026-02-06', 500]])] }); assert.equal(row(late)[0], '5000.00'); assert.equal(row(late, '2026-02-01')[0], '2500.00')
  // the first month of a policy counts from its first day
  assert.equal(row(run(p, '2026-02-09', { sales, dues: [due('z', '2025-12-15', 1000, [['2026-01-05', 500]])] }))[0], '2500.00')
})

test('the other rules of release are read on the same day', () => {
  const s = (paid: [string, number][]) => ({ sales: [sale('a', '2026-01-05', 1000, paid)] })
  assert.deepEqual(row(run(flat('full'), '2026-01-20', s([['2026-01-10', 5000]]))), ['0.00', 'day', '2026-02-09', '2026-02-10'], 'paid in full, and still nothing before the day')
  assert.equal(row(run(flat('full'), '2026-02-09', s([['2026-01-10', 5000]])))[0], '100.00')
  assert.deepEqual(row(run(flat('full'), '2026-02-20', s([['2026-02-12', 5000]]))), ['0.00', 'day', '2026-03-09', '2026-03-10'], 'paid after the 9th: released on the next one')
  assert.deepEqual(row(run(flat('full'), '2026-03-09', s([['2026-02-12', 5000]]))), ['100.00', '', '2026-03-09', '2026-03-10'])
  assert.deepEqual(row(run(flat('full'), '2026-02-20', s([]))).slice(0, 2), ['0.00', 'payment'])
  assert.deepEqual(row(run(flat('partial'), '2026-02-20', s([['2026-02-01', 2000], ['2026-02-12', 1000]]))), ['40.00', 'day', '2026-02-09', '2026-02-10']); assert.equal(row(run(flat('partial'), '2026-03-10', s([['2026-02-01', 2000], ['2026-02-12', 1000]])))[0], '60.00')
  for (const on of ['invoice', 'approval']) { assert.equal(row(run(flat(on), '2026-02-08', s([])))[0], '0.00'); assert.equal(row(run(flat(on), '2026-02-09', s([])))[0], '100.00') }
  const target = { target: { source: 'policy', metric: 'sales', amount: '5000' } }
  assert.equal(row(run(flat('target', {}, target), '2026-02-08', s([])))[0], '0.00'); assert.equal(row(run(flat('target', {}, target), '2026-02-09', s([])))[0], '100.00')
  // paid within a number of days, seen on the day
  assert.deepEqual(row(run(flat('invoice', {}, { conditions: { paidWithin: 60 } }), '2026-02-20', s([['2026-02-12', 5000]]))).slice(0, 2), ['0.00', 'day'])
})

test('a quarter, the last day of the month, and a day without a payment day', () => {
  const q = policy({ components: [{ method: 'profit', rate: '10' }], frequency: 'quarterly', release: { on: 'invoice', calcDay: 31 } }), s = { sales: [sale('a', '2026-01-05', 1000)] }
  assert.deepEqual(row(run(q, '2026-04-29', s)), ['0.00', 'day', '2026-04-30', undefined]); assert.equal(row(run(q, '2026-04-30', s))[0], '100.00')
})

test('without a calculation day nothing changes; a test on past sales shows it as it stands', () => {
  const s = { sales: [sale('a', '2026-01-05', 1000, [['2026-01-10', 5000]])] }, plain = run(flat('full', { calcDay: null, payDay: null }), '2026-01-20', s)
  assert.deepEqual(row(plain), ['100.00', '', undefined, undefined]); assert.ok(!('calcOn' in plain.earned[0]!))
  assert.equal(row(run(flat('full'), '2026-01-20', { ...s, until: '2026-01-31' }))[0], '100.00')
  const w = { sales: [sale('a', '2026-01-05', 100000)], dues: [due('x', '2026-01-10', 1000, [['2026-02-05', 700], ['2026-02-15', 300]])], until: '2026-01-31' }
  assert.equal(row(run(overdue(), '2026-03-20', w))[0], '3500.00', 'as of the 9th, whenever it is tested')
})

test('a version with a calculation day after one without: no day is counted twice', () => {
  const v1 = parse({ logic: { ...RULE, held: 'drop' }, release: { on: 'logic' } }), v2 = parse({ logic: { ...RULE, held: 'drop' }, release: { on: 'logic', calcDay: 9 } })
  const p: Policy = { id: 'v', code: 'CP-0002', inactiveFrom: null, pinned: new Map(), versions: [{ no: 1, appliesFrom: '2026-01-01', ...v1 }, { no: 2, appliesFrom: '2026-02-01', ...v2 }] }
  const r = run(p, '2026-03-09', { sales: [sale('a', '2026-01-05', 100000), sale('b', '2026-02-05', 100000)], dues: [due('x', '2026-01-10', 1000, [['2026-01-20', 500], ['2026-02-05', 250], ['2026-03-05', 125]])] })
  assert.equal(row(r)[0], '2500.00', 'January closed with the month'); assert.equal(row(r, '2026-02-01')[0], '3750.00', '375 of the 500 left')
})

test('what a policy refuses', () => {
  for (const [release, say] of [[{ calcDay: 0 }, /1 to 31/], [{ calcDay: 32 }, /1 to 31/], [{ calcDay: 2.5 }, /1 to 31/], [{ calcDay: 9, payDay: 40 }, /1 to 31/]] as const) assert.throws(() => parse({ components: [{ method: 'sales', rate: '1' }], release: { on: 'full', ...release } }), say)
  assert.match(policyProblems(parse({ components: [{ method: 'sales', rate: '1' }], release: { on: 'full', payDay: 10 } })).join(), /calculation day before/)
  const p = parse({ components: [{ method: 'sales', rate: '1' }], release: { on: 'full', calcDay: '', payDay: '' } }); assert.deepEqual([p.config.release.calcDay, p.config.release.payDay], [null, null])
})

/* ---------------- overhead ---------------- */
const over = (of: string, percent: string, o: R = {}) => policy({ components: [{ method: 'profit', rate: '10' }], release: { on: 'invoice' }, overhead: { of, percent }, ...o })
const paid = (p: Policy, sales: Sale[], w: Partial<World> = {}) => run(p, '2026-03-01', { sales, ...w }).earned.map(e => e.calculated.toFixed(2))
test('overhead comes off the profit first: a share of sales, of cost or of gross profit', () => {
  const s = [sale('a', '2026-01-05', 1000)] // sold at 5,000, cost 4,000
  assert.deepEqual([paid(over('sales', '10'), s), paid(over('cost', '10'), s), paid(over('profit', '10'), s)], [['50.00'], ['60.00'], ['90.00']])
  const e = run(over('sales', '10'), '2026-03-01', { sales: s }).earned[0]!; assert.deepEqual([e.profit.toFixed(2), e.overhead, e.parts[0]!.label, e.parts[0]!.base], ['1000.00', { of: 'sales', percent: '10', amount: '500.00' }, '10% of profit after overhead', '500.00'], 'the gross profit itself is reported as before')
  assert.ok(!('overhead' in run(policy({ components: [{ method: 'profit', rate: '10' }], release: { on: 'invoice' } }), '2026-03-01', { sales: s }).earned[0]!))
  // overhead above the profit earns nothing, or takes off where losses do; goods not delivered yet carry none
  assert.deepEqual(paid(over('sales', '30'), s), ['0.00']); assert.deepEqual(paid(over('sales', '30', { components: [{ method: 'profit', rate: '10', losses: true }] }), s), ['-50.00'])
  assert.deepEqual(paid(over('sales', '10'), [sale('b', '2026-01-05', 500, [], { lines: [{ no: 1, sku: 'S1', name: 'Item', category: '', brand: '', qty: D(2), net: D(5000), profit: D(500), cost: D(2000) }] })]), ['25.00'], 'half delivered: 2,500 less 2,000, less 250')
  // a return without an invoice takes back its own overhead
  assert.deepEqual(paid(over('sales', '10'), [sale('c', '2026-01-05', -200, [], { kind: 'credit' })]), ['-10.00'])
})
test('overhead in slabs, item rates, targets, shares and custom logic', () => {
  const s = [sale('a', '2026-01-05', 1000)], half = { sellers: [{ userId: 'sam', percent: '50' }, { userId: 'ann', percent: '50' }] }
  assert.deepEqual(paid(over('sales', '10', { components: [{ method: 'slab', measure: 'amount', mode: 'progressive', basis: 'profit', slabs: [{ from: '0', to: null, rate: '10' }] }] }), s), ['50.00'])
  assert.deepEqual(paid(over('sales', '10', { components: [{ method: 'product', basis: 'profit', rates: [{ by: 'item', id: 'S1', rate: '20' }] }] }), s), ['100.00'])
  const target = (on: string, amount: string) => over('sales', '10', { components: [{ method: 'target', reach: '100', pay: 'rate', rate: '10', on }], target: { source: 'policy', metric: 'profit', amount } })
  assert.deepEqual(paid(target('all', '1000'), s), ['50.00'], 'the target is still read on gross profit'); assert.deepEqual(paid(target('above', '800'), s), ['10.00'], 'half of the 200 above it')
  assert.deepEqual(paid(over('sales', '10'), [sale('a', '2026-01-05', 1000, [], half)]), ['25.00', '25.00'])
  const logic = (text: string) => ({ components: [], logic: { steps: [f('Pay', text)], earned: 'Pay' } })
  assert.deepEqual(paid(over('sales', '10', logic('Profit after overhead * 10%')), s), ['50.00']); assert.deepEqual(paid(over('cost', '10', logic('(Gross profit - Overhead cost) * 10%')), s), ['60.00'])
  assert.deepEqual(paid(policy({ ...logic('Profit after overhead * 10%'), release: { on: 'invoice' } }), s), ['100.00'], 'none set: the gross profit')
  // a rule made before with a step of that name still works
  assert.deepEqual(paid(policy({ logic: { steps: [f('Overhead cost', 'Sales * 5%'), f('Pay', '(Gross profit - Overhead cost) * 10%')], earned: 'Pay' }, release: { on: 'invoice' } }), s), ['75.00'])
})
test('an overhead that is empty, too high or never used is refused', () => {
  const bad = (o: R) => policyProblems(parse({ components: [{ method: 'profit', rate: '10' }], release: { on: 'full' }, ...o })).join(' ')
  assert.match(bad({ overhead: { of: 'sales', percent: '0' } }), /overhead %/); assert.throws(() => bad({ overhead: { of: 'sales', percent: '101' } })); assert.throws(() => bad({ overhead: { of: 'rent', percent: '5' } }))
  assert.match(bad({ components: [], logic: { steps: [f('Pay', 'Gross profit * 5%')], earned: 'Pay' }, overhead: { of: 'sales', percent: '5' } }), /do not take the overhead off/)
})
