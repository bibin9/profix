import test from 'node:test'
import assert from 'node:assert/strict'
import { dayAt, ends, firstDay, monthStep, move, share, spanFor } from '../src/lib/dateSlicer'
import type { Data } from '../src/lib/types'

const S = { min: '2026-01-01', max: '2026-12-31' }
const books = (...dates: string[]) => ({ invoices: dates.map(date => ({ date })) }) as unknown as Data

test('it reaches back to the year of the oldest document, at least last year and at most ten years', () => {
  assert.equal(firstDay(books('2023-06-10', '2026-01-02'), '2026-12-26'), '2023-01-01')
  assert.equal(firstDay(books('2026-05-01'), '2026-12-26'), '2025-01-01')
  assert.equal(firstDay({} as Data, '2026-12-26'), '2025-01-01')
  assert.equal(firstDay(books('1990-01-01'), '2026-12-26'), '2016-01-01')
})
test('the span always holds the dates picked, and an open end sits at the end of the slider', () => {
  assert.deepEqual(spanFor('2026-01-01', '2026-12-26', { from: '2020-02-01', to: '2027-03-01' }), { min: '2020-02-01', max: '2027-03-01' })
  assert.deepEqual(ends({ from: '', to: '' }, S), { from: S.min, to: S.max })
  assert.deepEqual(ends({ from: '2026-09-01', to: '2026-02-01' }, S), { from: '2026-02-01', to: '2026-09-01' })
})
test('a place on the slider and a day are the same thing both ways', () => {
  for (const d of ['2026-01-01', '2026-02-28', '2026-07-15', '2026-12-31']) assert.equal(dayAt(share(d, S), S), d)
  assert.equal(dayAt(-1, S), S.min); assert.equal(dayAt(2, S), S.max)
  assert.equal(share('2026-01-01', { min: '2026-01-01', max: '2026-01-01' }), 0)
})
test('an end never passes the other or leaves the slider; the whole period keeps its length', () => {
  const p = { from: '2026-03-01', to: '2026-03-31' }
  assert.deepEqual(move(p, 'from', 90, S), { from: '2026-03-31', to: '2026-03-31' })
  assert.deepEqual(move(p, 'to', -90, S), { from: '2026-03-01', to: '2026-03-01' })
  assert.deepEqual(move(p, 'from', -900, S), { from: S.min, to: p.to })
  assert.deepEqual(move(p, 'both', 10, S), { from: '2026-03-11', to: '2026-04-10' })
  assert.deepEqual(move(p, 'both', 900, S), { from: '2026-12-01', to: '2026-12-31' })
  assert.deepEqual(move(p, 'both', -900, S), { from: '2026-01-01', to: '2026-01-31' })
})
test('a month step keeps the day, or takes the last day of a shorter month', () => {
  assert.equal(monthStep('2026-01-31', 1), 28); assert.equal(monthStep('2026-03-31', -1), -31); assert.equal(monthStep('2026-12-15', 1), 31)
})
