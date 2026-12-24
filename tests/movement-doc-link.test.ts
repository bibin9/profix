import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { serverMoveDoc } from '../src/lib/movedoc'
import type { Data } from '../src/lib/types'

// UAT 18 Dec: GRN-2026-00023 in an item's Transactions opened "Purchase order not found"
const d = {
  grns: [{ id: 'g1' }], pos: [{ id: 'po1', grns: [{ id: 'g9' }] }],
  salesOrders: [{ id: 'so1', serverDeliveries: [{ invoiceId: '', event: { id: 'dn1' } }] }], invoices: [{ id: 'inv1', issueDocs: ['dn2', 'DN-2'] }],
  bills: [{ id: 'b1' }], salesReturns: [{ id: 'cn1' }], purchaseReturns: [{ id: 'pr1' }], transfers: [{ id: 't1' }], stockEntries: [{ id: 'a1' }],
} as unknown as Data
const m = (src: string | undefined, docId: string) => ({ src, docId, sku: 'LED-12' })

test('a goods receipt opens the receipt, not a purchase order with the receipt id', () => {
  assert.deepEqual(serverMoveDoc(d, m('GRN', 'g1')), { kind: 'grn', id: 'g1' })
  // a role without the receipts list reaches the order the goods came in on
  assert.deepEqual(serverMoveDoc(d, m('GRN', 'g9')), { kind: 'po', id: 'po1' })
  assert.deepEqual(serverMoveDoc(d, m('GRN', 'gone')), { kind: 'item', sku: 'LED-12' })
})

test('delivery notes, bills, credit notes, purchase returns, transfers, openings and adjustments open their own document', () => {
  assert.deepEqual(serverMoveDoc(d, m('DN', 'dn1')), { kind: 'so', id: 'so1' })
  assert.deepEqual(serverMoveDoc(d, m('DN', 'dn2')), { kind: 'invoice', id: 'inv1' })
  assert.deepEqual(serverMoveDoc(d, m('BILL', 'b1')), { kind: 'bill', id: 'b1' })
  assert.deepEqual(serverMoveDoc(d, m('CN', 'cn1')), { kind: 'srn', id: 'cn1' })
  assert.deepEqual(serverMoveDoc(d, m('PRN', 'pr1')), { kind: 'prn', id: 'pr1' })
  assert.deepEqual(serverMoveDoc(d, m('TRF', 't1')), { kind: 'transfer', id: 't1' })
  assert.deepEqual(serverMoveDoc(d, m('OPN', 'o1')), { kind: 'opening', id: 'o1' })
  assert.deepEqual(serverMoveDoc(d, m('ADJ', 'a1')), { kind: 'ste', id: 'a1' })
  // a document this role cannot see stays on the item instead of a "not found" panel
  assert.deepEqual(serverMoveDoc(d, m('BILL', 'other')), { kind: 'item', sku: 'LED-12' })
})

test('the browser-only demo keeps each list\'s own rule', () => {
  assert.equal(serverMoveDoc(d, m(undefined, 'po1')), null)
})

test('every list of stock movements uses it, and the server keeps the document type', () => {
  for (const f of ['src/drawers/Profile.tsx', 'src/drawers/Docs.tsx', 'src/reports/defs.tsx', 'src/reports/reportBuilder.ts']) assert.match(readFileSync(f, 'utf8'), /serverMoveDoc\(/, f)
  assert.match(readFileSync('src/lib/server.ts', 'utf8'), /src: m\.docType/)
})
