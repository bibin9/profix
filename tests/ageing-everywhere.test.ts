// 26 Dec: the user's own ageing periods on dashboards, customer and supplier pages and statements.
import test from 'node:test'
import assert from 'node:assert/strict'
import { bandName, bandTone, lateBand, overdueLabels, shortBand } from '../src/lib/ageBuckets'
import { ageSplit } from '../src/lib/party360'
import { ageingRows } from '../src/lib/customerPaper'

test('a balance falls in the band its days past due say, on the last day of a band and the day after', () => {
  for (const [late, band] of [[-5, 0], [0, 0], [1, 1], [15, 1], [16, 2], [45, 2], [46, 3], [900, 3]]) assert.equal(lateBand(late, [15, 45]), band, String(late))
  // nothing chosen: 30, 60, 90 as before
  assert.deepEqual([0, 30, 31, 60, 61, 90, 91].map(x => lateBand(x)), [0, 1, 2, 2, 3, 3, 4])
})

test('five bands keep their five colours; more or fewer still run from green to red', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(i => bandTone(i, 5)), [0, 1, 2, 3, 4])
  assert.deepEqual([0, 1, 2].map(i => bandTone(i, 3)), [0, 1, 4])
  for (const n of [2, 3, 4, 6, 7, 8, 11]) {
    const tones = Array.from({ length: n }, (_, i) => bandTone(i, n))
    assert.equal(tones[0], 0); assert.equal(tones[n - 1], 4)
    assert.ok(tones.every((x, i) => x >= 0 && x <= 4 && (!i || x >= tones[i - 1])), String(tones))
  }
})

test('short and full names of a band', () => {
  assert.deepEqual(overdueLabels([15, 45]).map(shortBand), ['1–15', '16–45', '45+'])
  assert.equal(bandName('16–45 days'), '16–45 days'); assert.equal(bandName('Over 45 days'), 'Over 45 days')
})

test('a customer page and a statement split the same balances the same way, to the same total', () => {
  const open = [0, 1, 15, 16, 44, 45, 46, 130].map((days, i) => ({ days, amount: 10 * (i + 1) }))
  const day = (n: number) => new Date(Date.UTC(2026, 11, 26) - n * 86400000).toISOString().slice(0, 10)
  const docs = open.map((o, i) => ({ id: `i${i}`, no: `INV-${i}`, dueDate: day(o.days), balance: o.amount }))
  for (const limits of [[15, 45], [30, 60, 90], [30, 60, 90, 120, 180, 365]]) {
    const page = ageSplit(docs, '2026-12-26', limits).slices.map(s => s.amount), paper = ageingRows(open, limits).map(r => r.amount)
    assert.deepEqual(page, paper); assert.equal(page.reduce((a, b) => a + b, 0), 360)
  }
})
