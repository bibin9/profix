/* Round 16: the line limits (16 Dec, a purchase bill took a quantity of 232,222,222,222 and a line of AED 868 billion).
   The screen's notes and the server's refusals use the same limits: a quantity at most 9,999,999, a line at most
   99,999,999.99; a line of a million or more is only a note to check it. The behaviour on real screens, in every role,
   is in e2e-server/…r16-usability.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verdict, QTY_MAX, LINE_MAX } from '../src/lib/lineLimits'
import { parseDec, calcDocument, QTY_MAX as S_QTY, LINE_MAX as S_LINE } from '../server/src/money'

test('the screen and the server use the same limits', () => {
  assert.equal(Math.floor(S_QTY.toNumber()), QTY_MAX)
  assert.equal(S_LINE.toNumber(), LINE_MAX)
})

test('the screen: the quantity in the user\'s bill is refused, ordinary lines pass, a large line is a note', () => {
  assert.equal(verdict('qty', 232222222222, null)?.level, 'error')
  assert.equal(verdict('qty', 9_999_999, null), null)
  assert.equal(verdict('qty', 10_000_000, null)?.level, 'error')
  assert.equal(verdict('price', 100_000_000, null)?.level, 'error')
  assert.equal(verdict('qty', 0, 868_511_106_540)?.level, 'error')
  assert.match(verdict('qty', 0, 868_511_106_540)!.text, /868,511,106,540\.00/)
  assert.equal(verdict('qty', 0, 1_200)?.level ?? null, null)
  assert.equal(verdict('qty', 0, 1_500_000)?.level, 'check')
  assert.equal(verdict('qty', 0, LINE_MAX)?.level, 'check', 'exactly the limit is allowed')
})

test('the server: a quantity over the limit is refused in plain words; one at the limit is kept', () => {
  assert.throws(() => parseDec('232222222222', 'Quantity', { min: 0, dp: 4, max: '999999999999' }), /Quantity is too large: one line can hold at most 9,999,999/)
  assert.equal(parseDec('9999999', 'Quantity', { min: 0, dp: 4, max: '999999999999' }).toString(), '9999999')
  // other fields keep their own limits
  assert.equal(parseDec('232222222222', 'Unit price', { min: 0, dp: 4, max: '999999999999' }).toString(), '232222222222')
})

test('the server: a line that comes to more than the limit is refused with a 400, not saved', () => {
  let err: (Error & { statusCode?: number }) | undefined
  try { calcDocument([{ key: '0', qty: '9999999', unitPrice: '3.74', vatRate: '0.05' }, { key: '1', qty: '30000000', unitPrice: '3.74', vatRate: '0.05' }]) } catch (e) { err = e as Error & { statusCode?: number } }
  assert.ok(err, 'refused')
  assert.equal(err!.statusCode, 400)
  assert.match(err!.message, /A line comes to 112,200,000/)
  const ok = calcDocument([{ key: '0', qty: '2', unitPrice: '3.74', vatRate: '0.05' }, { key: '1', qty: '1', unitPrice: '1200', vatRate: '0.05' }])
  assert.equal(ok.taxable.toFixed(2), '1207.48')
})

test('the notes read in Arabic too, with the same figures', () => {
  assert.match(verdict('qty', 232222222222, null, true)!.text, /9,999,999/)
  assert.match(verdict('qty', 0, 1_500_000, true)!.text, /راجع الكمية والسعر/)
})
