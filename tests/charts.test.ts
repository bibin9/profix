import { test } from 'node:test'
import assert from 'node:assert/strict'
import { waterfallBars, wrapLabel } from '../src/reports/mis/charts'
import { periodsWithData, tooThinForTrend } from '../src/reports/rx/ThinTrend'

/* Charts (UX review 11 Dec, problem 3). */
test('waterfall: each step floats from the running total; totals stand on zero; a loss goes below zero', () => {
  const bars = waterfallBars([{ name: 'Net sales', value: 313, total: true }, { name: 'COGS', value: -130 }, { name: 'Gross profit', value: 183, total: true },
    { name: 'Operating expenses', value: -250 }, { name: 'Operating profit', value: -67, total: true }, { name: 'Other income', value: 10 }, { name: 'Net profit', value: -57, total: true }])
  assert.deepEqual(bars.map(b => b.range), [[0, 313], [183, 313], [0, 183], [-67, 183], [-67, 0], [-67, -57], [-57, 0]])
  assert.deepEqual(bars.map(b => b.kind), ['total', 'down', 'total', 'down', 'total', 'up', 'total'])
})
test('axis labels wrap onto two lines instead of running together', () => {
  assert.deepEqual(wrapLabel('31–60 days', 9), ['31–60', 'days'])
  assert.deepEqual(wrapLabel('Not due', 9), ['Not due'])
  assert.deepEqual(wrapLabel('Operating expenses', 12), ['Operating', 'expenses'])
  assert.ok(wrapLabel('Cost of goods sold', 12).length <= 2)
})
test('a trend needs three periods with figures; nulls and zeros are not figures', () => {
  const months = Array.from({ length: 12 }, (_, i) => ({ name: `M${i}`, net: i === 11 ? 270 : 0, gp: i === 11 ? 140 : null }))
  assert.equal(periodsWithData(months, ['net', 'gp']).length, 1)
  assert.equal(tooThinForTrend(months, ['net', 'gp']), true)
  months[9].net = 5; months[10].net = 7
  assert.equal(tooThinForTrend(months, ['net']), false)
  assert.equal(tooThinForTrend(months.map(m => ({ ...m, net: 0, gp: null })), ['net', 'gp']), false) // nothing at all is the empty state, not a thin trend
})
