// UAT retest (buttons and status lines): the browser-side rules behind each fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { salesChain, purchaseChain, type SalesFacts, type PurchaseFacts } from '../src/lib/chain'
import { uniqueById, poNothingReceived, proformaOffered, deliversGoods, receiptStillDue, bankAfterPayment, footRoom } from '../src/lib/docFacts'

const money = (n: number) => `AED ${n.toFixed(2)}`
const sale = (x: Partial<SalesFacts>): SalesFacts => ({ deliveries: [], toDeliver: false, invoices: [], toInvoice: false, balance: 0, money, ...x })
const buy = (x: Partial<PurchaseFacts>): PurchaseFacts => ({ order: { no: 'PO-1' }, receipts: [], toReceive: false, bills: [], toBill: false, balance: 0, money, ...x })

test('1 is on the server; 2: a payment that takes the bank below zero warns, with the balance now and after', () => {
  assert.deepEqual(bankAfterPayment(100, 355.2), { before: 100, after: -255.2, overdrawn: true })
  assert.deepEqual(bankAfterPayment(1000, 355.2), { before: 1000, after: 644.8, overdrawn: false })
  assert.equal(bankAfterPayment(355.2, 355.2).overdrawn, false, 'down to exactly zero is not overdrawn')
  assert.equal(bankAfterPayment(-50, 0).overdrawn, false, 'no amount yet: no warning')
  assert.equal(bankAfterPayment(-50, 10).overdrawn, true, 'already overdrawn and paying more: warned')
})

test('3a: Proforma is offered only while something on the order is still to invoice', () => {
  const line = (toDeliver: number, toInvoice: number) => ({ kind: 'stock', toDeliver, toInvoice })
  assert.equal(proformaOffered({ cancelled: false, undelivered: 0, flow: { lines: [line(0, 5)] }, leftToInvoice: 5 }), false, 'nothing in the order at all')
  assert.equal(proformaOffered({ cancelled: false, undelivered: 2, flow: { lines: [line(0, 0)] }, leftToInvoice: 0 }), false, 'fully invoiced: gone')
  assert.equal(proformaOffered({ cancelled: false, undelivered: 2, flow: { lines: [line(2, 0)] }, leftToInvoice: 0 }), true, 'still to deliver and invoice')
  assert.equal(proformaOffered({ cancelled: false, undelivered: 2, flow: { lines: [line(0, 2)] }, leftToInvoice: 2 }), true, 'delivered, not invoiced')
  assert.equal(proformaOffered({ cancelled: true, undelivered: 2, flow: { lines: [line(2, 2)] }, leftToInvoice: 2 }), false, 'cancelled')
  assert.equal(proformaOffered({ cancelled: false, undelivered: 2, leftToInvoice: 0 }), false, 'demo: fully invoiced')
  assert.equal(proformaOffered({ cancelled: false, undelivered: 2, leftToInvoice: 3 }), true, 'demo: some left to invoice')
})

test('3b: "record what the customer signed for" shows only while delivered goods are still to be signed for', () => {
  assert.equal(receiptStillDue(null), false)
  assert.equal(receiptStillDue({ actions: ['delivery_receipt'], lines: [{ toReceive: '2.0000' }] }), true)
  assert.equal(receiptStillDue({ actions: ['delivery_receipt'], lines: [{ toReceive: '0.0000' }] }), false, 'all signed for: the hint goes')
  assert.equal(receiptStillDue({ actions: [], lines: [{ toReceive: 2 }] }), false, 'the server no longer offers it')
})

test('3c: a purchase order with nothing received yet reads "not received yet", not "partly received"', () => {
  const po = (received: number[], status = 'Issued', cancelled = false) => ({ status, cancelled, lines: received.map(r => ({ qty: 20, received: r })) }) as Parameters<typeof poNothingReceived>[0]
  assert.equal(poNothingReceived(po([0])), true)
  assert.equal(poNothingReceived(po([0, 0])), true)
  assert.equal(poNothingReceived(po([0, 5])), false)
  assert.equal(poNothingReceived(po([20], 'Received')), false)
  assert.equal(poNothingReceived(po([0], 'Issued', true)), false)
})

test('3d: the purchase payment step reads as settled only once everything is billed and paid; otherwise it says what is left', () => {
  const left = purchaseChain(buy({ receipts: ['GRN-1'], bills: ['BILL-1'], toBill: true, balance: 0, paid: 1200, unitsToBill: 8, qty: n => String(n) }))
  assert.equal(left[3].sub, 'AED 1200.00 paid · 8 units to bill'); assert.equal(left[3].state, 'current')
  assert.ok(!/Settled|Paid$/.test(left[3].sub))
  const plain = purchaseChain(buy({ receipts: ['GRN-1'], bills: ['BILL-1'], toBill: true, balance: 0 }))
  assert.equal(plain[3].sub, 'more to bill')
  const all = purchaseChain(buy({ receipts: ['GRN-1'], bills: ['BILL-1'], balance: 0, paid: 500 }))
  assert.equal(all[3].sub, 'Paid'); assert.equal(all[3].state, 'done')
  // the same on a sale: paid so far, more still to invoice
  const s = salesChain(sale({ order: { no: 'SO-1' }, deliveries: ['DN-1'], toDeliver: true, invoices: ['INV-1'], toInvoice: true, balance: 0, paid: 105 }))
  assert.equal(s[4].sub, 'AED 105.00 paid · more to invoice'); assert.equal(s[4].state, 'current')
})

test('4: the bill panel\'s chain is the bill\'s own: no "more to come" or "more to bill" when nothing more is due on it', () => {
  const c = purchaseChain(buy({ receipts: ['GRN-2'], toReceive: true, bills: ['BILL-2'], toBill: true, balance: 0, paid: 300, ownBill: true }))
  assert.equal(c[1].sub, 'GRN-2'); assert.equal(c[1].state, 'done')
  assert.equal(c[2].sub, 'BILL-2'); assert.equal(c[2].state, 'done')
  assert.equal(c[3].sub, 'Paid')
  // on the order, still to come is counted in units when known
  const o = purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true, unitsToCome: 12, qty: n => String(n) }))
  assert.equal(o[1].sub, 'GRN-1 · 12 units to come')
  assert.equal(purchaseChain(buy({ receipts: ['GRN-1'], toReceive: true }))[1].sub, 'GRN-1 · more to come')
})

test('5: a service line has no delivered count; each invoice once; the invoice panel\'s own invoice step is done', () => {
  assert.equal(deliversGoods('stock', undefined), true)
  assert.equal(deliversGoods('service', 'stock'), false, 'the server\'s word for the line wins')
  assert.equal(deliversGoods(undefined, 'service'), false)
  assert.equal(deliversGoods(undefined, 'nonstock'), false)
  assert.equal(deliversGoods(undefined, undefined), true)
  assert.deepEqual(uniqueById([{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'a', n: 3 }]).map(x => x.n), [1, 2])
  const f = { order: { no: 'SO-1' }, deliveries: ['DN-1'], invoices: ['INV-1'], toInvoice: true, toDeliver: true, balance: 0, ownPayment: true }
  assert.equal(salesChain(sale(f))[3].state, 'current', 'on the order, more is still to invoice')
  const own = salesChain(sale({ ...f, ownInvoice: true }))
  assert.equal(own[3].state, 'done'); assert.equal(own[3].sub, 'INV-1')
})

test('7: on a phone the footer keeps the next steps and at most one more in view; the rest go under More', () => {
  assert.equal(footRoom(true, 3, 1, 4), 1)
  assert.equal(footRoom(true, 3, 2, 4), 0)
  assert.equal(footRoom(true, 3, 0, 4), 2)
  assert.equal(footRoom(true, 3, 1, 0), 0)
  // a computer keeps its three
  assert.equal(footRoom(false, 3, 1, 4), 2)
  assert.equal(footRoom(false, 3, 0, 1), 1)
})
