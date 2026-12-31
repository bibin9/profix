import { test } from 'node:test'
import assert from 'node:assert/strict'
import { D } from '../src/money.js'
import { calculate, duesOf, type Due, type Policy, type Sale, type World } from '../src/commission/engine.js'
import { compile, formulaOf, LogicZ, StepZ, work } from '../src/commission/logic.js'
import { policyProblems, PolicyZ } from '../src/commission/policy.js'

/* The commission logic builder (31 Dec) by itself: the formula language, the figures of overdue, the share released and what is
   held. No database: figures in, figures out. */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const f = (name: string, text: string, unit = 'amount') => ({ type: 'formula', name, text, unit })
const logic = (steps: R[], o: R = {}) => LogicZ.parse({ steps, earned: steps[0]!.name, ...o })
const FIG: R = { 'Sales': 250000, 'Gross profit': 100000, 'Target': 200000, 'Overdue collected %': 0.7, 'Overdue to collect': 200000, 'Overdue collected': 140000 }
const calc = (text: string, more: R = {}) => { const c = compile(logic([f('Result', text)])); assert.deepEqual(c.problems, [], text); return work(c.ok!, n => D({ ...FIG, ...more }[n] ?? 0)).steps[0]!.value.toString() }
const wrong = (text: string) => compile(logic([f('Result', text)])).problems.map(p => p.text).join(' ')

test('formulas: arithmetic, percentages, order of work, conditions and tables', () => {
  assert.equal(calc('Gross profit * 5%'), '5000'); assert.equal(calc('gross   PROFIT × 5 %'), '5000'); assert.equal(calc('[Gross profit]*5%'), '5000')
  assert.equal(calc('2 + 3 * 4 - 6 / 2'), '11'); assert.equal(calc('(2 + 3) * -4'), '-20'); assert.equal(calc('10 - 4 - 3'), '3')
  assert.equal(calc('IF(Overdue to collect = 0, 100%, Overdue collected / Overdue to collect)'), '0.7')
  assert.equal(calc('IF(Overdue to collect = 0, 100%, Overdue collected / Overdue to collect)', { 'Overdue to collect': 0 }), '1')
  assert.equal(calc('IF(AND(Sales >= 200000, NOT(Gross profit < 1)), 7, 8)'), '7'); assert.equal(calc('IF(OR(Sales < 1, Target <> 200000), 7, 8)'), '8')
  assert.equal(calc('MIN(Sales, Target) * 3% + MAX(0, Sales - Target) * 5%'), '8500'); assert.equal(calc('PARTS(Sales, 0, 3%, 200000, 5%)'), '8500')
  assert.equal(calc('ROUND(10 / 3, 2)'), '3.33'); assert.equal(calc('ABS(-4)'), '4')
  for (const [at, want] of [[0.4999, '0'], [0.5, '0.5'], [0.79, '0.5'], [0.8, '1'], [1, '1']] as const) assert.equal(calc('BAND(Overdue collected %, 0, 0, 50%, 50%, 80%, 100%)', { 'Overdue collected %': at }), want)
})

test('a longer name is read before a shorter one inside it, and names are whole words', () => {
  assert.equal(calc('Overdue collected % * 100'), '70'); assert.equal(calc('Overdue collected / 1000'), '140')
  assert.match(wrong('Salesman * 2'), /"Salesman" is not a figure or an earlier step/)
})

test('what cannot be worked out is said in plain words, and nothing runs as code', () => {
  for (const [text, say] of [['Gross profit *', /stops too early/], ['Profits * 5%', /"Profits" is not a figure/], ['(1 + 2', /"\)" is missing/], ['1 2', /missing before 2/], ['Sales > 5', /condition cannot be used/], ['IF(Sales, 1, 2)', /starts with a condition/], ['IF(Sales > 1, 2)', /IF is written/],
    ['MIN(1)', /MIN is written/], ['BAND(Sales, 0)', /BAND is written/], ['BAND(Sales, 5, 1, 5, 2)', /higher than the one before/], ['Sales % 5', /% only after a number/], ['1 < 2 < 3', /two things at a time/], ['process.exit(1)', /not a figure/], ['constructor', /not a figure/], ['Sales; 1', /missing before/], ['${1}', /cannot be used/], ['IF Sales', /Put "\(" after IF/], ['[Nope]', /not a figure/], ['[Sales', /not closed/]] as const) assert.match(wrong(text), say, text)
  assert.match(wrong('('.repeat(80) + '1' + ')'.repeat(80)), /nested too deep/)
})

test('steps: only the ones above, no two alike, no figure\'s name, and the commission is an amount', () => {
  const said = (l: R) => compile(LogicZ.parse(l)).problems.map(p => p.text).join(' ')
  assert.match(said({ steps: [f('First', 'Second * 2'), f('Second', 'Sales')], earned: 'Second' }), /"Second" comes later/)
  assert.match(said({ steps: [f('Pay', 'Pay * 2')], earned: 'Pay' }), /comes later/)
  assert.match(said({ steps: [f('Pay', '1'), f('pay', '2')], earned: 'Pay' }), /Two steps are called/)
  assert.match(said({ steps: [f('Sales', '1')], earned: 'Sales' }), /already the name of a figure/); assert.match(said({ steps: [f('Max', '1')], earned: 'Max' }), /word formulas use/)
  assert.match(said({ steps: [f('Pay', '1', 'percent')], earned: 'Pay' }), /must be an amount/); assert.match(said({ steps: [f('Pay', '1')], earned: 'Other' }), /Choose the step that is the commission/)
  assert.match(said({ steps: [f('Pay', '1')], earned: 'Pay', share: 'Pay' }), /shown as a percentage/)
})

test('steps from pick lists read the same as typed ones', () => {
  const n = (v: string) => ({ is: 'name', v }), num = (v: string) => ({ is: 'number', v }), pct = (v: string) => ({ is: 'percent', v }), text = (s: R) => formulaOf(StepZ.parse({ name: 'Step', ...s }))
  assert.equal(text({ type: 'calc', first: n('Gross profit'), more: [{ op: '*', by: pct('5') }] }), '[Gross profit] * 5%')
  const long = text({ type: 'calc', first: n('Sales'), more: [{ op: '-', by: n('Target') }, { op: '*', by: pct('10') }, { op: 'max', by: num('0') }] })
  assert.equal(long, 'MAX(([Sales] - [Target]) * 10%, 0)'); assert.equal(calc(long), '5000', 'worked out from the top down, as it is read')
  assert.equal(calc(text({ type: 'table', of: n('Overdue collected %'), mode: 'flat', from: 'percent', gives: 'percent', rows: [{ from: '0', value: '0' }, { from: '50', value: '50' }, { from: '80', value: '100' }] })), '0.5')
  assert.equal(calc(text({ type: 'if', tests: [{ a: n('Sales'), cmp: '>=', b: num('200,000') }, { a: n('Gross profit'), cmp: '>', b: num('1') }], then: n('Gross profit'), other: num('0') })), '100000')
  assert.equal(calc(text({ type: 'calc', first: num('10'), more: [{ op: '-', by: num('-5') }] })), '15')
})

test('dividing by zero counts as nothing and is told; a commission below zero pays nothing', () => {
  const r = (t: string) => work(compile(logic([f('Pay', t)])).ok!, () => D(0))
  assert.equal(r('5 / Sales').earned.toString(), '0'); assert.match(r('5 / Sales').notes.join(), /divided by zero/)
  assert.equal(r('Sales - 100').earned.toString(), '0'); assert.match(r('Sales - 100').notes.join(), /below zero/)
})

/* ---------------- with sales and what is overdue ---------------- */
const sale = (id: string, date: string, profit: number, o: R = {}): Sale => ({ kind: 'invoice', id, no: id.toUpperCase(), date, branchId: 'dubai', customerId: 'c1', customer: 'Client', groupId: null, currency: 'AED', rate: '1', net: D(profit * 5), due: D(profit * 5.25), paid: D(0), money: [], discountPct: D(0), till: false, newCustomer: false,
  sellers: [{ userId: 'sam', percent: '100' }], lines: [{ no: 1, sku: 'S1', name: 'Item', category: '', brand: '', qty: D(1), net: D(profit * 5), profit: D(profit) }], ...o })
const due = (id: string, dueDate: string, amount: number, paid: [string, number][] = [], o: R = {}): Due => ({ id, date: '2025-12-01', dueDate, branchId: 'dubai', customerId: 'c1', groupId: null, amount: D(amount), money: paid.map(([date, a]) => ({ date, no: 'RV', amount: D(a) })), sellers: [{ userId: 'sam', percent: '100' }], ...o })
const RULE = { steps: [f('Commission earned', 'Gross profit * 5%'), f('Share to pay', 'Overdue collected %', 'percent')], earned: 'Commission earned', share: 'Share to pay' }
let k = 0
const policy = (l: R = RULE, o: R = {}): Policy => { const p = PolicyZ.parse({ name: 'Logic', priority: 1, effectiveFrom: '2026-01-01', config: { components: [], logic: l, scope: {}, frequency: 'monthly', release: { on: l.share ? 'logic' : 'invoice' }, conditions: {}, ...o } }); assert.deepEqual(policyProblems(p), []); return { id: `p${++k}`, code: 'CP-0001', inactiveFrom: null, pinned: new Map(), versions: [{ no: 1, appliesFrom: p.effectiveFrom, ...p }] } }
const run = (p: Policy, w: Partial<World>) => calculate({ sales: [], policies: [p], today: '2026-02-10', teams: new Map(), targetOf: () => null, ...w })
const of = (r: ReturnType<typeof run>, start: string, k: 'calculated' | 'released' = 'released') => r.earned.filter(e => e.period.start === start).reduce((s, e) => s.plus(e[k]), D(0)).toFixed(2)

test('the customer\'s rule: 5% of profit, released by the share of the overdue collected', () => {
  const s = [sale('a', '2026-01-05', 60000), sale('b', '2026-01-20', 40000)]
  for (const [paid, want] of [[140000, '3500.00'], [60000, '1500.00'], [0, '0.00'], [200000, '5000.00']] as const) {
    const r = run(policy(), { sales: s, dues: [due('x', '2025-12-31', 200000, paid ? [['2026-01-25', paid]] : [])] })
    assert.equal(of(r, '2026-01-01', 'calculated'), '5000.00'); assert.equal(of(r, '2026-01-01'), want, `${paid} collected`)
  }
  assert.equal(of(run(policy(), { sales: s, dues: [] }), '2026-01-01'), '5000.00', 'nothing overdue: all of it')
  const e = run(policy(), { sales: s, dues: [due('x', '2025-12-31', 200000, [['2026-01-25', 140000]])] }).earned[0]!
  assert.deepEqual([e.logic!.total, e.logic!.steps.map(x => x.value), e.logic!.releases.map(x => x.share), e.waits], ['5000.00', ['5000', '0.7'], ['0.7'], 'rule'])
  assert.deepEqual(e.logic!.figures.map(x => [x.name, x.value]), [['Gross profit', '100000'], ['Overdue collected %', '0.7'], ['Overdue to collect', '200000'], ['Overdue collected', '140000']])
})

test('nothing is released before the period is over, and what is held goes on with the next period', () => {
  const s = [sale('a', '2026-01-05', 100000), sale('b', '2026-02-05', 80000)], dues = [due('x', '2025-12-31', 200000, [['2026-01-25', 140000], ['2026-02-20', 48000]])]
  assert.equal(of(run(policy(), { sales: s, dues, today: '2026-01-31' }), '2026-01-01'), '0.00'); assert.equal(run(policy(), { sales: s, dues, today: '2026-01-31' }).earned[0]!.waits, 'period')
  const march = run(policy(), { sales: s, dues, today: '2026-03-01' })
  // January 5,000 at 70%, then its 1,500 at February's 80% (48,000 of 60,000): 4,700. February 4,000 at 80%: 3,200. Held: 1,100
  assert.equal(of(march, '2026-01-01'), '4700.00'); assert.equal(of(march, '2026-02-01'), '3200.00')
  const drop = run(policy({ ...RULE, held: 'drop' }), { sales: s, dues, today: '2026-03-01' })
  assert.equal(of(drop, '2026-01-01'), '3500.00'); assert.equal(of(drop, '2026-02-01'), '3200.00')
  // a month without a sale still collects, and releases what was held
  assert.equal(of(run(policy(), { sales: [s[0]!], dues, today: '2026-03-01' }), '2026-01-01'), '4700.00')
})

test('overdue: from the day after the due date, only money received after it, part paid, shared and later returns', () => {
  const p = { start: '2026-01-01', end: '2026-01-31' }, at = (d: Due[], u = 'sam', today = '2026-03-01') => { const x = duesOf({ dues: d, today }, u, p); return [x.toCollect, x.collected, x.left].map(v => v.toString()) }
  assert.deepEqual(at([due('a', '2026-01-10', 100, [['2026-01-10', 100]])]), ['0', '0', '0'], 'paid on its due date')
  assert.deepEqual(at([due('a', '2026-01-10', 100, [['2026-01-11', 100]])]), ['100', '100', '0'], 'a day late')
  assert.deepEqual(at([due('a', '2026-01-10', 100, [['2026-01-05', 40], ['2026-01-20', 30], ['2026-02-02', 30]])]), ['60', '30', '30'])
  assert.deepEqual(at([due('a', '2026-01-31', 100)]), ['0', '0', '0'], 'overdue only from February'); assert.deepEqual(at([due('a', '2025-11-30', 100, [['2025-12-15', 60]])]), ['40', '0', '40'])
  assert.deepEqual(at([due('a', '2025-12-31', 100, [['2026-01-09', 50]], { sellers: [{ userId: 'sam', percent: '60' }, { userId: 'ann', percent: '40' }] })], 'ann'), ['40', '20', '20'])
  const x = duesOf({ dues: [due('a', '2025-10-31', 100), due('b', '2025-12-15', 50, [], { sellers: [{ userId: 'ann', percent: '100' }] })], limits: new Map([['c1', D(90)]]), today: '2026-03-01' }, 'sam', p)
  assert.deepEqual([x.over30, x.over60, x.over90, x.open, x.above].map(v => v.toString()), ['100', '100', '100', '100', '40'], '60 above the limit, two thirds of the balance is his')
})

test('own figures, a period without a sale, the team, a target and the most one can earn', () => {
  const own = [{ name: 'Customer rating', unit: 'number' as const }], bonus = { steps: [{ ...f('Bonus', 'Customer rating * 100') }], earned: 'Bonus' }
  const p = PolicyZ.parse({ name: 'Rating', priority: 1, effectiveFrom: '2026-01-01', config: { components: [], logic: bonus, scope: { salesmen: ['ann'] }, frequency: 'monthly', release: { on: 'invoice' }, conditions: {} } })
  assert.match(policyProblems(p).join(), /not a figure/); assert.deepEqual(policyProblems(p, own), [])
  const pol: Policy = { id: 'r', code: 'CP-0009', inactiveFrom: null, pinned: new Map(), versions: [{ no: 1, appliesFrom: '2026-01-01', ...p }] }
  const r = run(pol, { own, ownOf: (_u, _n, q) => (q.start === '2026-01-01' ? D('4.5') : null), branchOf: new Map([['ann', 'dubai']]) })
  assert.deepEqual(r.earned.map(e => [e.kind, e.no, e.userId, e.branchId, e.calculated.toFixed(2), e.released.toFixed(2)]), [['period', 'CP-0009', 'ann', 'dubai', '450.00', '450.00']])
  assert.match(r.summaries.find(s => s.period.start === '2026-02-01')!.notes.join(), /not entered/)
  const team = policy({ steps: [f('Team bonus', 'IF(Team sales >= Team target, Team profit * 1% / Team members, 0)')], earned: 'Team bonus' }, { target: { source: 'targets', metric: 'sales', amount: null } })
  const t = run(team, { sales: [sale('a', '2026-01-05', 3000), sale('b', '2026-01-06', 1000, { sellers: [{ userId: 'ann', percent: '100' }] })], teams: new Map([['t1', new Set(['sam', 'ann'])]]), targetOf: () => D(10000) })
  assert.deepEqual(t.earned.map(e => e.calculated.toFixed(2)), ['20.00', '20.00'])
  assert.match(policyProblems(PolicyZ.parse({ ...p, config: { ...p.config, logic: { steps: [f('Pay', 'Target * 1%')], earned: 'Pay' } } })).join(), /Set the target/)
  assert.equal(of(run(policy(RULE, { maxCommission: '1000' }), { sales: [sale('a', '2026-01-05', 100000)], dues: [] }), '2026-01-01'), '1000.00')
})

test('ready-made methods or logic, not both; the older policies read as before', () => {
  const base = { name: 'Mix', priority: 1, effectiveFrom: '2026-01-01' }, c = (o: R) => ({ ...base, config: { components: [{ method: 'sales', rate: '5' }], scope: {}, frequency: 'monthly', release: { on: 'invoice' }, conditions: {}, ...o } })
  assert.match(policyProblems(PolicyZ.parse(c({ logic: RULE }))).join(), /not both/); assert.match(policyProblems(PolicyZ.parse(c({ release: { on: 'logic' } }))).join(), /Only custom logic/)
  assert.throws(() => PolicyZ.parse(c({ components: [] })), /Choose how commission is worked out/); assert.equal(PolicyZ.parse(c({})).config.logic, null)
})
