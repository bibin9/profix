import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceStatus } from '../src/lib/selling'
import type { Invoice } from '../src/lib/types'

// UX review 11 Dec, problem 8: an invoice of AED 0.00 is No charge, not Paid
const inv = (x: Partial<Invoice>) => ({ id: 'i1', no: 'INV-1', date: '2026-12-01', dueDate: '2026-12-31', customerId: 'c1', branchId: 'b1', net: 0, vat: 0, total: 0, paid: 0, ...x }) as Invoice

test('a zero-value invoice reads No charge; a paid one still reads Paid', () => {
  assert.equal(invoiceStatus(inv({})), 'No charge')
  assert.equal(invoiceStatus(inv({ total: 105, net: 100, vat: 5, paid: 105 })), 'Paid')
  assert.equal(invoiceStatus(inv({ total: 105, net: 100, vat: 5 }), '2026-12-11'), 'Unpaid')
  assert.equal(invoiceStatus(inv({ total: 105, net: 100, vat: 5 }), '2027-01-05'), 'Overdue')
})
