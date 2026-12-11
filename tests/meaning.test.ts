import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MARGIN_CAP, marginMeaningful, marginText, meaningOf } from '../src/reports/mis/fmt'

/* Colour by meaning and absurd ratios (UX review 11 Dec, problem 4). */
test('a loss is a loss, zero is zero, and for a cost a rise is not a loss', () => {
  assert.equal(meaningOf(-139025), 'loss')
  assert.equal(meaningOf(0), 'zero')
  assert.equal(meaningOf(0.001), 'zero')
  assert.equal(meaningOf(250), null)
  assert.equal(meaningOf(-10, 'down'), null)
  assert.equal(meaningOf(null), null)
})
test('a margin beyond ±500% is not shown as a figure', () => {
  assert.equal(marginText(-74.29), 'Margin not meaningful: sales are very small this period')
  assert.equal(marginText(0.519), '51.9%')
  assert.equal(marginText(-0.2), '-20.0%')
  assert.equal(marginMeaningful(MARGIN_CAP), true)
  assert.equal(marginMeaningful(MARGIN_CAP + 0.01), false)
  assert.equal(marginMeaningful(Infinity), false)
  assert.equal(marginText(null), 'n/a')
})
