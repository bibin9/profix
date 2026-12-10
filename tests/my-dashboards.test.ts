import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { round2, today } from '../src/lib/util'
import { filterLines, profitLines } from '../src/reports/mis/profit'
import { receivables } from '../src/lib/metrics'
import { MEASURES, TEMPLATES, compute, dimsFor, fromTemplate, move, normalise, parseStore, periodOf, vizFor, type Widget } from '../src/reports/dash/engine'

const T = today()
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
