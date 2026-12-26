/* Search in a customer's or supplier's Transactions (client, 26 Dec): one box, the dates and the status over one list. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NO_QUERY, queryRange, searchTx, txDetails, type TxQuery } from '../src/lib/txSearch'
import type { TxRow } from '../src/drawers/ProfileParts'
import type { Data } from '../src/lib/types'

const row = (x: Partial<TxRow>): TxRow => ({ date: '2026-12-10', kind: 'Invoice', no: 'INV-00001', open: { kind: 'invoice', id: 'i1' }, ...x })
const rows = [
  row({ no: 'INV-00007', date: '2026-12-20', due: '2027-01-19', amount: 1250.5, balance: 1250.5, status: 'Unpaid', find: () => ['Customer PO: LPO-778', 'LED-12 · LED Panel 12W · 100002', 'CBL-3 · Copper cable'] }),
  row({ no: 'RCT-00003', kind: 'Receipt', date: '2026-12-15', amount: 500, find: () => ['Reference: CHQ 4471', 'Against: INV-00002'] }),
  row({ no: 'SO-00009', kind: 'Sales order', date: '2026-11-30', amount: 98000, status: 'Partly delivered' }),
]
const found = (x: Partial<TxQuery>) => searchTx(rows, { ...NO_QUERY, ...x }).rows.map(r => r.no)

test('the box finds what the list shows: number, type, amount with or without its comma, date and status', () => {
  assert.deepEqual(found({}), ['INV-00007', 'RCT-00003', 'SO-00009'])
  for (const [q, no] of [['00007', 'INV-00007'], ['receipt', 'RCT-00003'], ['1,250.50', 'INV-00007'], ['1250.5', 'INV-00007'], ['98000', 'SO-00009'], ['30 Nov 2026', 'SO-00009'], ['partly DELIVERED', 'SO-00009']]) assert.deepEqual(found({ q }), [no], q)
  assert.deepEqual(found({ q: 'zzz' }), [])
})
test('and what it does not show, saying what that was', () => {
  const why = (q: string) => [...searchTx(rows, { ...NO_QUERY, q }).why.values()]
  assert.deepEqual(why('lpo-778'), ['Customer PO: LPO-778'])
  assert.deepEqual(why('panel 12w'), ['LED-12 · LED Panel 12W · 100002'], 'the item that holds both words')
  assert.deepEqual(why('4471'), ['Reference: CHQ 4471'])
  assert.deepEqual(why('INV-00007'), [], 'nothing to say when the row shows it')
  assert.deepEqual(found({ q: 'invoice cable' }), ['INV-00007'], 'one word on screen, one in the items')
  assert.deepEqual(found({ q: 'INV-00002' }), ['RCT-00003'], 'an invoice number brings the receipt that paid it')
})
test('dates: both ends counted, an open end, the wrong way round, and together with the status and words', () => {
  assert.deepEqual(found({ preset: 'Custom', from: '2026-12-15', to: '2026-12-20' }), ['INV-00007', 'RCT-00003'])
  assert.deepEqual(found({ preset: 'Custom', from: '2026-12-20', to: '2026-12-15' }), ['INV-00007', 'RCT-00003'])
  assert.deepEqual(found({ preset: 'Custom', to: '2026-11-30' }), ['SO-00009'])
  assert.deepEqual(found({ preset: 'Custom' }), found({}))
  assert.equal(queryRange(NO_QUERY), null)
  assert.deepEqual(found({ pick: 'Unpaid' }), ['INV-00007'])
  assert.deepEqual(found({ pick: 'Unpaid', q: 'led', preset: 'Custom', from: '2026-12-21' }), [])
})
test('a bill is found by its own goods: bought straight, on its receipt, or billed on its order', () => {
  const item = (sku: string) => ({ sku, name: `Name ${sku}`, barcode: '' })
  const d = { items: ['A1', 'B2', 'C3'].map(item), salesOrders: [{ id: 's1', no: 'SO-1', customerRef: 'LPO-5', lines: [{ sku: 'A1' }] }], invoices: [{ id: 'i1', no: 'INV-1' }], bills: [{ id: 'b1', no: 'BILL-1' }],
    movements: [{ kind: 'RECEIPT', docId: 'b9', sku: 'C3', qty: 1 }],
    pos: [{ id: 'p1', no: 'PO-1', note: '', lines: [{ sku: 'A1', billed: 2 }, { sku: 'B2', billed: 0 }], grns: [{ no: 'GRN-1', deliveryNote: 'DN 88', lines: [{ sku: 'B2', qty: 1 }] }] }] } as unknown as Data
  const m = txDetails(d), bill = (x: object) => m.bill({ supplierRef: 'S-77', memo: '', ...x } as never).join(' | ')
  assert.match(bill({ id: 'b9' }), /Supplier invoice: S-77 \| C3/)
  assert.match(bill({ id: 'b1', poId: 'p1' }), /PO-1 \| A1 · Name A1$/)
  assert.match(bill({ id: 'b1', poId: 'p1', receiptNo: 'GRN-1' }), /GRN-1 \| B2 · Name B2$/)
  assert.match(m.invoice({ id: 'i1', soId: 's1' } as never).join(' | '), /SO-1 \| Customer PO: LPO-5 \| A1/)
  assert.deepEqual(m.payment({ ref: '', allocations: [{ docId: 'b1', amount: 1 }] } as never), ['Against: BILL-1'])
})
test("an item's movements: by customer or supplier, quantity with its sign, and the warehouse", () => {
  const moves = [row({ kind: 'Sales delivery', no: 'DN-1', party: 'Dubai Main', qty: -37, find: () => ['Al Noor'] }), row({ kind: 'Receipt', no: 'GRN-1', party: 'Sharjah', qty: 40, find: () => ['Bright Co.'] })]
  const at = (x: Partial<TxQuery>) => searchTx(moves, { ...NO_QUERY, ...x }, 'party').rows.map(r => r.no)
  assert.deepEqual(at({ q: 'noor' }), ['DN-1']); assert.deepEqual(at({ q: '-37' }), ['DN-1']); assert.deepEqual(at({ q: '+40' }), ['GRN-1'])
  assert.deepEqual(at({ pick: 'Sharjah' }), ['GRN-1'])
  const d = { customers: [{ id: 'c', name: 'Al Noor' }], suppliers: [{ id: 's', name: 'Bright Co.' }], bills: [], invoices: [{ id: 'i', customerId: 'c', issueDocs: ['dn9'] }], salesOrders: [], pos: [{ id: 'p', supplierId: 's', grns: [{ id: 'g' }] }] } as unknown as Data
  const m = txDetails(d); assert.deepEqual(m.movement('dn9'), ['Al Noor']); assert.deepEqual(m.movement('g'), ['Bright Co.']); assert.deepEqual(m.movement('x', 'p'), ['Bright Co.']); assert.deepEqual(m.movement('x'), [])
})
