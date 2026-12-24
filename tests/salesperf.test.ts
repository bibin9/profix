import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { addDays, round2, today } from '../src/lib/util'
import { runSpec, sourceById } from '../src/reports/reportBuilder'
import { SALES_REPORTS, salesSpec } from '../src/reports/salesReportRows'
import { outTable } from '../src/reports/outTable'
import {
  addMonths, byArea, bySegment, baseSummary, copyTargets, customerBase, daysInMonth, leaderboard, monthTargets, regionOf, salesFacts, segmentMatrix, setSalesmanTarget, stars, targetForPeriod, targetOf,
} from '../src/lib/salesperf'

const T = today(), from = addDays(T, -89)
const sum = (xs: { net: number }[]) => round2(xs.reduce((s, x) => s + x.net, 0))

test('every customer has a region, an area, a type, a segment and an ABC slab; the demo spreads across the emirates', () => {
  const d = seedData()
  const buyers = d.customers.filter(c => !c.internal && d.invoices.some(i => i.customerId === c.id))
  assert.ok(buyers.length >= 20, `${buyers.length} customers who bought`)
  for (const c of buyers) assert.ok(c.customerType && c.category && c.slab, c.name)
  const regions = new Set(buyers.map(c => regionOf(c)))
  for (const r of ['Dubai', 'Abu Dhabi', 'Northern Emirates', 'GCC & export']) assert.ok(regions.has(r), r)
  assert.equal(regionOf({ city: 'Al Ain' }), 'Abu Dhabi'); assert.equal(regionOf({ city: 'Ajman' }), 'Northern Emirates'); assert.equal(regionOf({ city: 'Muscat', country: 'OM' }), 'GCC & export')
})

test('leaderboard, regions, areas and customer types each add up to the same net sales', () => {
  const idx = buildIndex(seedData())
  const total = sum(salesFacts(idx, from, T))
  assert.ok(total > 0)
  const lb = leaderboard(idx, from, T)
  assert.equal(sum(lb), total)
  assert.deepEqual(lb.map(r => r.rank), lb.map((_, i) => i + 1))
  assert.ok(lb.every((r, i) => i === 0 || lb[i - 1].net >= r.net), 'ranked by net sales')
  assert.equal(sum(byArea(idx, from, T, 'region')), total)
  assert.equal(sum(byArea(idx, from, T, 'area')), total)
  for (const dim of ['customerType', 'category', 'slab', 'region'] as const) assert.equal(sum(bySegment(idx, from, T, dim)), total, dim)
  // the top salesman of each region really sold the most there, and someone other than its own salesman sells in at least one region
  const regions = byArea(idx, from, T, 'region')
  for (const a of regions) assert.equal(a.topNet, Math.max(...Object.values(a.salesmen)), a.key)
  assert.ok(regions.some(a => Object.keys(a.salesmen).length > 1), 'a region shared by two salesmen')
  const s = stars(lb)
  assert.equal(s.top?.id, lb[0].id)
})

test('what each customer type buys: matrix rows and columns add up to the invoice lines', () => {
  const idx = buildIndex(seedData())
  const m = segmentMatrix(idx, from, T, 'customerType')
  assert.ok(m.cols.includes('Lighting'))
  for (const r of m.rows) assert.equal(round2(Object.values(r.cells).reduce((a, b) => a + b, 0)), r.total, r.key)
  const lines = sourceById('sales-items')!.rows(idx).filter(r => r.date >= from && r.date <= T && r.customer && !/\(group\)/.test(r.customer))
  assert.equal(round2(m.rows.reduce((s, r) => s + r.total, 0)), round2(lines.reduce((s, r) => s + r.amount, 0)))
})

test('targets: month targets override the standing target, pro rata over a period, forecast at the current pace', () => {
  const d = seedData(), idx = buildIndex(d)
  const sm = d.salesmen![0], m = T.slice(0, 7)
  assert.ok(d.salesmanTargets!.length >= d.salesmen!.length * 6, 'six months of targets seeded')
  setSalesmanTarget(d, sm.id, '2099-01', 123456, 'u1')
  assert.equal(targetOf(d, sm.id, '2099-01'), 123456)
  assert.equal(targetOf(d, sm.id, '2099-02'), sm.target, 'a month with no target uses the standing one')
  assert.equal(targetForPeriod(d, sm.id, '2099-01-01', '2099-01-31'), 123456)
  assert.equal(targetForPeriod(d, sm.id, '2099-01-01', '2099-01-15'), round2(123456 * 15 / 31))
  assert.ok(d.audit.some(a => a.action === 'Sales target set'))
  assert.throws(() => setSalesmanTarget(d, sm.id, '2099-01', -5, 'u1'), /zero or more/)
  assert.throws(() => setSalesmanTarget(d, 'nobody', '2099-01', 5, 'u1'), /salesman/)
  const rows = monthTargets(idx, m, T)
  const r = rows.find(x => x.id === sm.id)!
  const elapsed = Number(T.slice(8, 10))
  assert.equal(r.forecast, round2(r.actual / elapsed * daysInMonth(m)))
  assert.equal(r.gap, round2(Math.max(0, r.target - r.actual)))
  // a closed month: forecast is what was sold, status is Achieved or Closed
  const last = monthTargets(idx, addMonths(m, -1), T)
  for (const x of last) { assert.equal(x.forecast, x.actual); assert.ok(x.pace === 'Achieved' || x.pace === 'Closed') }
  assert.ok(last.some(x => x.pace === 'Achieved') || monthTargets(idx, addMonths(m, -2), T).some(x => x.pace === 'Achieved'), 'someone hit target recently')
  // copy with a raise, rounded to the thousand
  const n = copyTargets(d, '2099-01', ['2099-03'], 10, 'u1')
  assert.ok(n >= 1)
  assert.equal(targetOf(d, sm.id, '2099-03'), Math.round(123456 * 1.1 / 1000) * 1000)
})

test('customer base: new, returning and slipping customers, ABC classes on this period\'s sales', () => {
  const idx = buildIndex(seedData())
  const rows = customerBase(idx, addDays(T, -29), T)
  const s = baseSummary(rows)
  assert.ok(s.fresh > 0, 'new customers this month'); assert.ok(s.slipping > 0, 'customers slipping away')
  for (const r of rows) {
    if (r.status === 'New') assert.ok(r.first >= addDays(T, -29))
    if (r.status === 'Slipping') { assert.equal(r.net, 0); assert.ok(r.prev > 0) }
    if (r.net > 0) assert.ok(['A', 'B', 'C'].includes(r.abc)); else assert.equal(r.abc, '')
  }
  assert.ok(rows.filter(r => r.abc === 'A').length < rows.filter(r => r.net > 0).length, 'A is the top of the list, not everyone')
  assert.ok(s.retention != null && s.retention > 0 && s.retention <= 1)
})

test('builder: region, area and customer type on sales lines, a salesman targets source, and the new Sales Reports run', () => {
  const idx = buildIndex(seedData())
  const keys = sourceById('sales-items')!.fields.map(f => f.key)
  for (const k of ['region', 'customerArea', 'salesmanArea', 'customerType']) assert.ok(keys.includes(k), k)
  const tg = sourceById('salesman-targets')!.rows(idx)
  assert.ok(tg.length > 4 && tg.every(r => r.target >= 0 && r.salesman))
  assert.ok(tg.some(r => r.met === 'Yes') && tg.some(r => r.met === 'No'), 'some months hit, some missed')
  for (const id of ['target', 'region-salesman', 'area', 'customer-type-category', 'segment-salesman', 'slab', 'mw-region', 'mw-customer-type']) {
    const def = SALES_REPORTS.find(r => r.id === id)!
    const spec = salesSpec(def, {}), out = runSpec(idx, spec)
    assert.ok(out.rows.length > 0 && outTable(out, spec).cols.length > 1, id)
  }
  const byRegion = runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === 'region')!, {}))
  assert.ok(byRegion.groups!.some(g => g.name === 'Northern Emirates'))
})
