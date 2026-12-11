/* UAT review (11 Dec), money figures: one rule for each figure that showed differently on different screens. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { transferValue, grossProfitBridge, GP_LABEL, overdrawnAccounts, receiptAdvance } from '../src/lib/moneyfigures'
import { round2 } from '../src/lib/util'

test('1: a transfer shows what its journals posted, not today\'s average cost', () => {
  // server mode: the posted values come with the transfer
  assert.deepEqual(transferValue({ id: 't1', dispatch: { id: 'd', no: 'TRF-1', date: '2026-12-01', lines: [] }, value: { sent: 10, received: 3.33 } }, []), { sent: 10, received: 3.33 })
  // a draft has posted nothing
  assert.equal(transferValue({ id: 't2' }, []), null)
  // demo: from its own movements, each move rounded to the fils as it was posted
  const mv = [
    { docId: 't3', kind: 'TRANSFER_OUT' as const, qty: -3, unitCost: 3.3333 },
    { docId: 't3', kind: 'TRANSFER_IN' as const, qty: 1, unitCost: 3.3333 },
    { docId: 'other', kind: 'TRANSFER_OUT' as const, qty: -5, unitCost: 2 },
  ]
  assert.deepEqual(transferValue({ id: 't3', dispatch: { id: 'd', no: 'TRF-3', date: '2026-12-01', lines: [] } }, mv), { sent: 10, received: 3.33 })
})

test('2: the gross profit bridge reconciles the ledger to gross profit on costed sales, to the fils', () => {
  // the UAT figures: ledger sales 313.40, cost 130.00 -> ledger gross profit 183.40; 43.40 of sales not costed yet
  const b = grossProfitBridge({ revenue: 313.4, cost: 130 }, { gp: 140, uncostedNet: 43.4 })
  assert.equal(b.ledgerGp, 183.4)
  assert.equal(b.notCosted, 43.4)
  assert.equal(b.other, 0)
  assert.equal(b.costedGp, 140)
  assert.equal(round2(b.ledgerGp - b.notCosted - b.other), b.costedGp)
  // a stock write-down posted to cost of sales is in the ledger but on no invoice line: it shows as "other"
  const w = grossProfitBridge({ revenue: 313.4, cost: 135.25 }, { gp: 140, uncostedNet: 43.4 })
  assert.equal(w.other, -5.25)
  assert.equal(round2(w.ledgerGp - w.notCosted - w.other), w.costedGp)
  // binary fractions do not leak: 0.1 + 0.2 style sums still land on the fils
  const f = grossProfitBridge({ revenue: 0.1 + 0.2, cost: 0.1 }, { gp: 0.2, uncostedNet: 0 })
  assert.equal(f.other, 0)
  assert.equal(GP_LABEL, 'Gross profit on costed sales')
})

test('5: a bank or cash account below zero is named with its balance; others are not', () => {
  const accounts = [{ code: '1110', name: 'Current account', bank: true }, { code: '1120', name: 'Petty cash', bank: true }, { code: '1130', name: 'Savings', bank: true }, { code: '1200', name: 'Receivables' }]
  const bal: Record<string, number> = { '1110': -336.03, '1120': -0.004, '1130': 500, '1200': -50 }
  assert.deepEqual(overdrawnAccounts(accounts, c => bal[c] ?? 0), [{ code: '1110', name: 'Current account', balance: -336.03 }])
  // most overdrawn first
  bal['1130'] = -400
  assert.deepEqual(overdrawnAccounts(accounts, c => bal[c] ?? 0).map(a => a.code), ['1130', '1110'])
  assert.deepEqual(overdrawnAccounts([], () => -1), [])
})

test('6: the receipts list shows what part of a receipt went to the customer advance, blank when none', () => {
  // server: the advance stored when the receipt was posted (1,000 received, 600 matched to invoices)
  assert.equal(receiptAdvance({ amount: 1000, advance: 400, allocations: [{ docId: 'i1', amount: 600 }] }), 400)
  assert.equal(receiptAdvance({ amount: 600, advance: 0, allocations: [{ docId: 'i1', amount: 600 }] }), 0)
  // demo: the money not matched to an invoice, to the fils
  assert.equal(receiptAdvance({ amount: 100.1, allocations: [{ docId: 'i1', amount: 33.37 }, { docId: 'i2', amount: 33.37 }] }), 33.36)
  assert.equal(receiptAdvance({ amount: 66.74, allocations: [{ docId: 'i1', amount: 33.37 }, { docId: 'i2', amount: 33.37 }] }), 0)
  // a foreign-currency receipt: the AED cash and the AED settled differ by the exchange difference, which is not an advance
  assert.equal(receiptAdvance({ amount: 370, allocations: [{ docId: 'i1', amount: 367.25 }], fx: { currency: 'USD', rate: 3.7, amount: 100, diff: 2.75 } }), 0)
})
