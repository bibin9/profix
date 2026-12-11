import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ledgerFor, bankLines, postingOrder, type JournalEntry } from '../src/lib/accounting'

/* UAT retest 11 Dec: on Bank & Cash a supplier payment posted after a customer receipt on the same day showed a
   running balance of -40, as if it came first. Entries of one day now keep the order they were posted in. */
const e = (id: string, docNo: string, debit: number, credit: number, date = '2026-12-11'): JournalEntry =>
  ({ id, date, docNo, ref: docNo, memo: '', source: null, lines: [{ account: '1010', debit, credit }, { account: '9999', debit: credit, credit: debit }] })

// ids chosen so that the old id order puts the payment first
const receipt = e('zz-receipt', 'JV-2026-00012', 100.8, 0)
const payment = e('aa-payment', 'JV-2026-00013', 0, 40)

test('same day: the receipt posted first comes first, so the payment never shows a negative balance', () => {
  const l = ledgerFor([payment, receipt], '1010', '2026-01-01', '2026-12-31').lines
  assert.deepEqual(l.map(x => x.docNo), ['JV-2026-00012', 'JV-2026-00013'])
  assert.deepEqual(l.map(x => x.balance), [100.8, 60.8])
})

test('the order does not depend on the order the entries arrive in', () => {
  const a = bankLines([receipt, payment], '1010').map(x => x.balance)
  const b = bankLines([payment, receipt], '1010').map(x => x.balance)
  assert.deepEqual(a, b)
})

test('journal numbers compare as numbers, and the date still comes first', () => {
  assert.ok(postingOrder(e('x', 'JV-2026-00009', 1, 0), e('y', 'JV-2026-00010', 1, 0)) < 0)
  assert.ok(postingOrder(e('a', 'JV-2026-00099', 1, 0, '2026-12-10'), e('b', 'JV-2026-00001', 1, 0)) < 0)
})

test('entries of different series fall back to their id, as before', () => {
  assert.ok(postingOrder(e('a', 'INV-2026-00009', 1, 0), e('b', 'BILL-2026-00001', 1, 0)) < 0)
  assert.ok(postingOrder(e('b', 'INV-2026-00001', 1, 0), e('a', 'BILL-2026-00009', 1, 0)) > 0)
})

test('closing balance is the same whatever the order', () => {
  assert.equal(ledgerFor([payment, receipt], '1010', '2026-01-01', '2026-12-31').closing, 60.8)
})
