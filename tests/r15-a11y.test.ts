/* Round 15 (15 Dec accessibility brief): the pure parts of the shared dialog and tabs patterns, and the unit-rate format.
   - A unit rate keeps up to 4 decimals (AED 0.024, not 0.02); money stays at 2; exports keep a plain number.
   - Tab inside a dialog wraps both ways; arrows on tabs wrap and skip a disabled tab.
   The keyboard behaviour on real screens is checked in e2e-server/…r15-a11y.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fmtRate, fmtRateNum, rateOut, fmtAED, round2 } from '../src/lib/util'
import { nextStop } from '../src/lib/dialogLayer'
import { stepTo } from '../src/lib/tabsA11y'

test('a unit rate keeps its precision; money stays at 2 decimals', () => {
  assert.equal(fmtRate(0.024), 'AED 0.024')
  assert.equal(fmtRate(3), 'AED 3.00')
  assert.equal(fmtRate(12.5), 'AED 12.50')
  assert.equal(fmtRate(0.12345), 'AED 0.1235')
  assert.equal(fmtRateNum(1234.5678), '1,234.5678')
  assert.equal(fmtRateNum(0.00002), '0.00002')
  assert.equal(fmtRateNum(0), '0.00')
  // the value uses the full rate and is rounded once: 300,000 sheets × 0.024 = 7,200.00
  assert.equal(fmtAED(round2(300000 * 0.024)), fmtAED(7200))
  assert.equal(rateOut(0.024), 0.024)
  assert.equal(typeof rateOut(0.1 + 0.2), 'number')
  assert.equal(rateOut(0.1 + 0.2), 0.3)
})

test('Tab inside a dialog wraps forward and back', () => {
  const s = ['a', 'b', 'c'].map(id => ({ id })) as unknown as HTMLElement[]
  assert.equal(nextStop(s, s[2]!, false), s[0])
  assert.equal(nextStop(s, s[0]!, true), s[2])
  assert.equal(nextStop(s, s[1]!, false), s[2])
  assert.equal(nextStop(s, null, false), s[0])
  assert.equal(nextStop(s, null, true), s[2])
  assert.equal(nextStop([], null, false), null)
})

test('arrow keys on tabs wrap round and skip a disabled tab', () => {
  const none = () => false
  assert.equal(stepTo(4, 3, 1, none), 0)
  assert.equal(stepTo(4, 0, -1, none), 3)
  assert.equal(stepTo(4, 0, 1, k => k === 1), 2)
  assert.equal(stepTo(4, 0, -1, k => k === 3), 2)
  assert.equal(stepTo(3, 1, 1, k => k !== 1), 1)
})
