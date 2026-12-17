import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AGE_PRESETS, boundsOf, isStd, overdueIndex, overdueLabels, parseBounds } from '../src/lib/ageBuckets'
import { AR_BUCKETS, arBucket, arBucketBy, arBucketsFor } from '../src/reports/defs'
import { schedule } from '../src/lib/books'

// Client notes 17 Dec: custom ageing buckets (4.1) and the whole recurring schedule (6.5)
test('4.1 the standard buckets are exactly the old ones, so nothing changes until the user picks another set', () => {
  assert.deepEqual(arBucketsFor([30, 60, 90]), AR_BUCKETS)
  for (const late of [-5, 0, 1, 30, 31, 60, 61, 90, 91, 400]) assert.equal(arBucketBy(late, [30, 60, 90]), arBucket(late))
  assert.ok(isStd(undefined)); assert.ok(isStd('30,60,90')); assert.ok(!isStd('15,30,45,60,90'))
})
test('4.1 custom limits make one band per limit plus "Over"', () => {
  assert.deepEqual(overdueLabels([15, 30, 45, 60, 90]), ['1–15 days', '16–30 days', '31–45 days', '46–60 days', '61–90 days', 'Over 90 days'])
  assert.deepEqual(arBucketsFor([30, 60, 90, 120, 180, 365]).at(-1), 'Over 365 days')
  assert.equal(overdueIndex(15, [15, 30]), 0); assert.equal(overdueIndex(16, [15, 30]), 1); assert.equal(overdueIndex(31, [15, 30]), 2)
  assert.equal(arBucketBy(200, [30, 60, 90, 120, 180, 365]), '181–365 days')
  assert.equal(arBucketBy(0, [15]), 'Current'); assert.equal(arBucketBy(16, [15]), 'Over 15 days')
  for (const p of AGE_PRESETS) assert.deepEqual(boundsOf(p.id), p.bounds)
})
test('4.1 typed limits are checked: whole days, rising, at most ten', () => {
  assert.deepEqual(parseBounds('15, 30 45/60'), { bounds: [15, 30, 45, 60] })
  for (const bad of ['', 'abc', '30, 30', '60, 30', '0, 30', '1.5', '5000', '1,2,3,4,5,6,7,8,9,10,11']) assert.ok('error' in parseBounds(bad), bad)
  assert.deepEqual(boundsOf('rubbish'), [30, 60, 90])
})
test('6.5 a 12-month recurring profile shows all 12 dates, made and to come, not only the next few', () => {
  const p = { start: '2026-01-15', nextRun: '2026-07-15', frequency: 'Monthly' as const, end: '2026-12-31', status: 'Active' as const,
    created: ['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15', '2026-06-15'].map((date, i) => ({ date, docNo: `JV-${i + 1}`, docId: `j${i}` })) }
  const s = schedule(p as never, '2026-08-10')
  assert.equal(s.rows.length, 12)
  assert.equal(s.rows.filter(r => r.state === 'made').length, 6)
  assert.deepEqual(s.rows.filter(r => r.state === 'due').map(r => r.date), ['2026-07-15'])
  assert.equal(s.rows.filter(r => r.state === 'upcoming').length, 5)
  assert.equal(s.endless, false); assert.equal(s.more, 0)
  // no end date: the next 12 open dates, said to go on
  const e = schedule({ ...p, end: undefined } as never, '2026-08-10')
  assert.ok(e.endless); assert.equal(e.rows.filter(r => r.state !== 'made').length, 12)
})
