// UAT 11 Dec (5b): a document that can't be deleted says the true reason for its state, not "stock is held for it" for all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteReason } from '../src/routes/records.js'

const dn = { label: 'Delivery note', no: 'DN-2026-00001' }, inv = { label: 'Sales invoice', no: 'INV-2026-00001' }
const grn = { label: 'Goods receipt', no: 'GRN-2026-00001' }, bill = { label: 'Purchase bill', no: 'BILL-2026-00001' }

test('sales order: confirmed holds stock; delivered says goods went out; invoiced says credit note', () => {
  assert.equal(deleteReason('sales_order', { status: 'draft' }), null)
  assert.match(deleteReason('sales_order', { status: 'confirmed' })!, /stock is held for it/)
  const delivered = deleteReason('sales_order', { status: 'confirmed' }, [dn])!
  assert.match(delivered, /Goods have gone out/); assert.doesNotMatch(delivered, /stock is held/)
  assert.match(deleteReason('sales_order', { status: 'invoiced' }, [dn, inv])!, /Goods have gone out/)
  assert.match(deleteReason('sales_order', { status: 'partly_invoiced' }, [inv])!, /credit note/)
})

test('purchase order: issued, received and billed each say their own reason', () => {
  assert.equal(deleteReason('purchase_order', { status: 'cancelled' }), null)
  assert.match(deleteReason('purchase_order', { status: 'open' })!, /issued to the supplier/)
  assert.match(deleteReason('purchase_order', { status: 'received' }, [grn])!, /Goods were received/)
  assert.match(deleteReason('purchase_order', { status: 'open' }, [bill])!, /supplier bill/)
})

test('transfer: dispatched is on the move, received says the goods were received', () => {
  assert.equal(deleteReason('transfer', { status: 'draft' }), null)
  assert.match(deleteReason('transfer', { status: 'dispatched' })!, /on the move/)
  const got = deleteReason('transfer', { status: 'received' })!
  assert.match(got, /goods were received/); assert.doesNotMatch(got, /stock is held|on the move/)
  assert.match(deleteReason('transfer', { status: 'partly_received' })!, /Part of the goods were received/)
})
