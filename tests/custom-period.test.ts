import { test } from 'node:test'
import assert from 'node:assert/strict'
import { customDates, customPeriod, inSpan, isCustomPeriod } from '../src/lib/customPeriod'
import { SOURCES, runSpec, sourceById, type BuilderSpec } from '../src/reports/reportBuilder'
import { lastRateTable } from '../src/lib/trade'
import { buildIndex } from '../src/lib/engine'
import { seedData } from '../src/lib/seed'
import { addDays, today } from '../src/lib/util'

/* 31 Dec (client: "Custom field for report date range", "Date range in all report") */
const idx = buildIndex(seedData())
const spec = (source: string, p: Partial<BuilderSpec> = {}): BuilderSpec => ({ id: '', name: '', source, columns: sourceById(source)!.defaults, conds: [], groupBy: '', chart: 'none', sort: null, ...p })

test('a custom period keeps its two dates in its name, in order, and refuses dates that do not exist', () => {
  assert.equal(customPeriod('2026-03-31', '2026-01-01'), 'custom:2026-01-01:2026-03-31')
  assert.deepEqual(customDates('custom:2026-01-01:2026-03-31'), { from: '2026-01-01', to: '2026-03-31' })
  for (const p of ['ytd', undefined, 'custom:2026-02-30:2026-03-31', 'custom:2026-04-01:2026-03-31', 'custom:x:y']) assert.equal(isCustomPeriod(p), false)
  assert.ok(inSpan('2026-01-01', '', '')); assert.ok(inSpan('2026-01-05', '2026-01-05', '2026-01-05')); assert.ok(!inSpan('2026-01-06', '', '2026-01-05'))
})
test('every report source answers to dates', () => {
  assert.deepEqual(SOURCES.filter(s => !s.dateField && !s.period).map(s => s.id), [])
})
test('customers of a period: two halves add up to the whole, and no dates is as before', () => {
  const sum = (p: Partial<BuilderSpec>) => runSpec(idx, spec('customers', p)).rows.reduce((t, r) => t + r.invoiced, 0)
  const mid = addDays(today(), -30), all = sum({})
  assert.ok(all > 0); assert.ok(Math.abs(sum({ to: mid }) + sum({ from: addDays(mid, 1) }) - all) < 0.05)
})
test('stock as of today is the stock now; as of an earlier day it leaves out what is only known today', () => {
  const now = runSpec(idx, spec('stock-balance')).rows
  assert.deepEqual(runSpec(idx, spec('stock-balance', { to: today() })).rows, now)
  const past = runSpec(idx, spec('stock-balance', { to: addDays(today(), -30) })).rows
  assert.ok(past.length); assert.ok(past.every(r => r.reserved === null && r.available === null))
})
test('last rates of a period come from that period only', () => {
  const to = addDays(today(), -20), rows = lastRateTable(idx.data, 'customer', '', to)
  assert.ok(rows.every(r => r.last.date <= to)); assert.ok(rows.length <= lastRateTable(idx.data, 'customer').length)
})
