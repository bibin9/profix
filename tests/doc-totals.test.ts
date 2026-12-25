import test from 'node:test'
import assert from 'node:assert/strict'
import { purchaseOrderTotal, quotationTotal, salesOrderTotal } from '../src/lib/docTotals'

test('an order or quotation counts at its own total on the customer and supplier pages', () => {
  const line = { sku: 'A', qty: 2, price: 100 }
  assert.equal(salesOrderTotal({ lines: [line] }), 210)
  assert.equal(quotationTotal({ lines: [line, { sku: 'B', qty: 1, price: 50, tax: 'ZR' }] }), 260)
  // the server's own net and VAT win over quantity times price
  assert.equal(salesOrderTotal({ lines: [{ ...line, lineNet: 190, lineVat: 9.5 }] }), 199.5)
  const buy = [{ sku: 'A', qty: 4, cost: 40, received: 0 }]
  assert.equal(purchaseOrderTotal({ lines: buy }), 168)
  assert.equal(purchaseOrderTotal({ lines: buy, amounts: { net: 150, vat: 7.5, total: 157.5 } }), 157.5)
})
