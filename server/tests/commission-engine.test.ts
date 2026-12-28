import { test } from 'node:test'
import assert from 'node:assert/strict'
import { D } from '../src/money.js'
import { calculate, slabAmount, spread, type Policy, type Sale, type World } from '../src/commission/engine.js'
import { periodOf, policyProblems, PolicyZ, slabProblems } from '../src/commission/policy.js'

/* The calculation of commission by itself (Sales Commission Management, 28 Dec): every method, slab limits, release, shares, caps,
   priorities, versions. No database: figures in, figures out. */
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const SLABS = [{ from: '0', to: '50000', rate: '1' }, { from: '50000', to: '100000', rate: '2' }, { from: '100000', to: '200000', rate: '3' }, { from: '200000', to: null, rate: '4' }]
const config = (o: R = {}): R => ({ components: [{ method: 'sales', rate: '5' }], scope: {}, frequency: 'monthly', release: { on: 'invoice' }, conditions: {}, ...o })
const input = (o: R = {}, more: R = {}) => PolicyZ.parse({ name: 'Policy', priority: 10, effectiveFrom: '2026-01-01', config: config(o), ...more })
let n = 0
const policy = (o: R = {}, more: R = {}): Policy => { const p = input(o, more), k = ++n; return { id: `p${k}`, code: `CP-${String(k).padStart(4, '0')}`, inactiveFrom: null, pinned: new Map(), versions: [{ no: 1, appliesFrom: p.effectiveFrom, ...p }] } }
const line = (no: number, net: number, o: R = {}) => ({ no, sku: `S${no}`, name: `Item ${no}`, category: 'Lights', brand: 'Philips', qty: D(o.qty ?? 1), net: D(net), profit: D(o.profit ?? net * 0.2), ...(o.sku ? { sku: o.sku } : {}), ...(o.category ? { category: o.category } : {}), ...(o.brand ? { brand: o.brand } : {}) })
const sale = (id: string, net: number, o: R = {}): Sale => {
  const due = D(o.due ?? net * 1.05), paid = D(o.paid ?? 0)
  return { kind: 'invoice', id, no: id.toUpperCase(), date: '2026-03-10', branchId: 'dubai', customerId: 'c1', customer: 'Client', groupId: null, currency: 'AED', rate: '1', net: D(net), due, paid, money: paid.isZero() ? [] : [{ date: o.paidOn ?? o.date ?? '2026-03-20', no: 'RV-1', amount: paid }],
    discountPct: D(0), till: false, newCustomer: false, sellers: [{ userId: 'sam', percent: '100' }], lines: o.lines ?? [line(1, net, o)], ...Object.fromEntries(Object.entries(o).filter(([k]) => ['date', 'branchId', 'customerId', 'groupId', 'sellers', 'discountPct', 'till', 'newCustomer', 'kind', 'money'].includes(k))) } as Sale
}
const run = (sales: Sale[], policies: Policy[], w: Partial<World> = {}) => calculate({ sales, policies, today: '2026-06-30', teams: new Map(), targetOf: () => null, ...w })
const sum = (r: ReturnType<typeof run>, k: 'calculated' | 'released' = 'calculated', who?: string) => r.earned.filter(e => !who || e.userId === who).reduce((s, e) => s.plus(e[k]), D(0)).toFixed(2)

test('sales, gross profit and collection each on their own basis, before VAT', () => {
  const s = [sale('a', 1000, { profit: 300, paid: 525 })]
  assert.equal(sum(run(s, [policy()])), '50.00')
  assert.equal(sum(run(s, [policy({ components: [{ method: 'profit', rate: '10' }] })])), '30.00')
  assert.equal(sum(run(s, [policy({ components: [{ method: 'collection', rate: '2' }] })])), '10.00', '525 with VAT is 500 before it')
})

test('a sale at a loss earns nothing on profit, unless the policy counts losses', () => {
  const s = [sale('a', 1000, { profit: 300 }), sale('b', 1000, { profit: -100 })]
  assert.equal(sum(run(s, [policy({ components: [{ method: 'profit', rate: '10' }] })])), '30.00')
  assert.equal(sum(run(s, [policy({ components: [{ method: 'profit', rate: '10', losses: true }] })])), '20.00')
})

test('slab limits: progressive and flat, at each limit and a fil either side', () => {
  const at = (v: string, mode: 'progressive' | 'flat') => slabAmount(SLABS, mode, 'rate', D(v), D(v), D(1)).toFixed(4)
  for (const [v, p, f] of [['0', '0.0000', '0.0000'], ['49999.99', '499.9999', '499.9999'], ['50000', '500.0000', '500.0000'], ['50000.01', '500.0002', '1000.0002'], ['100000', '1500.0000', '2000.0000'], ['100000.01', '1500.0003', '3000.0003'], ['200000', '4500.0000', '6000.0000'], ['200000.01', '4500.0004', '8000.0004'], ['300000', '8500.0000', '12000.0000']] as const) {
    assert.equal(at(v, 'progressive'), p, `progressive ${v}`); assert.equal(at(v, 'flat'), f, `flat ${v}`)
  }
  assert.equal(at('-5', 'flat'), '0.0000')
})

test('slabs over a period: shared over its sales, and they come to the period amount to the fil', () => {
  const s = [sale('a', 40000), sale('b', 35000.01), sale('c', 44999.99)], slab = (o: R) => policy({ components: [{ method: 'slab', measure: 'amount', mode: 'progressive', basis: 'sales', slabs: SLABS, ...o }] })
  assert.equal(sum(run(s, [slab({})])), '2100.00', '500 + 1,000 + 600'); assert.equal(sum(run(s, [slab({ mode: 'flat' })])), '3600.00')
  // by quantity, a rate for each unit
  assert.equal(sum(run([sale('a', 100, { qty: 8 }), sale('b', 100, { qty: 7 })], [slab({ measure: 'quantity', pay: 'unit', slabs: [{ from: 0, to: 10, rate: 1 }, { from: 10, to: '', rate: 3 }] })])), '25.00')
  // by % of target reached
  const t = { source: 'policy', metric: 'sales', amount: '100000' }, by = [{ from: 0, to: 80, rate: 0 }, { from: 80, to: 100, rate: 1 }, { from: 100, to: '', rate: 2 }]
  assert.equal(sum(run([sale('a', 90000)], [policy({ target: t, components: [{ method: 'slab', measure: 'achievement', mode: 'flat', basis: 'sales', slabs: by }] })])), '900.00')
  assert.equal(sum(run([sale('a', 70000)], [policy({ target: t, components: [{ method: 'slab', measure: 'achievement', mode: 'flat', basis: 'sales', slabs: by }] })])), '0.00')
  // a fixed amount for the slab reached
  assert.equal(sum(run(s, [slab({ mode: 'flat', pay: 'amount', slabs: [{ from: 0, to: 100000, rate: 250 }, { from: 100000, to: '', rate: 1000 }] })])), '1000.00')
})

test('the grid of slabs: overlaps, gaps, wrong ends and rates over 100% are each named', () => {
  assert.deepEqual(slabProblems(SLABS), [])
  const bad = (s: R[]) => slabProblems(s.map(x => ({ from: String(x[0]), to: x[1] === null ? null : String(x[1]), rate: String(x[2]) }))).join(' ')
  assert.match(bad([[0, 50, 1], [40, null, 2]] as never), /overlap between 40 and 50/); assert.match(bad([[0, 50, 1], [60, null, 2]] as never), /Nothing covers 50 to 60/)
  assert.match(bad([[10, null, 1]] as never), /must start at 0/); assert.match(bad([[0, 50, 1]] as never), /Nothing covers more than 50/); assert.match(bad([[0, null, 101]] as never), /more than 100%/)
  assert.match(bad([[0, 0, 1], [0, null, 1]] as never), /"to" must be more than "from"/); assert.match(bad([[0, null, 1], [50, null, 1]] as never), /no upper limit/)
})

test('fixed: for each invoice, or each unit; what came back is not paid', () => {
  const s = [sale('a', 1000, { qty: 10 }), sale('b', 500, { qty: 5 }), sale('gone', 0, { qty: 0, due: 0 })]
  assert.equal(sum(run(s, [policy({ components: [{ method: 'fixed', per: 'invoice', amount: '25' }] })])), '50.00')
  assert.equal(sum(run(s, [policy({ components: [{ method: 'fixed', per: 'quantity', amount: '1.5' }] })])), '22.50')
})

test('item, category and brand rates: the item first, then its category, then its brand, then the rest', () => {
  const s = [sale('a', 400, { lines: [line(1, 100, { sku: 'X1' }), line(2, 100, { category: 'Cables' }), line(3, 100, { category: 'Other', brand: 'Ducab' }), line(4, 100, { category: 'Other', brand: 'None', qty: 4 })] })]
  const rates = [{ by: 'item', id: 'X1', rate: 10 }, { by: 'category', id: 'cables', rate: 5 }, { by: 'brand', id: 'DUCAB', pay: 'unit', rate: 2 }]
  assert.equal(sum(run(s, [policy({ components: [{ method: 'product', basis: 'sales', otherwise: '1', rates }] })])), '18.00')
  assert.equal(sum(run(s, [policy({ components: [{ method: 'product', basis: 'sales', otherwise: '', rates }] })])), '17.00')
})

test('several methods in one policy add up, and the breakdown says what each gave', () => {
  const r = run([sale('a', 1000, { profit: 200, paid: 1050 })], [policy({ components: [{ method: 'sales', rate: 1 }, { method: 'profit', rate: 5 }, { method: 'collection', rate: 1 }, { method: 'fixed', per: 'invoice', amount: 5 }] })])
  assert.equal(sum(r), '35.00'); assert.deepEqual(r.earned[0]!.parts.map(p => Number(p.amount)), [10, 10, 10, 5])
})

test('target: nothing below it; then a rate on all or on what is above, or an amount', () => {
  const t = { source: 'policy', metric: 'sales', amount: '1000' }, on = (net: number, o: R) => sum(run([sale('a', net)], [policy({ target: t, components: [{ method: 'target', reach: 100, pay: 'rate', rate: 2, ...o }] })]))
  assert.equal(on(999.99, {}), '0.00'); assert.equal(on(1000, {}), '20.00'); assert.equal(on(1500, { on: 'above' }), '10.00'); assert.equal(on(1500, { pay: 'amount', amount: 300 }), '300.00'); assert.equal(on(800, { reach: 80 }), '16.00')
  // from Sales Targets, by period; none set earns nothing and says so
  const own = policy({ frequency: 'quarterly', target: { source: 'targets', metric: 'sales' }, components: [{ method: 'target', reach: 100, pay: 'rate', rate: 2 }] }), s = [sale('a', 600, { date: '2026-01-05' }), sale('b', 600, { date: '2026-03-31' })]
  const r = run(s, [own], { targetOf: (_u, _m, p) => p.start === '2026-01-01' && p.end === '2026-03-31' ? D(1000) : null })
  assert.equal(sum(r), '24.00'); assert.match(run(s, [own]).summaries[0]!.notes.join(), /No target is set/)
})

test('release is on its own: 10% of profit, paid out only when the invoice is settled; or in step with the payments', () => {
  const p = (on: string, o: R = {}) => policy({ components: [{ method: 'profit', rate: 10 }], release: { on, ...o } }), at = (paid: number, on: string) => run([sale('a', 1000, { profit: 300, paid })], [p(on)])
  assert.equal(sum(at(0, 'invoice'), 'released'), '30.00')
  assert.equal(sum(at(525, 'full')), '30.00'); assert.equal(sum(at(525, 'full'), 'released'), '0.00'); assert.equal(at(525, 'full').earned[0]!.waits, 'payment'); assert.equal(sum(at(1050, 'full'), 'released'), '30.00')
  assert.equal(sum(at(525, 'partial'), 'released'), '15.00'); assert.equal(sum(at(1050, 'partial'), 'released'), '30.00'); assert.equal(sum(at(0, 'partial'), 'released'), '0.00')
  const t = { source: 'policy', metric: 'sales', amount: '2000' }, on = (net: number) => run([sale('a', net, { profit: 300 })], [policy({ components: [{ method: 'profit', rate: 10 }], target: t, release: { on: 'target', reach: 100 } })])
  assert.equal(sum(on(1999), 'released'), '0.00'); assert.equal(on(1999).earned[0]!.waits, 'target'); assert.equal(sum(on(2000), 'released'), '30.00')
  // on money collected, partial release is not taken twice
  assert.equal(sum(run([sale('a', 1000, { paid: 525 })], [policy({ components: [{ method: 'collection', rate: 2 }], release: { on: 'partial' } })]), 'released'), '10.00')
})

test('collections count in the month they came in; more than the invoice is worth earns nothing', () => {
  const p = policy({ components: [{ method: 'collection', rate: 10 }] }), s = sale('a', 1000, { paid: 2000, money: [{ date: '2026-03-20', no: 'RV-1', amount: D(525) }, { date: '2026-04-02', no: 'RV-2', amount: D(1475) }] })
  const by = Object.fromEntries(run([s], [p]).earned.map(e => [e.period.start, e.calculated.toFixed(2)])); assert.deepEqual(by, { '2026-03-01': '50.00', '2026-04-01': '50.00' })
})

test('limits: minimum margin, minimum sales, most commission, discount, invoice size, days to pay, till, new customers', () => {
  const s = [sale('a', 1000, { profit: 50 }), sale('b', 3000, { profit: 900 })]
  const m = run(s, [policy({ minMargin: 10 })]); assert.equal(sum(m), '150.00'); assert.match(m.skipped[0]!.why, /5.00% is below 10%/)
  assert.equal(sum(run(s, [policy({ minSales: 4000 })])), '200.00'); assert.equal(sum(run(s, [policy({ minSales: '4000.01' })])), '0.00')
  const c = run([...s, sale('c', 1000)], [policy({ maxCommission: 100 })]); assert.equal(sum(c), '100.00'); assert.match(c.summaries[0]!.notes.join(), /Kept to the most of 100; 250.00 was earned/)
  assert.equal(sum(run([sale('a', 1000, { discountPct: D(12) })], [policy({ conditions: { maxDiscount: 10 } })])), '0.00'); assert.equal(sum(run(s, [policy({ conditions: { minInvoice: 1001 } })])), '150.00')
  const late = (d: string) => sum(run([sale('a', 1000, { paid: 1050, paidOn: d })], [policy({ conditions: { paidWithin: 30 } })])); assert.equal(late('2026-04-09'), '50.00'); assert.equal(late('2026-04-10'), '0.00')
  assert.equal(sum(run([sale('a', 1000, { till: true })], [policy()])), '0.00'); assert.equal(sum(run([sale('a', 1000, { till: true })], [policy({ conditions: { till: true } })])), '50.00')
  assert.equal(sum(run([sale('a', 1000), sale('b', 1000, { newCustomer: true })], [policy({ conditions: { newCustomers: true } })])), '50.00')
})

test('who and what it covers: every list empty is All, several choices at once, and only the lines that fit', () => {
  const s = [sale('a', 1000, { lines: [line(1, 400), line(2, 600, { brand: 'Ducab', category: 'Cables' })] }), sale('b', 1000, { branchId: 'sharjah', customerId: 'c2', groupId: 'vip', sellers: [{ userId: 'ann', percent: '100' }] })], on = (scope: R) => sum(run(s, [policy({ scope })], { teams: new Map([['t1', new Set(['ann'])]]) }))
  assert.equal(on({}), '100.00'); assert.equal(on({ branches: ['dubai'] }), '50.00'); assert.equal(on({ branches: ['dubai', 'sharjah'] }), '100.00'); assert.equal(on({ salesmen: ['ann'] }), '50.00'); assert.equal(on({ teams: ['t1'] }), '50.00'); assert.equal(on({ salesmen: ['sam'], teams: ['t1'] }), '100.00')
  assert.equal(on({ customers: ['c1'] }), '50.00'); assert.equal(on({ customerGroups: ['vip'] }), '50.00'); assert.equal(on({ brands: ['ducab'] }), '30.00'); assert.equal(on({ categories: ['cables', 'lights'] }), '100.00'); assert.equal(on({ items: ['S2'] }), '30.00')
})

test('several policies: the first by priority takes the sale, unless both allow others', () => {
  const s = [sale('a', 1000)], a = (o: R, pr: number) => policy(o, { priority: pr })
  const one = run(s, [a({ components: [{ method: 'sales', rate: 2 }] }, 20), a({ components: [{ method: 'sales', rate: 5 }] }, 10)]); assert.equal(sum(one), '50.00'); assert.match(one.skipped[0]!.why, /higher priority/)
  assert.equal(sum(run(s, [a({ allowOthers: true }, 10), a({ allowOthers: true, components: [{ method: 'sales', rate: 2 }] }, 20)])), '70.00')
  assert.equal(sum(run(s, [a({ allowOthers: true }, 10), a({ components: [{ method: 'sales', rate: 2 }] }, 20)])), '50.00')
})

test('shared: several salesmen on the invoice, and a share for the manager by policy; nothing is lost to rounding', () => {
  const s = [sale('a', 1000, { sellers: [{ userId: 'sam', percent: '60' }, { userId: 'ann', percent: '40' }] })]
  const r = run(s, [policy()]); assert.equal(sum(r, 'calculated', 'sam'), '30.00'); assert.equal(sum(r, 'calculated', 'ann'), '20.00')
  const m = run([sale('a', 100.1)], [policy({ sharing: [{ userId: 'seller', percent: '33.333' }, { userId: 'boss', percent: '66.667' }] })]); assert.equal(sum(m), '5.01'); assert.equal(sum(m, 'calculated', 'boss'), '3.34')
  assert.equal(run([sale('a', 1000)], [policy({ sharing: [{ userId: 'seller', percent: 80 }, { userId: 'sam', percent: 20 }] })]).earned.length, 1, 'one row for one person')
  assert.match(policyProblems(input({ sharing: [{ userId: 'seller', percent: 80 }] })).join(), /come to 80%/)
})

test('versions: a period keeps the version it is held to; a later one starts where it applies', () => {
  const p = policy(); p.versions.push({ ...p.versions[0]!, no: 2, appliesFrom: '2026-04-01', config: input({ components: [{ method: 'sales', rate: 10 }] }).config })
  const s = [sale('a', 1000), sale('b', 1000, { date: '2026-04-05' })], by = () => run(s, [p]).earned.map(e => [e.no, e.version, e.calculated.toFixed(2)])
  assert.deepEqual(by(), [['A', 1, '50.00'], ['B', 2, '100.00']]); p.pinned.set('2026-04-01', 1); assert.deepEqual(by(), [['A', 1, '50.00'], ['B', 1, '50.00']])
  p.inactiveFrom = '2026-04-01'; assert.equal(run(s, [p]).earned.length, 1)
})

test('approved lines stay with their policy when masters or priorities change later; what the monthly plans paid is left alone', () => {
  const old = policy({ scope: { brands: ['Philips'] } }), other = policy({ components: [{ method: 'sales', rate: 9 }] }, { priority: 1 }), s = [sale('a', 1000, { brand: 'Renamed' })]
  assert.equal(sum(run(s, [old, other], { held: new Map([[`${old.id}|sam|a`, new Set([1])]]) })), '50.00'); assert.equal(sum(run(s, [other], { elsewhere: new Set(['sam|a']) })), '0.00')
})

test('a credit note with no invoice takes commission back in its own month', () => {
  const c = sale('cn', -200, { kind: 'credit', due: -210, qty: -1, profit: -40 }); assert.equal(sum(run([sale('a', 1000), c], [policy()])), '40.00'); assert.equal(sum(run([sale('a', 1000), c], [policy({ components: [{ method: 'profit', rate: 10 }] })])), '16.00')
})

test('what stops a policy from being used is said in words; periods; splitting an amount', () => {
  const why = (o: R, more: R = {}) => policyProblems(input(o, more)).join(' ')
  assert.equal(why({}), ''); assert.match(why({ components: [{ method: 'target', reach: 100, pay: 'rate', rate: 2 }] }), /Set the target/); assert.match(why({ components: [{ method: 'target', reach: 100, pay: 'amount' }], target: { source: 'policy', metric: 'sales', amount: 0 } }), /Enter the amount paid.*above zero/)
  assert.match(why({ release: { on: 'target' } }), /Enter how much of the target/); assert.match(why({}, { effectiveTo: '2025-01-01' }), /before the start/); assert.throws(() => input({ components: [{ method: 'sales', rate: 101 }] }))
  assert.throws(() => input({ components: [{ method: 'sales', rate: -1 }] })); assert.throws(() => input({ components: [] })); assert.throws(() => input({}, { effectiveFrom: '2026-02-30' }))
  assert.deepEqual(periodOf('2028-02-29', 'monthly'), { start: '2028-02-01', end: '2028-02-29' }); assert.deepEqual(periodOf('2026-05-01', 'quarterly'), { start: '2026-04-01', end: '2026-06-30' }); assert.deepEqual(periodOf('2026-05-01', 'annually'), { start: '2026-01-01', end: '2026-12-31' })
  assert.equal(spread(D('10'), [D(1), D(1), D(1)]).reduce((s, x) => s.plus(x), D(0)).toFixed(2), '10.00'); assert.equal(spread(D('0.01'), [D(1), D(1)]).map(x => x.toFixed(2)).sort().join(), '0.00,0.01')
})

test('categories in a tree: a main category covers what is under it, and the closest rate wins', () => {
  const s = [sale('a', 200, { lines: [{ ...line(1, 100), cats: ['ball', 'pen', 'stationery'] }, { ...line(2, 100), cats: ['paper', 'stationery'] }] })]
  assert.equal(sum(run(s, [policy({ scope: { categories: ['stationery'] } })])), '10.00'); assert.equal(sum(run(s, [policy({ scope: { categories: ['pen'] } })])), '5.00')
  assert.equal(sum(run(s, [policy({ components: [{ method: 'product', basis: 'sales', otherwise: '', rates: [{ by: 'category', id: 'stationery', rate: 1 }, { by: 'category', id: 'pen', rate: 4 }] }] })])), '5.00')
})
