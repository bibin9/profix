import { test } from 'node:test'
import assert from 'node:assert/strict'
import { customerBook, supplierBook, isLastSold, lastPriceFor, lastPriceIn } from '../src/lib/lastPrices'
import type { Data, Item } from '../src/lib/types'

/* 27 Dec (client): sales start at the price last sold to that customer, purchases at the price last bought from that supplier. */
const items = [
  { sku: 'A', uom: 'PCS', price: 10, uoms: [{ uom: 'BOX', factor: 10 }] },
  { sku: 'B', uom: 'PCS', price: 10, uoms: [{ uom: 'CTN', factor: 10, price: 80 }] },
] as unknown as Item[]
const A = items[0]!, B = items[1]!
const inv = (no: string, date: string, customerId: string, lines: object[], more: object = {}) => ({ id: no, no, date, customerId, lines, ...more })
const po = (no: string, date: string, supplierId: string, lines: object[], more: object = {}) => ({ id: no, no, date, supplierId, lines, ...more })
const data = (x: Partial<Record<keyof Data, unknown>>) => ({ items, invoices: [], pos: [], sos: [], salesHistory: [], ...x }) as unknown as Data

test('the newest sale to that customer, not another customer\'s, nor a free line', () => {
  const d = data({ invoices: [inv('1', '2026-12-01', 'c1', [{ sku: 'A', qty: 5, price: 9 }]), inv('3', '2026-12-20', 'c2', [{ sku: 'A', qty: 5, price: 7 }]),
    inv('2', '2026-12-10', 'c1', [{ sku: 'A', qty: 5, price: 8.5 }]), inv('4', '2026-12-22', 'c1', [{ sku: 'A', qty: 1, price: 0 }])] })
  const r = lastPriceIn(customerBook(d, 'c1'), A)
  assert.equal(r?.price, 8.5); assert.equal(r?.doc, '2')
  assert.equal(lastPriceIn(customerBook(d, 'c3'), A), undefined)
  assert.equal(isLastSold(d, 'c1', A, 8.5), true); assert.equal(isLastSold(d, 'c1', A, 10), false); assert.equal(isLastSold(d, undefined, A, 8.5), false)
})
test('a line discount is in the price; a discount on the whole invoice is not', () => {
  const d = data({ invoices: [inv('1', '2026-12-01', 'c1', [{ sku: 'A', qty: 10, price: 8.5, list: 10, disc: 10, docShare: 5 }])] })
  assert.equal(lastPriceIn(customerBook(d, 'c1'), A)?.price, 9)
})
test('sales brought from Tally count, by date', () => {
  const d = data({ invoices: [inv('1', '2026-12-01', 'c1', [{ sku: 'A', qty: 5, price: 9 }])], salesHistory: [{ customerId: 'c1', sku: 'A', qty: 4, amount: 30, date: '2026-12-05', voucherNo: '77' }] })
  assert.equal(lastPriceIn(customerBook(d, 'c1'), A)?.price, 7.5)
})
test('units: its own last price first; a carton with a price of its own says nothing about a piece', () => {
  const d = data({ invoices: [inv('1', '2026-12-01', 'c1', [{ sku: 'A', qty: 10, price: 9, uom: 'BOX' }, { sku: 'B', qty: 10, price: 8, uom: 'CTN' }]), inv('2', '2026-12-02', 'c2', [{ sku: 'A', qty: 1, price: 10 }, ]), inv('3', '2026-11-02', 'c1', [])] })
  const b = customerBook(d, 'c1')
  assert.equal(lastPriceIn(b, A, 'BOX')?.price, 9); assert.equal(lastPriceIn(b, A, 'PCS')?.price, 9, 'the box has no price of its own')
  assert.equal(lastPriceIn(b, B, 'CTN')?.price, 8); assert.equal(lastPriceIn(b, B, 'PCS'), undefined)
})
test('a carton and a box sold on one line, each at its own price: what that comes to per piece is not the last price of a piece', () => {
  const mixed = (sku: string) => customerBook(data({ invoices: [inv('1', '2026-12-01', 'c1', [{ sku, qty: 11, price: 8.1818, mix: true, uom: 'PCS' }])] }), 'c1')
  assert.equal(lastPriceIn(mixed('B'), B), undefined); assert.equal(lastPriceIn(mixed('A'), A)?.price, 8.1818)
})
test('a purchase: issued orders of that supplier; drafts and cancelled orders do not count', () => {
  const d = data({ pos: [po('1', '2026-12-01', 's1', [{ sku: 'A', qty: 5, cost: 6 }]), po('2', '2026-12-05', 's1', [{ sku: 'A', qty: 5, cost: 4 }], { draft: true }), po('3', '2026-12-06', 's1', [{ sku: 'A', qty: 5, cost: 3 }], { cancelled: true }), po('4', '2026-12-07', 's2', [{ sku: 'A', qty: 5, cost: 2 }])] })
  assert.equal(lastPriceIn(supplierBook(d, 's1'), A)?.price, 6)
})
test('the same foreign currency keeps its figure when the rate moves', () => {
  const d = data({ invoices: [inv('1', '2026-12-01', 'c1', [{ sku: 'A', qty: 5, price: 36.725 }], { fx: { currency: 'USD', rate: 3.6725 } })] })
  const r = lastPriceIn(customerBook(d, 'c1'), A)!
  assert.equal(lastPriceFor(r, { currency: 'USD', rate: 4 }), 40)
  assert.equal(lastPriceFor(r, { currency: 'EUR', rate: 4 }), 36.725)
  assert.equal(lastPriceFor(r), 36.725)
})
