import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expiryProblem, quoteApproval } from '../src/lib/quoteStatus'
import { soProgress } from '../src/lib/soProgress'
import { depositStatus, mapUses } from '../src/lib/deposits'
import { shortForDelivery } from '../src/lib/noStock'
import { itemFactsOf } from '../src/lib/itemFacts'
import { grnBilling } from '../src/lib/grnBilling'
import type { GoodsReceiptDoc, PurchaseOrder } from '../src/lib/types'

// Client list 23 Dec (sales process, 39 points): the rules behind the statuses shown on the lists and the documents
test('a quotation is Pending Approval, Approved, Rejected or Expired', () => {
  const q = (status: string, approval?: string) => ({ status, ...(approval ? { proc: { approval: { status: approval } } } : {}) }) as unknown as Parameters<typeof quoteApproval>[0]
  assert.equal(quoteApproval(q('Awaiting approval', 'pending'), false), 'Pending Approval')
  assert.equal(quoteApproval(q('Ready', 'approved'), false), 'Approved')
  assert.equal(quoteApproval(q('Ready', 'rejected'), false), 'Rejected')
  assert.equal(quoteApproval(q('Declined'), false), 'Rejected')
  assert.equal(quoteApproval(q('Sent'), true), 'Expired')
  assert.equal(quoteApproval(q('Accepted'), true), 'Approved', 'accepted in time stays approved')
})
test('an expiry date is 1 to 365 days after the quotation date', () => {
  assert.equal(expiryProblem('2026-12-23', '2027-01-22'), '')
  assert.match(expiryProblem('2026-12-23', '2026-12-23'), /after the quotation date/)
  assert.match(expiryProblem('2026-12-23', '2028-01-01'), /365/)
  assert.match(expiryProblem('2026-12-23', ''), /Choose/)
})
test('an order\'s status: delivery decides while goods are to go out, then billing; services have no delivery', () => {
  const so = (status = 'Confirmed') => ({ status, lines: [{ lineNo: 1, sku: 'A', qty: 10, price: 5 }] })
  const f = (delivered: number, invoiced: number, kind = 'stock') => ({ lines: [{ lineNo: 1, kind, delivered, invoiced }] })
  assert.equal(soProgress(so(), f(0, 0))?.status, 'Pending Delivery')
  assert.equal(soProgress(so(), f(4, 4))?.status, 'Partially Delivered')
  assert.equal(soProgress(so(), f(10, 0))?.status, 'Pending Billing')
  assert.equal(soProgress(so(), f(10, 4))?.status, 'Partially Billed')
  assert.equal(soProgress(so(), f(10, 10))?.status, 'Closed')
  assert.equal(soProgress(so(), f(0, 0, 'service'))?.status, 'Pending Billing')
  assert.equal(soProgress(so('Cancelled'), f(0, 0)), null)
})
test('a deposit\'s status and its lines, one of them taken back', () => {
  assert.equal(depositStatus(100, 0), 'Unallocated'); assert.equal(depositStatus(100, 40), 'Partly allocated'); assert.equal(depositStatus(100, 100), 'Allocated')
  assert.equal(depositStatus(100, 0, 100), 'Refunded'); assert.equal(depositStatus(100, 60, 40), 'Allocated')
  const uses = mapUses([{ id: 'u1', kind: 'apply', docId: 'i1', date: '2026-12-23', amount: '40.00', reason: '' }, { id: 'u2', kind: 'release', docId: 'i1', date: '2026-12-23', amount: '-40.00', reason: 'Wrong', reverses: 'u1' }])
  assert.equal(uses[0]!.releasedBy, 'u2'); assert.equal(uses.reduce((s, u) => s + u.amount, 0), 0)
})
test('goods asked for beyond the store: once per item, and items with batch or serial numbers always stop', () => {
  const lines = [{ sku: 'A', qty: 3, avail: 4 }, { sku: 'A', qty: 3, avail: 4 }, { sku: 'B', qty: 1, avail: -2 }, { sku: 'C', qty: 1, avail: 9 }]
  assert.deepEqual(shortForDelivery(lines, true, s => s === 'B'), [{ sku: 'A', need: 6, avail: 4, stops: false }, { sku: 'B', need: 1, avail: 0, stops: true }])
  assert.ok(shortForDelivery(lines, false, () => false).every(x => x.stops))
})
test('item details leave out what the line already says', () => {
  assert.deepEqual(itemFactsOf({ sku: 'LED-12', name: 'LED lamp', brand: 'Philips', partNumber: 'led-12', description: 'LED Lamp' }), { brand: 'Philips', part: '', description: '', rich: '' })
  assert.deepEqual(itemFactsOf({ sku: 'LED-12', name: 'LED lamp', brand: ' Philips ', partNumber: 'P-9', description: '12W warm' }), { brand: 'Philips', part: 'P-9', description: '12W warm', rich: '12W warm' })
  // the grids show the words; only the paper draws the formatting
  assert.deepEqual(itemFactsOf({ sku: 'LED-12', name: 'LED lamp', description: '**12W** warm' }), { brand: '', part: '', description: '12W warm', rich: '**12W** warm' })
})
test('a receipt\'s billing: the order\'s bills go to its oldest receipts first; its own lines are billed from it', () => {
  const g = (no: string, date: string, qty: number, poId?: string, billed = 0) => ({ id: no, no, date, poId, lines: [{ lineNo: poId ? null : 1, poLineNo: poId ? 1 : null, sku: 'A', qty, billed, toBill: qty - billed }] }) as unknown as GoodsReceiptDoc
  const po = (received: number, billed: number, toBill = received - billed) => [{ id: 'p', lines: [{ sku: 'A', qty: 10, cost: 1, received, billed, toBill }] }] as unknown as PurchaseOrder[]
  const two = [g('G2', '2026-12-02', 5, 'p'), g('G1', '2026-12-01', 5, 'p')]
  assert.deepEqual(Object.fromEntries(grnBilling(two, po(10, 7))), { G1: 'Billed', G2: 'Partly billed' })
  assert.deepEqual(Object.fromEntries(grnBilling(two, po(10, 5))), { G1: 'Billed', G2: 'Not billed' })
  assert.equal(grnBilling([g('G2', '2026-12-02', 5, 'p')], po(10, 5)).get('G2'), 'Not billed', 'an older receipt that is not loaded took the bill')
  assert.equal(grnBilling(two, po(10, 7, 0)).get('G2'), 'Billed', 'the rest was returned before the bill')
  assert.equal(grnBilling([g('G3', '2026-12-02', 4, undefined, 4)], []).get('G3'), 'Billed')
})
