import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { round2, today } from '../src/lib/util'
import { filterLines, profitLines } from '../src/reports/mis/profit'
import { receivables } from '../src/lib/metrics'
import { pieSlices } from '../src/reports/rx/pieSlices'
import { PIE_COLORS, PIE_OTHERS } from '../src/reports/rx/palette'
import { MEASURES, TEMPLATES, compute, dimsFor, fromTemplate, move, normalise, parseStore, periodOf, vizFor, type Widget } from '../src/reports/dash/engine'

// the sample sales are of the last weeks: early in a year they stand in the year just ended, so that year is read
const NOW = today(), T = NOW.slice(5) < '03-01' ? `${Number(NOW.slice(0, 4)) - 1}-12-31` : NOW
const idx = buildIndex(seedData())
const ctx = { idx, today: T, branch: 'all', branches: 'all' as const }
const W = (o: Partial<Widget>): Widget => normalise({ id: 'w', viz: 'kpi', measure: 'net', period: 'ytd', size: 's', theme: 'auto', ...o })

test('a net sales figure equals the profit facts for the period, and its breakdown adds up to it', () => {
  const p = periodOf('ytd', T)
  const lines = filterLines(profitLines(idx), { from: p.from, to: p.to, branch: 'all' })
  const want = round2(lines.reduce((s, l) => s + l.net, 0))
  const k = compute(W({}), ctx); assert.equal(k.kind, 'value'); assert.equal(k.kind === 'value' && k.value, want)
  const bar = compute(W({ viz: 'bar', dim: 'branch', top: 20 }), ctx); assert.equal(bar.kind, 'series')
  if (bar.kind === 'series') assert.equal(round2(bar.data.reduce((s, d) => s + d.value, 0)), want)
})

test('receivables today match the receivables report, and a branch narrows them', () => {
  const k = compute(W({ measure: 'ar' }), ctx)
  assert.equal(k.kind === 'value' && k.value, receivables(idx, T, 'all').total)
  const dxb = compute(W({ measure: 'ar' }), { ...ctx, branch: 'BR-DXB' })
  assert.equal(dxb.kind === 'value' && dxb.value, receivables(idx, T, 'BR-DXB').total)
})

test('a user limited to branches never sees another branch, and branch-less figures say so instead of a number', () => {
  const lim = { ...ctx, branches: ['BR-SHJ'] }
  const bar = compute(W({ viz: 'bar', dim: 'branch', top: 20 }), lim)
  if (bar.kind === 'series') for (const d of bar.data) assert.match(d.name, /Sharjah/)
  const ap = compute(W({ measure: 'ap' }), lim); assert.equal(ap.kind === 'value' && ap.value, null)
})

test('balances have no trend; widgets are normalised to a shape and breakdown the measure allows', () => {
  const ar = MEASURES.find(m => m.id === 'ar')!
  assert.ok(!vizFor(ar).includes('trend'))
  assert.deepEqual(dimsFor(MEASURES[0], 'trend'), ['month'])
  const w = normalise({ id: 'x', viz: 'trend', measure: 'ar', period: 'zz' as never, size: 'q' as never, theme: '' })
  assert.equal(w.viz, 'kpi'); assert.equal(w.period, 'ytd'); assert.equal(w.size, 's'); assert.equal(w.theme, 'auto')
})

test('a period with no sales gives zero, not made-up figures, and margin is not available', () => {
  const far = { ...ctx, today: '2001-03-15' }
  const k = compute(W({ measure: 'net', period: 'mtd' }), far); assert.equal(k.kind === 'value' && k.value, 0)
  const m = compute(W({ measure: 'margin', period: 'mtd' }), far); assert.equal(m.kind === 'value' && m.value, null)
  const s = compute(W({ viz: 'bar', dim: 'customer', period: 'mtd' }), far); assert.equal(s.kind === 'series' && s.data.length, 0)
})

test('templates build fresh dashboards; saved dashboards survive bad data; reorder moves one place', () => {
  const d = fromTemplate(TEMPLATES[0]); assert.ok(d.widgets.length > 4); assert.equal(new Set(d.widgets.map(w => w.id)).size, d.widgets.length)
  for (const t of TEMPLATES) for (const w of t.widgets) assert.doesNotThrow(() => compute(w, ctx))
  assert.equal(parseStore('nonsense'), null); assert.equal(parseStore(JSON.stringify({ boards: [] })), null)
  const st = parseStore(JSON.stringify({ boards: [{ id: 'a', name: 'Mine', widgets: [{ id: '1', viz: 'kpi', measure: 'gone' }, { id: '2', viz: 'bar', measure: 'gp', period: 'ytd', size: 'm', theme: 'teal' }] }], active: 'zz' }))
  assert.equal(st?.active, 'a'); assert.equal(st?.boards[0].widgets.length, 1); assert.equal(st?.boards[0].widgets[0].dim, 'customer')
  assert.deepEqual(move([1, 2, 3], 0, 1), [2, 1, 3]); assert.deepEqual(move([1, 2, 3], 0, -1), [1, 2, 3])
})

test('pie slices: largest first, small shares grouped as Others, shares add to 100%, negatives left out', () => {
  const data = [{ name: 'A', value: 500 }, { name: 'B', value: 300 }, { name: 'C', value: 100 }, { name: 'D', value: 50 }, { name: 'E', value: 20 }, { name: 'F', value: 15 }, { name: 'G', value: 10 }, { name: 'H', value: 5 }, { name: 'Ret', value: -40 }, { name: 'Zero', value: 0 }]
  const { slices, total, negatives } = pieSlices(data)
  assert.equal(total, 1000)
  assert.equal(negatives, 1)
  assert.ok(slices.length <= 6)
  assert.deepEqual(slices.slice(0, 4).map(s => s.name), ['A', 'B', 'C', 'D'])
  const others = slices.at(-1)!
  assert.match(others.name, /^Others \(\d+\)$/)
  assert.equal(others.color, PIE_OTHERS)
  assert.ok(others.parts!.includes('H') && !others.parts!.includes('Ret') && !others.parts!.includes('Zero'))
  assert.ok(Math.abs(slices.reduce((s, x) => s + x.share, 0) - 1) < 1e-9)
  assert.ok(Math.abs(slices.reduce((s, x) => s + x.value, 0) - total) < 0.01)
  assert.equal(new Set(slices.map(s => s.color)).size, slices.length, 'every slice has its own colour')
  // the measure's colour leads; a lone small part is shown as itself, not as "Others (1)"
  const two = pieSlices([{ name: 'X', value: 99 }, { name: 'Y', value: 1 }], 6, 0.03, '#3275CC')
  assert.deepEqual(two.slices.map(s => s.name), ['X', 'Y'])
  assert.equal(two.slices[0].color, '#3275CC')
  assert.equal(two.slices[1].color, PIE_COLORS[0])
  // nothing positive: no slices
  assert.equal(pieSlices([{ name: 'a', value: -5 }]).slices.length, 0)
})

test('dashboard pie and donut get every group (the chart groups the small ones); the profit template has a pie', () => {
  for (const viz of ['pie', 'donut'] as const) {
    const w = W({ viz, measure: 'net', dim: 'customer' })
    assert.equal(w.viz, viz)
    const r = compute(w, ctx, {})
    assert.equal(r.kind, 'series')
    if (r.kind !== 'series') continue
    assert.equal(r.more, 0)
    const lines = filterLines(profitLines(idx), { from: periodOf('ytd', T).from, to: T, branch: 'all' })
    const customers = new Set(lines.filter(l => Math.abs(l.net) > 0).map(l => l.customer)).size
    assert.ok(r.data.length >= Math.min(customers, 9), `${viz}: ${r.data.length} groups of ${customers}`)
  }
  assert.ok(vizFor(MEASURES.find(m => m.id === 'gp')!).includes('pie'))
  assert.ok(!vizFor(MEASURES.find(m => m.id === 'margin')!).includes('pie'), 'a margin % is not a part of a whole')
  assert.ok(TEMPLATES.find(t => t.id === 'profit')!.widgets.some(w => w.viz === 'pie' && w.measure === 'gp'))
})

test('cross-filter: a group picked on one widget filters the others where it applies, and says so where it does not', () => {
  const lines = filterLines(profitLines(idx), { from: periodOf('ytd', T).from, to: T, branch: 'all' })
  const branch = lines[0].branch
  const bar = W({ id: 'b1', viz: 'bar', measure: 'net', dim: 'branch' })
  const sel = { dim: 'branch' as const, value: branch, label: branch, from: 'b1' }
  // the figure for net sales follows the picked branch
  const k = compute(W({ id: 'k1', viz: 'kpi', measure: 'net' }), ctx, {}, sel)
  assert.equal(k.kind, 'value')
  if (k.kind === 'value') { assert.equal(k.value, round2(lines.filter(l => l.branch === branch).reduce((s, l) => s + l.net, 0))); assert.deepEqual(k.applied, { applied: true }) }
  // the widget it was picked on keeps every branch and highlights the one picked
  const own = compute(bar, ctx, {}, sel)
  assert.ok(own.kind === 'series' && own.data.length > 1 && own.applied?.reason === 'highlighted')
  // another breakdown is filtered: every customer shown bought in that branch
  const cu = compute(W({ id: 'c1', viz: 'table', measure: 'net', dim: 'customer', top: 20 }), ctx, {}, sel)
  const inBranch = new Set(lines.filter(l => l.branch === branch).map(l => l.customer))
  assert.ok(cu.kind === 'series' && cu.data.every(d => inBranch.has(d.name)))
  // stock can follow a branch, but not a customer; cash and payables say they are not split
  const cust = { dim: 'customer' as const, value: lines[0].customer, label: lines[0].customer, from: 'c1' }
  const st = compute(W({ id: 's1', viz: 'kpi', measure: 'stock' }), ctx, {}, cust)
  assert.ok(st.applied && !st.applied.applied && /not split by customer/.test(st.applied.reason!))
  const ap = compute(W({ id: 'a1', viz: 'kpi', measure: 'ap' }), ctx, {}, sel)
  assert.ok(ap.applied && !ap.applied.applied)
  // a month picked on a trend: the figure is that month's sales
  const tr = compute(W({ id: 't1', viz: 'trend', measure: 'net', period: '12m' }), ctx, {})
  assert.ok(tr.kind === 'series')
  const mo = tr.kind === 'series' ? tr.data.find(d => d.value > 0)!.key! : ''
  const km = compute(W({ id: 'k2', viz: 'kpi', measure: 'net' }), ctx, {}, { dim: 'month', value: mo, label: mo, from: 't1' })
  if (km.kind === 'value' && mo >= periodOf('ytd', T).from.slice(0, 7)) assert.equal(km.value, round2(lines.filter(l => l.month === mo).reduce((s, l) => s + l.net, 0)))
  // no selection: nothing to say
  assert.equal(compute(bar, ctx, {}).applied, undefined)
})
