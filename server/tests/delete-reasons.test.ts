// UAT 11 Dec (5b): a document that can't be deleted says the true reason for its state, not "stock is held for it" for all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../src/app.js' // first: it starts the whole app, whose parts need each other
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

// round 2 (11 Dec): the purchase order's note gives the true reason and way out for each state
test('purchase order: partly received, received and billed say what to do instead; none says "Cancel it first"', () => {
  const part = deleteReason('purchase_order', { status: 'partly_received' }, [grn])!
  assert.match(part, /Part of the goods were received/); assert.match(part, /purchase return/); assert.doesNotMatch(part, /Cancel/)
  const both = deleteReason('purchase_order', { status: 'received' }, [grn, bill])!
  assert.match(both, /received and billed/); assert.match(both, /debit note/); assert.doesNotMatch(both, /Cancel/)
  for (const [st, made] of [['open', []], ['received', [grn]], ['open', [bill]], ['closed', []], ['closed', [grn]]] as const)
    assert.doesNotMatch(deleteReason('purchase_order', { status: st }, [...made])!, /Cancel/, st)
  // issued, nothing received: the panel offers Edit order (BR-93; Change order before), so the note points there
  assert.match(deleteReason('purchase_order', { status: 'open' })!, /issued to the supplier.*correct it with Edit,/)
})

// round 2 (11 Dec, item 5): a transfer's note follows what has arrived
test('transfer: partly received counts what is still on the move; fully received says it arrived', () => {
  const part = deleteReason('transfer', { status: 'partly_received', _facts: { sent: 20, got: 12, left: 8 } })!
  assert.equal(part, '12 of 20 units were received; 8 units are still on the move. Receive the rest, or send them back with a new transfer.')
  const all = deleteReason('transfer', { status: 'received', _facts: { sent: 20, got: 20, left: 0 } })!
  assert.match(all, /received at the other store/); assert.match(all, /new transfer/); assert.doesNotMatch(all, /on the move|dispatched/)
  // the lines say everything arrived: never "on the move", whatever the status still reads
  assert.doesNotMatch(deleteReason('transfer', { status: 'partly_received', _facts: { sent: 5, got: 5, left: 0 } })!, /on the move/)
  assert.match(deleteReason('transfer', { status: 'partly_received', _facts: { sent: 2.5, got: 1.25, left: 1.25 } })!, /^1\.25 of 2\.5 units/)
})

// round 3: one unit left on the move reads in the singular
test('transfer: one unit still on the move says "1 unit is", not "1 units are"', () => {
  const one = deleteReason('transfer', { status: 'partly_received', _facts: { sent: 5, got: 4, left: 1 } })!
  assert.equal(one, '4 of 5 units were received; 1 unit is still on the move. Receive the rest, or send it back with a new transfer.')
})
