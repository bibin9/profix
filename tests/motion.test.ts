import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseShown, shownAt } from '../src/lib/motion'

/* KPI count-up (UX review 11 Dec, problem 2): a figure counts from zero or from the figure shown before, keeping its sign,
   so a card never shows a large or negative number it never had. */
test('the typographic minus is part of the number, not the prefix, so a count starts at 0 and not at "−0"', () => {
  const p = parseShown('AED −139,025')!
  assert.equal(p.n, -139025)
  assert.equal(p.pre, 'AED ')
  assert.equal(shownAt(p, 0), 'AED 0')
  assert.equal(shownAt(p, p.n), 'AED −139,025')
  assert.equal(shownAt(p, -69512.5), 'AED −69,513')
})
test('a money figure with a leading minus, decimals, units and percentages keep their form at every step', () => {
  const l = parseShown('−AED 1,200.00')!
  assert.equal(l.n, -1200)
  assert.equal(shownAt(l, 0), 'AED 0.00')
  assert.equal(shownAt(l, -600), '−AED 600.00')
  const k = parseShown('AED −6,185.3K')!
  assert.equal(shownAt(k, 0), 'AED 0.0K')
  assert.equal(shownAt(k, k.n), 'AED −6,185.3K')
  const m = parseShown('58.5%')!
  assert.equal(shownAt(m, 29.25), '29.3%')
  assert.equal(shownAt(parseShown('-2,426')!, -1213), '-1,213')
})
test('a value with no number is shown as it is', () => {
  assert.equal(parseShown('n/a'), null)
  assert.equal(parseShown('Not available'), null)
})
test('a frame stamped before the count started does not push the figure below zero (the cause of "AED −139,025")', async () => {
  const { easeAt } = await import('../src/lib/motion')
  assert.equal(easeAt(1000 - 4600, 1000, 700), 0) // the old formula gave −606 here: 313 × −606 ≈ −189,000
  assert.equal(easeAt(1000, 1000, 700), 0)
  assert.equal(easeAt(1700, 1000, 700), 1)
  assert.equal(easeAt(9999, 1000, 700), 1)
  const mid = easeAt(1350, 1000, 700)
  assert.ok(mid > 0 && mid < 1)
})

// second review, problem 24: Home cards still showed a minus sign while counting
test('a count never passes through zero or a negative number: first figures and negatives show at once, changes count from the figure before', async () => {
  const { countFrom, easeAt } = await import('../src/lib/motion')
  const t = (n: number) => ({ pre: 'AED ', post: '', n })
  assert.equal(countFrom(null, t(-500)), null)
  assert.equal(countFrom(t(200), t(-500)), null)
  assert.equal(countFrom(null, t(313)), null) // UAT check 11 Dec: the first figure shows at once, never AED 0 first
  assert.equal(countFrom(t(0), t(313)), null) // from a zero (data still loading): show the figure at once
  assert.equal(countFrom(t(-139025), t(313)), null) // the figure before was negative: show at once, not from it
  assert.equal(countFrom(t(100), t(313)), 100)
  assert.equal(countFrom({ pre: 'AED ', post: 'K', n: 5 }, t(313)), null)
  // every frame between a non-negative start and a positive end stays at or above zero
  for (const from of [0, 100]) for (let ms = -5000; ms <= 800; ms += 37) assert.ok(from + (313 - from) * easeAt(1000 + ms, 1000, 700) >= 0)
})
