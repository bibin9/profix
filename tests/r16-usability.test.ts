/* Round 16: the line limits (16 Dec, a purchase bill took a quantity of 232,222,222,222 and a line of AED 868 billion).
   The screen's notes and the server's refusals use the same limits: a quantity at most 9,999,999, a line at most
   99,999,999.99; a line of a million or more is only a note to check it. The behaviour on real screens, in every role,
   is in e2e-server/…r16-usability.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verdict, QTY_MAX, LINE_MAX } from '../src/lib/lineLimits'
import { parseDec, calcDocument, Decimal, QTY_MAX as S_QTY, LINE_MAX as S_LINE } from '../server/src/money'
import { checkQty } from '../server/src/stock'

test('the screen and the server use the same limits', () => {
  assert.equal(S_QTY.toNumber(), QTY_MAX)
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
  // a part above the limit is over it too, as on the screen (the server once took up to 9,999,999.9999)
  for (const over of ['9999999.0001', '9999999.5', '9999999.9999']) {
    assert.equal(verdict('qty', Number(over), null)?.level, 'error', `screen ${over}`)
    assert.throws(() => parseDec(over, 'Quantity', { min: 0, dp: 4 }), /at most 9,999,999$/, `document line ${over}`)
    assert.match(bodyProblem({ lines: [{ qty: '1' }, { qty: over }] })!, /^Line 2: Quantity is too large: one line can hold at most 9,999,999\.$/, `any save ${over}`)
    assert.match(bodyProblem({ qty: `-${over}` })!, /at most 9,999,999\.$/, `a deduction of ${over}`)
    assert.throws(() => checkQty(new Decimal(over), 4, 'KG-1'), /at most 9,999,999\.$/, `stock movement ${over}`)
  }
  assert.equal(bodyProblem({ lines: [{ qty: '9999999' }] }), null)
  assert.doesNotThrow(() => checkQty(new Decimal('9999999'), 0, 'PCS-1'))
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

/* Round 16, every entry screen: the field limits on screen (src/lib/fieldLimits.ts) and the same ceiling in front of every
   save on the server (server/src/bodyLimits.ts). */
import { numberProblem, dateProblem, kindOf, MONEY_MAX as F_MONEY, YEAR_MIN as F_YMIN, YEAR_MAX as F_YMAX } from '../src/lib/fieldLimits'
import { bodyProblem, realDate, MONEY_MAX as B_MONEY, YEAR_MIN as B_YMIN, YEAR_MAX as B_YMAX } from '../server/src/bodyLimits'

test('every screen: the screen and the server use the same money and date limits', () => {
  assert.equal(B_MONEY.toNumber(), F_MONEY)
  assert.equal(B_YMIN, F_YMIN)
  assert.equal(B_YMAX, F_YMAX)
})

test('every screen: a box is read as money, a quantity or neither from its label', () => {
  for (const l of ['Amount', 'Basic salary (AED a month)', 'Bottom price (AED)', 'Housing allowance', 'Opening balance', 'Credit limit', 'Debit', 'Cost', 'Payment amount']) assert.equal(kindOf(l), 'money', l)
  for (const l of ['Quantity', 'Reorder level', 'Opening stock', 'Units']) assert.equal(kindOf(l), 'qty', l)
  for (const l of ['Credit days', 'Exchange rate', 'VAT %', 'Payment terms (days)', 'Labour card number', 'Notice period (months)']) assert.equal(kindOf(l), null, l)
})

test('every screen: absurd, negative, over-precise and unreadable figures get a plain note; ordinary ones none', () => {
  assert.match(numberProblem('2322222222222', { kind: 'money' })!, /at most 999,999,999\.99/)
  assert.equal(numberProblem('999999999.99', { kind: 'money' }), null)
  assert.match(numberProblem('10000000', { kind: 'qty' })!, /at most 9,999,999/)
  assert.equal(numberProblem('2322222222222', { kind: null }), null, 'a box that is neither keeps its own rules')
  assert.match(numberProblem('-50', { kind: 'money', min: 0 })!, /below zero/)
  assert.equal(numberProblem('-50', { kind: 'money', min: null }), null, 'a box that may go below zero (an adjustment) is left alone')
  assert.match(numberProblem('12.345', { kind: 'money', step: '0.01' })!, /at most 2 decimal/)
  assert.equal(numberProblem('3.6725', { kind: null, step: '0.0001' }), null)
  assert.equal(numberProblem('2.5', { kind: null, step: '0.5' }), null)
  assert.match(numberProblem('', { kind: 'money', badInput: true })!, /Enter a number/)
  assert.equal(numberProblem('1500', { kind: 'money', min: 0, step: '0.01' }), null)
  assert.match(numberProblem('-5', { kind: 'money', min: 0 }, true)!, /صفر/)
})

test('every screen: dates must be real days between 1900 and 2100', () => {
  assert.equal(dateProblem('2026-12-16'), null)
  assert.match(dateProblem('0202-12-16')!, /between 1900 and 2100/)
  assert.match(dateProblem('20266-01-01')!, /real date/)
  assert.match(dateProblem('', true)!, /real date/)
  assert.equal(dateProblem(''), null)
  assert.equal(realDate('2026-02-29'), false)
  assert.equal(realDate('2028-02-29'), true)
  assert.equal(realDate('9999-12-31'), false)
})

test('every screen: the server names the field and the line it refuses, and passes ordinary bodies', () => {
  assert.match(bodyProblem({ partyId: 'x', amount: 2322222222222 })!, /^Amount is too large/)
  assert.match(bodyProblem({ lines: [{ qty: 1 }, { qty: '232222222222' }] })!, /^Line 2: Quantity is too large/)
  assert.match(bodyProblem({ basicSalary: '5000000000' })!, /^Basic salary is too large/)
  assert.match(bodyProblem({ lines: [{ debit: 0, credit: -1e12 }] })!, /Credit is too large/)
  assert.match(bodyProblem({ date: '2026-02-31' })!, /Date is not a real date/)
  assert.match(bodyProblem({ dueDate: '0026-01-01' })!, /Due date is not a real date/)
  assert.equal(bodyProblem({ date: '2026-12-16', amount: '1500.00', lines: [{ qty: 6, unitPrice: 7.25 }], trn: '100234567800003', phone: '971500000001', laborCardNo: '10000000000099' }), null)
  assert.equal(bodyProblem({ createdAt: '9999-12-31T00:00:00Z', note: 'amount 99999999999' }), null)
})
