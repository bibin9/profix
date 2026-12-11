// Second UAT review (11 Dec), problems 15 to 30: the browser-side logic of each fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { byUnit, fmtByUnit } from '../src/lib/metrics'
import { billSourceLabel } from '../src/lib/accounting'
import type { Index } from '../src/lib/engine'
import type { Bill } from '../src/lib/types'

const idxOf = (items: { sku: string; uom: string }[]) => ({ items: new Map(items.map(i => [i.sku, i])) }) as unknown as Index

test('15: a bill without an order is an expense only when it has no item lines', () => {
  const b = (x: Partial<Bill>) => ({ id: 'b', no: 'BILL-1', supplierRef: '1', date: '2026-12-08', dueDate: '2027-01-07', supplierId: 's', branchId: 'b', receiptIds: [], memo: '', net: 1, vat: 0, total: 1, paid: 0, ...x }) as Bill
  assert.equal(billSourceLabel(b({ source: 'goods' })), 'Goods bought on the bill')
  assert.equal(billSourceLabel(b({ source: 'expense' })), 'Expense')
  assert.equal(billSourceLabel(b({ source: 'mixed' })), 'Goods and expenses')
  assert.equal(billSourceLabel(b({ source: 'receipt', receiptNo: 'GRN-2026-00003' })), 'GRN-2026-00003')
  assert.equal(billSourceLabel(b({ poId: 'po1', source: 'order' }), 'PO-2026-00001'), 'PO-2026-00001')
  assert.equal(billSourceLabel(b({})), 'Expense') // the demo's own expense bills, with no source, read as before
})

test('18: quantities in different units are never added into one number', () => {
  const idx = idxOf([{ sku: 'C1', uom: 'ROLL' }, { sku: 'C2', uom: 'ROLL' }, { sku: 'P1', uom: 'PCS' }, { sku: 'B1', uom: 'BUNDLE' }, { sku: 'L1', uom: 'LEN' }])
  const u = byUnit(idx, [{ sku: 'C1', qty: 4 }, { sku: 'C2', qty: 6 }, { sku: 'P1', qty: 12 }, { sku: 'B1', qty: 2 }, { sku: 'L1', qty: 1 }, { sku: 'P1', qty: 0 }])
  assert.deepEqual(u, [['PCS', 12], ['ROLL', 10], ['BUNDLE', 2], ['LEN', 1]])
  assert.equal(fmtByUnit(u), '12 PCS · 10 ROLL · 2 BUNDLE · +1 more units')
  assert.equal(fmtByUnit(byUnit(idx, [{ sku: 'C1', qty: 3 }])), '3 ROLL')
  assert.equal(fmtByUnit([]), '0')
})
