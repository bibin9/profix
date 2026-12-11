import { test } from 'node:test'
import assert from 'node:assert/strict'
import { billLinesNet, overpaid } from '../src/lib/payDue'

// UAT 11 Dec: the bill form's total follows the lines as they are changed
test('a bill total follows a changed price, a part quantity and an extra line', () => {
  assert.equal(billLinesNet([{ qty: 10, price: 12.5 }]), 125)
  assert.equal(billLinesNet([{ qty: 10, price: 13.1 }]), 131)
  assert.equal(billLinesNet([{ qty: 6, price: 13.1 }, { qty: 0, price: 40 }]), 78.6)
  assert.equal(billLinesNet([{ qty: 6, price: 13.1 }], [{ qty: 2, amount: 4.255 }]), 87.11)
  assert.equal(billLinesNet([], [{ qty: 1 }]), 0)
})

// UAT 11 Dec: the bill panel lists the bill's lines (the demo works them out as the bill was made)
test('demo bill lines: the goods receipts it covers at the order price, or the one expense line', async () => {
  const { demoBillLines } = await import('../src/lib/payDue')
  const po = { lines: [{ sku: 'LED-12', cost: 10 }, { sku: 'MCB-32', cost: 17.5 }], receipts: [{ id: 'r1', lines: [{ sku: 'LED-12', qty: 4 }] }, { id: 'r2', lines: [{ sku: 'LED-12', qty: 2 }, { sku: 'MCB-32', qty: 3 }] }, { id: 'r3', lines: [{ sku: 'MCB-32', qty: 9 }] }] }
  const rows = demoBillLines({ receiptIds: ['r1', 'r2'], memo: 'PO-1', net: 112.5, vat: 5.63 }, po)
  assert.deepEqual(rows.map(r => [r.sku, r.qty, r.price, r.net, r.vat]), [['LED-12', 6, 10, 60, 3], ['MCB-32', 3, 17.5, 52.5, 2.63]])
  // reverse charge (no VAT on the bill): the lines carry none either
  assert.equal(demoBillLines({ receiptIds: ['r3'], memo: '', net: 157.5, vat: 0 }, po)[0]!.vat, 0)
  const exp = demoBillLines({ receiptIds: [], expenseAccount: '6100', memo: 'Rent', net: 1000, vat: 50 })
  assert.deepEqual(exp, [{ key: 'expense', account: '6100', label: '6100', note: 'Rent', qty: 1, price: 1000, net: 1000, vat: 50 }])
})

// UAT 11 Dec: Receive payment on a sales order shows only while one of its invoices has a balance
test('what is due on an order: invoices with a balance after receipts and credit notes, oldest first', async () => {
  const { dueOnInvoices } = await import('../src/lib/payDue')
  const inv = (id: string, date: string, total: number, paid = 0, credits?: number) => ({ id, date, total, paid, credits })
  const r = dueOnInvoices([inv('b', '2026-12-05', 159.6, 19.1), inv('a', '2026-12-01', 480.9, 480.9), inv('c', '2026-12-02', 100, 0, 40)])
  assert.deepEqual(r.due.map(i => i.id), ['c', 'b'])
  assert.equal(r.total, 200.5)
  assert.deepEqual(dueOnInvoices([inv('a', '2026-12-01', 480.9, 480.9)]), { due: [], total: 0 })
  assert.deepEqual(dueOnInvoices([inv('a', '2026-12-01', 100, 100.004)]).due, [])
})

test('overpaid: only the amount above what is due, never for a part payment', () => {
  assert.equal(overpaid(550, 500), 50)
  assert.equal(overpaid(500, 500), 0)
  assert.equal(overpaid(200, 500), 0)
  assert.equal(overpaid(500.004, 500), 0)
  assert.equal(overpaid(100, 0), 100)
  assert.equal(overpaid(100, -20), 100)
  assert.equal(overpaid(0.1 + 0.2 + 100, 100), 0.3)
})
