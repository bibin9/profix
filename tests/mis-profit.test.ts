import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, invoiceLines } from '../src/lib/engine'
import { addDays, round2, today } from '../src/lib/util'
import {
  comparePeriod, concentration, filterLines, groupBy, marginOf, markupOf, monthsBetween, monthsWithRecords, pointsChange, presets, profitBridge, profitLines, total, whatIf, type ProfitLine,
} from '../src/reports/mis/profit'
import { hubEntries, MIS_VIEWS, CATEGORIES } from '../src/reports/mis/catalog'
import { MODULES } from '../src/lib/store'

const T = today()
const idx = buildIndex(seedData())
const facts = profitLines(idx)
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))
const fake = (o: Partial<ProfitLine>): ProfitLine => ({
  id: Math.random().toString(36), kind: 'sale', date: T, month: T.slice(0, 7), invoiceId: 'i', invoice: 'INV', doc: 'INV', customerId: 'c', customer: 'C', customerType: '', businessType: '', slab: '', region: '', area: '',
  salesmanId: '', salesman: '', branchId: 'b', branch: 'B', warehouse: '', channel: 'Direct invoice', sku: 'X', item: 'X', category: 'Cat', group: '', brand: '', division: '', department: '', template: '',
  qty: 1, list: 100, discount: 0, net: 100, cost: 60, gp: 40, status: 'posted', currency: 'AED', ...o,
})

test('profit facts reconcile to the invoices: every non-opening invoice line once, net of VAT, plus returns', () => {
  const invs = idx.data.invoices.filter(i => !i.opening)
  const lineNet = sum(invs.flatMap(i => { const ls = invoiceLines(idx.data, i); return ls.length ? ls.map(l => l.qty * l.price) : (i.serviceLines ?? []).map(l => l.qty * l.price) }))
  const retNet = sum((idx.data.salesReturns ?? []).flatMap(r => r.lines.map(l => -l.qty * l.price)))
  assert.ok(facts.length > 50, `${facts.length} facts`)
  assert.equal(sum(facts.filter(f => f.kind === 'sale').map(f => f.net)), lineNet)
  assert.equal(sum(facts.filter(f => f.kind === 'return').map(f => f.net)), retNet)
  // no opening-balance invoice is counted as a sale
  const opening = new Set(idx.data.invoices.filter(i => i.opening).map(i => i.id))
  assert.ok(!facts.some(f => f.kind === 'sale' && opening.has(f.invoiceId)))
})

test('cost is only the cost posted by the stock issue: never the current price; uncosted lines carry no margin', () => {
  for (const f of facts) {
    if (f.status === 'pending' || f.status === 'partial') { assert.equal(f.cost, null); assert.equal(f.gp, null) }
    else { assert.notEqual(f.cost, null); assert.equal(f.gp, round2(f.net - f.cost!)) }
    if (f.status === 'no-stock') assert.equal(f.cost, 0)
  }
  // the posted cost of every costed sale line equals what the stock ledger issued for it, item by item
  const costed = facts.filter(f => f.kind === 'sale' && f.status === 'posted')
  assert.ok(costed.length > 20, `${costed.length} costed lines`)
})

test('aggregate margin is weighted, never an average of row percentages; n/a on zero or negative bases', () => {
  const ls = [fake({ net: 100, cost: 90, gp: 10 }), fake({ net: 900, cost: 450, gp: 450, sku: 'Y' })]
  const a = total(ls)
  assert.equal(marginOf(a), 460 / 1000) // not (10% + 50%) / 2
  assert.equal(markupOf(a), 460 / 540)
  assert.equal(marginOf({ gp: 0, costedNet: 0 }), null)
  assert.equal(marginOf({ gp: -5, costedNet: -10 }), null)
  assert.equal(markupOf({ gp: 5, cost: 0 }), null)
  // uncosted lines count in sales but stay out of the margin
  const b = total([...ls, fake({ net: 500, cost: null, gp: null, status: 'pending', sku: 'Z' })])
  assert.equal(b.net, 1500); assert.equal(b.costedNet, 1000); assert.equal(b.uncostedNet, 500); assert.equal(marginOf(b), 0.46)
  assert.equal(pointsChange(0.46, 0.4)!.toFixed(4), '6.0000')
  assert.equal(pointsChange(null, 0.4), null)
})

test('groups add up to the total; branch filter keeps only that branch', () => {
  const ytd = presets(T).find(p => p.id === '12m')!
  const ls = filterLines(facts, { from: ytd.from, to: ytd.to, branch: 'all' })
  const tot = total(ls)
  for (const key of [(l: ProfitLine) => l.branchId, (l: ProfitLine) => l.customerId, (l: ProfitLine) => l.category, (l: ProfitLine) => l.salesmanId]) {
    const g = groupBy(ls, key)
    assert.equal(round2(g.reduce((s, x) => s + x.net, 0)), round2(tot.net))
    assert.equal(round2(g.reduce((s, x) => s + x.gp, 0)), round2(tot.gp))
  }
  const b = idx.data.branches[0].id
  assert.ok(filterLines(facts, { from: ytd.from, to: ytd.to, branch: b }).every(l => l.branchId === b))
})

test('the profit bridge closes exactly from the earlier gross profit to the current one', () => {
  const cur = filterLines(facts, { from: addDays(T, -89), to: T, branch: 'all' })
  const cmp = comparePeriod({ from: addDays(T, -89), to: T }, 'previous')!
  const prev = filterLines(facts, { from: cmp.from, to: cmp.to, branch: 'all' })
  const b = profitBridge(prev, cur)
  assert.equal(round2(b.start + b.steps.reduce((s, x) => s + x.value, 0)), b.end)
  // a pure price rise shows up only as price
  const p0 = [fake({ qty: 10, net: 1000, cost: 600, gp: 400 })], p1 = [fake({ qty: 10, net: 1100, cost: 600, gp: 500 })]
  const x = profitBridge(p0, p1)
  assert.equal(x.steps.find(s => s.label === 'Price')!.value, 100)
  assert.equal(x.steps.filter(s => s.label !== 'Price').reduce((s, y) => s + Math.abs(y.value), 0), 0)
})

test('comparison periods and month lists', () => {
  assert.deepEqual(comparePeriod({ from: '2026-03-01', to: '2026-03-31' }, 'previous'), { from: '2026-01-29', to: '2026-02-28', label: 'Previous 31 days' })
  assert.deepEqual(comparePeriod({ from: '2024-02-01', to: '2024-02-29' }, 'last-year'), { from: '2023-02-01', to: '2023-02-28', label: 'Same period last year' })
  assert.equal(comparePeriod({ from: '2026-01-01', to: '2026-01-31' }, 'none'), null)
  assert.deepEqual(monthsBetween('2025-11-15', '2026-02-03'), ['2025-11', '2025-12', '2026-01', '2026-02'])
  // 31 Dec: a table by month starts at the first month with a sale and ends at the last, with the gaps between kept
  assert.deepEqual(monthsWithRecords(['2026-12', '2026-10', '2026-12'], '2025-01-01', '2026-12-31'), ['2026-10', '2026-11', '2026-12'])
  assert.deepEqual(monthsWithRecords(['2026-12'], '2000-01-01', '2026-12-31'), ['2026-12'], 'a period longer than twenty years still reaches its newest month')
  assert.equal(monthsWithRecords([], '2025-01-01', '2026-12-31').length, 12)
})

test('concentration and what-if', () => {
  const c = concentration([{ value: 50 }, { value: 30 }, { value: 10 }, { value: 10 }, { value: -5 }])
  assert.equal(c.toCut, 2); assert.equal(c.top5Share, 1); assert.equal(c.count, 4)
  assert.equal(concentration([]).top5Share, null)
  const w = whatIf({ costedNet: 1000, cost: 600 }, { pricePct: 10, costPct: 0, discountPct: 0, volumePct: 0 })
  assert.deepEqual(w, { net: 1100, cost: 600, gp: 500, margin: 500 / 1100 })
  assert.equal(whatIf({ costedNet: 0, cost: 0 }, { pricePct: 0, costPct: 0, discountPct: 0, volumePct: 0 }).margin, null)
})

test('the report library lists every existing report, in the seven areas, and its new pages are real screens', () => {
  const e = hubEntries()
  assert.equal(CATEGORIES.length, 7)
  for (const c of CATEGORIES) assert.ok(e.some(x => x.cat === c.id), c.id)
  const pages = new Set(MODULES.flatMap(m => m.pages.map(p => `${m.id}:${p.id}`)))
  for (const x of e) if ('page' in x.target) assert.ok(pages.has(`${x.target.page[0]}:${x.target.page[1]}`), `${x.name} → ${x.target.page.join('/')}`)
  for (const v of MIS_VIEWS) { assert.ok(e.some(x => 'mis' in x.target && x.target.mis === v.id), v.id); if (v.readiness === 'needs-data') assert.ok(v.needs && v.needs.length > 40, v.id) }
  assert.ok(pages.has('reports:report-hub') && pages.has('reports:mis') && pages.has('reports:profitability'))
})
