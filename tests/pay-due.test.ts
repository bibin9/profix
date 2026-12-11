import { test } from 'node:test'
import assert from 'node:assert/strict'
import { billLinesNet } from '../src/lib/payDue'

// UAT 11 Dec: the bill form's total follows the lines as they are changed
test('a bill total follows a changed price, a part quantity and an extra line', () => {
  assert.equal(billLinesNet([{ qty: 10, price: 12.5 }]), 125)
  assert.equal(billLinesNet([{ qty: 10, price: 13.1 }]), 131)
  assert.equal(billLinesNet([{ qty: 6, price: 13.1 }, { qty: 0, price: 40 }]), 78.6)
  assert.equal(billLinesNet([{ qty: 6, price: 13.1 }], [{ qty: 2, amount: 4.255 }]), 87.11)
  assert.equal(billLinesNet([], [{ qty: 1 }]), 0)
})
