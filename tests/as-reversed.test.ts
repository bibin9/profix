// 22 Dec: an amend form sees the books as if the document being amended were already reversed
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asReversed, billedLines } from '../src/lib/asReversed'
import { emptyData } from '../src/lib/seed'
import { invoiceBalance, buildIndex, key } from '../src/lib/engine'
import { unbilledReceipts } from '../src/lib/accounting'
import type { Bill, Data, Invoice, Movement, PurchaseOrder } from '../src/lib/types'

const inv = (id: string, total: number, paid: number, extra: Partial<Invoice> = {}): Invoice => ({ id, no: id, date: '2026-12-01', dueDate: '2026-12-31', customerId: 'c', branchId: 'b', net: total, vat: 0, total, paid, ...extra })
const books = (over: Partial<Data>): Data => ({ ...emptyData(), ...over })

test('a receipt that settled an invoice in full: the invoice is due again by what it took, others are untouched', () => {
  const d = books({ invoices: [inv('i1', 100, 100), inv('i2', 50, 20)] })
  const r = asReversed(d, { type: 'customer_receipt', id: 'r' }, { allocations: [{ invoiceId: 'i1', amount: '100' }] })
  assert.equal(invoiceBalance(r.invoices[0]!), 100)
  assert.equal(r.invoices[1], d.invoices[1])
  assert.equal(invoiceBalance(d.invoices[0]!), 0, 'the real books are not changed')
})

test('a bill that billed all of an order: its lines can be billed again, a line billed before arrival goes back to that', () => {
  const po = { id: 'p', no: 'PO-1', date: '2026-12-01', expected: '', supplierId: 's', wh: 'w', status: 'Received', note: '', receipts: [{ id: 'p-billed', no: 'x', date: '', lines: [{ sku: 'A', qty: 4 }], billed: true }],
    lines: [{ sku: 'A', qty: 4, cost: 3, received: 4, billed: 4 }, { sku: 'B', qty: 5, cost: 3, received: 0, billed: 5, transitQty: 5 }] } as PurchaseOrder
  const d = books({ pos: [po], bills: [{ id: 'b', receiptIds: ['p-billed'], poId: 'p', paid: 0, total: 27 } as unknown as Bill] })
  assert.equal(unbilledReceipts(d, 'p').length, 0)
  const payload = { poId: 'p', lines: [{ poLineNo: 1, qty: '4' }, { poLineNo: 2, qty: '5' }] }
  const r = asReversed(d, { type: 'purchase_bill', id: 'b' }, payload)
  assert.deepEqual(unbilledReceipts(r, 'p').map(x => x.lines), [[{ sku: 'A', qty: 4 }]])
  assert.equal(r.pos[0]!.lines[1]!.transitQty, 0)
  assert.equal(r.bills.length, 0)
  assert.deepEqual([...billedLines(payload)], [[1, 4], [2, 5]])
})

test('an invoice that delivered the last stock: the goods are free again, by its own delivery note only', () => {
  const mv = (id: string, qty: number, docId: string): Movement => ({ id, seq: Number(id), date: '2026-12-01', sku: 'A', wh: 'w', qty, kind: qty > 0 ? 'OPENING' : 'ISSUE', docType: 'SO', docId, docNo: docId, refNo: docId })
  const d = books({ invoices: [inv('i1', 10, 0, { issueDocs: ['dn1', 'DN-1'] })], movements: [mv('1', 8, 'open'), mv('2', -3, 'dn1'), mv('3', -5, 'dn2')] })
  const free = (x: Data) => buildIndex(x).balance.get(key('A', 'w'))
  assert.equal(free(d), 0)
  assert.equal(free(asReversed(d, { type: 'sales_invoice', id: 'i1' }, { deliver: true })), 3)
  assert.equal(free(asReversed(d, { type: 'sales_invoice', id: 'i1' }, {})), 0, 'one that did not deliver frees nothing')
})
