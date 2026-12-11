import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { receivables, inventory } from '../src/lib/metrics'
import { round2, today } from '../src/lib/util'
import { marginOf, profitLines, total } from '../src/reports/mis/profit'
import { periodRange, previousRange, receivablesAgeing, salesBy, salesIn, salesTrend, inventoryBy, totals, type Scope } from '../src/reports/home/data'
import { KINDS, KPI_ORDER, STARTER_WIDGETS, moveBy, normaliseLayout, starterLayout } from '../src/reports/home/layout'

/* Home dashboard (home redesign 10 Dec): every figure on Home is the same figure the report it opens shows. */
const T = today()
const idx = buildIndex(seedData())
const all: Scope = { idx, today: T, branch: 'all', warehouse: 'all', branches: 'all' }
const r30 = periodRange('30d', T)
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))

test('periods: last 30 days ends today and includes it; the comparison is the 30 days before', () => {
  assert.equal(r30.to, T)
  const p = previousRange(r30)
  assert.ok(p.to < r30.from)
  const ytd = periodRange('ytd', T)
  assert.equal(ytd.from, `${T.slice(0, 4)}-01-01`)
})

test('net sales, cost and gross profit equal the profit facts for the period; uncosted lines are kept out of margin, not counted as zero cost', () => {
  const lines = profitLines(idx).filter(l => l.date >= r30.from && l.date <= r30.to)
  const t = totals(salesIn(all, r30.from, r30.to))
  assert.equal(t.net, sum(lines.map(l => l.net)))
  const costed = lines.filter(l => l.cost != null)
  assert.equal(t.costedNet, sum(costed.map(l => l.net)))
  assert.equal(t.gp, sum(costed.map(l => l.gp ?? 0)))
  assert.equal(t.uncostedNet, round2(t.net - t.costedNet))
  if (t.costedNet) assert.equal(round2(t.margin!), round2(t.gp / t.costedNet)) // margin from totals, not an average of rows
  else assert.equal(t.margin, null)
})

test('the sales breakdowns add up to the period total; shares add to 100%; a branch scope keeps other branches out', () => {
  const total = totals(salesIn(all, r30.from, r30.to)).net
  for (const dim of ['branch', 'category', 'customer', 'item', 'channel'] as const) {
    const r = salesBy(all, r30, dim, 'net', null, { top: 99 })
    assert.equal(round2(r.total), total, dim)
    assert.equal(sum(r.rows.map(x => x.value)), total, dim)
    if (total) assert.ok(Math.abs(r.rows.reduce((s, x) => s + (x.share ?? 0), 0) - 1) < 1e-6, dim)
  }
  const b = idx.data.branches[0].id
  const own: Scope = { ...all, branches: [b] }
  const rows = salesBy(own, r30, 'branch', 'net', null, { top: 99 }).rows
  assert.ok(rows.every(x => x.key === b))
})

test('the trend: the months in the period add up to the period total and a month with no posted cost shows no gross profit, not zero', () => {
  const ytd = periodRange('ytd', T)
  const { data } = salesTrend(all, ytd, null)
  const inP = data.filter(m => m.inPeriod)
  assert.equal(sum(inP.map(m => m.net)), totals(salesIn(all, ytd.from, ytd.to)).net)
  for (const m of data) if (m.net && m.gp === null) assert.ok(totals(salesIn(all, `${m.month}-01`, `${m.month}-31`)).costedNet === 0)
})

test('a selection filters only what carries that field, and says so where it cannot', () => {
  const cat = salesBy(all, r30, 'category', 'net', null).rows[0]
  if (!cat) return
  const sel = { dim: 'category' as const, value: cat.key, label: cat.name, from: 'category' }
  const br = salesBy(all, r30, 'branch', 'net', sel, { top: 99 })
  assert.equal(br.applied.applied, true)
  assert.equal(round2(br.total), round2(cat.value))
  const ar = receivablesAgeing(all, sel)
  assert.equal(ar.applied.applied, false)
  assert.match(ar.applied.reason!, /not split by category/)
})

test('receivables ageing equals the receivables figure on the dashboard and the ageing report: total and overdue', () => {
  const ar = receivablesAgeing(all, null), m = receivables(idx, T)
  assert.equal(ar.total, m.total)
  assert.equal(ar.overdue, m.overdue)
  const b = idx.data.branches[0].id
  assert.equal(receivablesAgeing({ ...all, branch: b }, null).total, receivables(idx, T, b).total)
})

test('stock value by warehouse and by category both equal the inventory value at average cost', () => {
  const v = inventory(idx, T).value
  assert.ok(Math.abs(inventoryBy(all, 'warehouse', null, 99).total - v) < 0.02)
  assert.ok(Math.abs(inventoryBy(all, 'category', null, 99).total - v) < 0.02)
})

test('layouts: every starter is valid, ends with the role board, and a damaged saved layout falls back safely', () => {
  for (const st of Object.keys(STARTER_WIDGETS) as (keyof typeof STARTER_WIDGETS)[]) {
    const l = starterLayout(st)
    assert.equal(l.widgets.at(-1)?.kind, 'classic', st)
    assert.ok(l.widgets.every(w => KINDS.some(k => k.kind === w.kind)), st)
    assert.deepEqual(l.kpis.map(k => k.id), KPI_ORDER[st].slice(0, l.kpis.length), st)
  }
  const norm = (st: 'owner' | 'sales') => normaliseLayout(starterLayout(st), st)
  assert.deepEqual(normaliseLayout(null, 'owner'), norm('owner'))
  assert.deepEqual(normaliseLayout({ v: 9, junk: true }, 'sales'), norm('sales'))
  assert.deepEqual(normaliseLayout(norm('owner'), 'owner'), norm('owner')) // stable
  const n = normaliseLayout({ ...starterLayout('finance'), widgets: [{ id: 'x', kind: 'nope', size: 's' }, ...starterLayout('finance').widgets] }, 'finance')
  assert.ok(!n.widgets.some(w => w.kind === ('nope' as never)))
  assert.deepEqual(moveBy([1, 2, 3], 0, 1), [2, 1, 3])
  assert.deepEqual(moveBy([1, 2, 3], 0, -1), [1, 2, 3])
})

test('an invoice whose goods left on a separate delivery note (server books) carries the cost that delivery note posted', () => {
  const d = seedData()
  const base = buildIndex(d)
  const before = profitLines(base)
  // a costed invoice from the sample books, and the stock issues that carry its cost
  const inv = d.invoices.find(i => !i.opening && before.some(l => l.invoiceId === i.id && l.status === 'posted'))!
  const keys = new Set([inv.id, inv.no, inv.deliveryNo].filter(Boolean) as string[])
  const moves = d.movements.filter(m => m.kind === 'ISSUE' && m.qty < 0 && [m.docId, m.docNo, m.refNo].some(k => k && keys.has(k)))
  assert.ok(moves.length, 'sample invoice has stock issues')
  // as the server keeps it: the issue belongs to the delivery note, and the invoice does not name it
  for (const m of moves) { m.docId = 'dn-x'; m.docNo = 'DN-X'; m.refNo = 'DN-X' }
  delete inv.deliveryNo
  const cost = (ls: ReturnType<typeof profitLines>) => ls.filter(l => l.invoiceId === inv.id).map(l => l.cost)
  assert.ok(cost(profitLines(buildIndex(d))).some(c => c === null), 'without the link the lines are not costed (the gap)')
  inv.issueDocs = ['dn-x', 'DN-X']
  assert.deepEqual(cost(profitLines(buildIndex(d))), cost(before), 'with the link: the same cost as the delivery note posted')
})

test('gross profit and margin are one calculation: Home equals Executive MIS and Profitability (shared total and marginOf) for every period', () => {
  for (const p of ['30d', 'ytd'] as const) {
    const r = periodRange(p, T)
    const lines = salesIn(all, r.from, r.to)
    const home = totals(lines), shared = total(lines)
    assert.equal(home.gp, shared.gp)
    assert.equal(home.costedNet, shared.costedNet)
    assert.equal(home.uncostedNet, shared.uncostedNet)
    assert.equal(home.margin, marginOf(shared))
  }
})
