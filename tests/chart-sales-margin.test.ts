import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { round2, today } from '../src/lib/util'
import { salesIn, totals, type Scope } from '../src/reports/home/data'
import { KINDS, STARTER_WIDGETS, starterLayout, normaliseLayout } from '../src/reports/home/layout'
import { salesMarginMonths, salesMarginTotal } from '../src/reports/charts/salesMargin'

/* Home chart: net sales and gross margin for the last six months (four charts, 12 Dec). Each month is that month in Profitability. */
const T = today()
const idx = buildIndex(seedData())
const all: Scope = { idx, today: T, branch: 'all', warehouse: 'all', branches: 'all' }
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))
const branches = idx.data.branches.map(b => b.id)

/* ---------- 1. sales and gross margin ---------- */
test('sales and margin: six calendar months ending this month, each equal to the profit facts of that month', () => {
  const rows = salesMarginMonths(all, 6)
  assert.equal(rows.length, 6)
  assert.equal(rows.at(-1)!.month, T.slice(0, 7))
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].month < rows[i].month)
  for (const r of rows) {
    const t = totals(salesIn(all, `${r.month}-01`, `${r.month}-31`))
    assert.equal(r.net, t.net, r.month)
    assert.equal(r.costedNet, t.costedNet, r.month)
    if (r.margin != null) {
      assert.equal(round2(r.margin), round2(t.gp / t.costedNet), r.month) // margin of the month's totals
      assert.equal(r.gp, t.gp)
    }
  }
  assert.ok(rows.some(r => Math.abs(r.net) > 0), 'the sample books have sales in the last six months')
})

test('sales and margin: a month without posted cost has no margin (not zero), and the window margin is of the totals', () => {
  const rows = salesMarginMonths(all, 6)
  for (const r of rows) if (r.costedNet <= 0.005 && r.cost <= 0.005) { assert.equal(r.margin, null); assert.equal(r.gp, null) }
  const tot = salesMarginTotal(rows)
  assert.equal(tot.net, sum(rows.map(r => r.net)))
  if (tot.costedNet > 0) assert.equal(round2(tot.margin!), round2(sum(rows.map(r => r.gp ?? 0)) / tot.costedNet))
  // other window lengths and a branch scope
  assert.equal(salesMarginMonths(all, 3).length, 3)
  assert.equal(salesMarginMonths(all, 12).length, 12)
  const one = salesMarginMonths({ ...all, branch: branches[0] }, 6), other = salesMarginMonths({ ...all, branches: branches.slice(1) }, 6)
  rows.forEach((r, i) => assert.ok(Math.abs(r.net - one[i].net - other[i].net) < 0.02, r.month))
})

test('sales and margin: a branch the user may not see is kept out even when "all branches" is picked', () => {
  const none = salesMarginMonths({ ...all, branches: [] }, 6)
  assert.ok(none.every(r => r.net === 0 && r.margin === null))
})

test('home layout: the six-month sales and margin widget is a known kind for sales roles, before the role board', () => {
  const d = KINDS.find(x => x.kind === 'margin-6m')
  assert.ok(d); assert.equal(d!.need, 'sales')
  for (const st of ['owner', 'finance', 'sales'] as const) {
    const l = starterLayout(st)
    assert.ok(l.widgets.some(w => w.kind === 'margin-6m'), st)
    assert.equal(l.widgets.at(-1)!.kind, 'classic')
    const n = normaliseLayout(l, st)
    assert.deepEqual(n.widgets.find(w => w.kind === 'margin-6m'), l.widgets.find(w => w.kind === 'margin-6m')) // a saved layout keeps it as it was
    assert.deepEqual(normaliseLayout(n, st), n)
  }
  assert.ok(!STARTER_WIDGETS.warehouse.some(w => w.kind === 'margin-6m'))
  assert.ok(!STARTER_WIDGETS.hr.some(w => w.kind === 'margin-6m'))
})
