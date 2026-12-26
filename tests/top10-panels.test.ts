// UAT 11 Dec, top 10 fixes, batch 1 (panels and status texts): the browser-side logic of each fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { salesChain, purchaseChain, transferChain, soPanelStatus, chainPostingDocs, invoicedMessage, SALES_STEPS, PURCHASE_STEPS, TRANSFER_STEPS, type SalesFacts } from '../src/lib/chain'
import { billStatus } from '../src/lib/accounting'

const money = (n: number) => `AED ${n.toFixed(2)}`
const sale = (x: Partial<SalesFacts>): SalesFacts => ({ deliveries: [], toDeliver: false, invoices: [], toInvoice: false, balance: 0, money, ...x })
const labels = (xs: { label: string }[]) => xs.map(x => x.label)
const states = (xs: { state: string }[]) => xs.map(x => x.state).join(' ')

test('4: every sales document shows the same five steps in the same order', () => {
  const cases: SalesFacts[] = [
    sale({}), // a new enquiry
    sale({ quote: { no: 'QT-1', status: 'Sent' } }),
    sale({ quote: { no: 'QT-1', status: 'Accepted' }, order: { no: 'SO-1' }, toDeliver: true, toInvoice: true }),
    sale({ order: { no: 'SO-2' }, deliveries: ['DN-1'], invoices: ['INV-1'], balance: 100 }),
    sale({ directInvoice: true, invoices: ['INV-9'], deliveries: ['With the invoice'] }),
    sale({ order: { no: 'SO-3', held: true }, toDeliver: true, toInvoice: true }),
  ]
  for (const c of cases) assert.deepEqual(labels(salesChain(c)), [...SALES_STEPS])
  assert.deepEqual([...SALES_STEPS], ['Quotation', 'Order', 'Delivery', 'Invoice', 'Payment'])
})

test('4: the sales steps follow the server flow: delivery first, then the invoice for what went out, then payment', () => {
  // confirmed order from a quotation, nothing out yet: delivery is next
  let c = salesChain(sale({ quote: { no: 'QT-1', status: 'Accepted' }, order: { no: 'SO-1' }, toDeliver: true, toInvoice: true }))
  assert.equal(states(c), 'done done current todo todo')
  assert.equal(c[2].sub, 'Next step')
  assert.equal(c[3].sub, 'After delivery')
  // part delivered, nothing invoiced: delivery still open, the invoice is next too
  c = salesChain(sale({ order: { no: 'SO-1' }, deliveries: ['DN-1'], toDeliver: true, toInvoice: true }))
  assert.equal(states(c), 'done done current current todo')
  assert.equal(c[0].sub, 'Direct sale, no quotation'); assert.ok(c[0].skip)
  assert.equal(c[2].sub, 'DN-1 · more to go')
  // all delivered and invoiced, part paid
  c = salesChain(sale({ order: { no: 'SO-1' }, deliveries: ['DN-1', 'DN-2'], invoices: ['INV-1'], balance: 50, paid: 50, due: '10 Jan 2027' }))
  assert.equal(states(c), 'done done done done current')
  assert.equal(c[4].sub, 'Partly paid · AED 50.00 open · due 10 Jan 2027')
  // settled
  c = salesChain(sale({ order: { no: 'SO-1' }, deliveries: ['DN-1'], invoices: ['INV-1'], balance: 0, paid: 105 }))
  assert.equal(states(c), 'done done done done done')
  assert.equal(c[4].sub, 'Settled')
  // paid so far, but goods still to go: the payment step is not done yet on the order
  c = salesChain(sale({ order: { no: 'SO-1' }, deliveries: ['DN-1'], toDeliver: true, invoices: ['INV-1'], toInvoice: true, balance: 0 }))
  assert.equal(c[4].sub, 'more to invoice'); assert.equal(c[4].state, 'current')
  // the invoice panel's payment is its own
  c = salesChain(sale({ order: { no: 'SO-1' }, deliveries: ['DN-1'], toDeliver: true, invoices: ['INV-1'], toInvoice: true, balance: 0, ownPayment: true }))
  assert.equal(c[4].sub, 'Settled'); assert.equal(c[4].state, 'done')
})

test('4: quotation, held order, services and the demo (invoice first) read truthfully', () => {
  assert.equal(salesChain(sale({}))[0].sub, 'To prepare')
  assert.equal(states(salesChain(sale({ quote: { no: 'QT-1', status: 'Sent' } }))), 'current todo todo todo todo')
  assert.equal(salesChain(sale({ quote: { no: 'QT-1', status: 'Declined' } }))[0].state, 'todo')
  const held = salesChain(sale({ order: { no: 'SO-1', held: true }, toDeliver: true, toInvoice: true }))
  assert.equal(held[1].sub, 'SO-1 · On credit hold'); assert.equal(held[1].state, 'current'); assert.equal(held[2].sub, 'Waiting for release')
  const svc = salesChain(sale({ order: { no: 'SO-1' }, noGoods: true, toInvoice: true }))
  assert.equal(svc[2].sub, 'Nothing to deliver'); assert.ok(svc[2].skip); assert.equal(svc[3].sub, 'Next step')
  // demo build: the tax invoice comes first, then the delivery note from it
  const demo = salesChain(sale({ order: { no: 'SO-1' }, invoiceFirst: true, toDeliver: true, toInvoice: true }))
  assert.equal(demo[3].state, 'current'); assert.equal(demo[2].state, 'todo')
  const demo2 = salesChain(sale({ order: { no: 'SO-1' }, invoiceFirst: true, invoices: ['INV-1'], toDeliver: true, balance: 10 }))
  assert.equal(demo2[2].sub, 'To send'); assert.equal(demo2[2].state, 'current'); assert.equal(demo2[3].state, 'done')
  const direct = salesChain(sale({ directInvoice: true, invoices: ['INV-9'], deliveries: ['With the invoice'], balance: 0 }))
  assert.equal(direct[1].sub, 'Direct invoice, no order'); assert.equal(states(direct), 'done done done done done')
})

test('4: purchase documents show Order, Receipt, Bill, Payment', () => {
  const open = purchaseChain({ order: { no: 'PO-1', expected: '20 Dec 2026' }, receipts: [], toReceive: true, bills: [], toBill: true, balance: 0, money })
  assert.deepEqual(labels(open), [...PURCHASE_STEPS])
  assert.equal(states(open), 'done current todo todo'); assert.equal(open[1].sub, 'Expected 20 Dec 2026')
  const part = purchaseChain({ order: { no: 'PO-1' }, receipts: ['GRN-1'], toReceive: true, bills: ['BILL-1'], toBill: true, balance: 400, paid: 100, money })
  assert.equal(states(part), 'done current current current')
  assert.equal(part[1].sub, 'GRN-1 · more to come'); assert.equal(part[3].sub, 'Partly paid · AED 400.00 open')
  const paid = purchaseChain({ order: { no: 'PO-1' }, receipts: ['GRN-1'], toReceive: false, bills: ['BILL-1'], toBill: false, balance: 0, paid: 500, money })
  assert.equal(states(paid), 'done done done done'); assert.equal(paid[3].sub, 'Paid')
  const expense = purchaseChain({ noOrder: 'expense', receipts: [], toReceive: false, bills: ['BILL-2'], toBill: false, balance: 50, money })
  assert.deepEqual(labels(expense), [...PURCHASE_STEPS]); assert.ok(expense[0].skip && expense[1].skip)
  const waiting = purchaseChain({ order: { no: 'PO-2', awaitingApproval: true }, receipts: [], toReceive: true, bills: [], toBill: false, balance: 0, money })
  assert.equal(waiting[0].sub, 'PO-2 · Waiting for approval'); assert.equal(waiting[0].state, 'current'); assert.equal(waiting[1].state, 'todo')
})

test('4: transfers show Dispatched, In transit, Received', () => {
  const qty = (n: number) => String(n)
  const draft = transferChain({ units: 10, received: 0, qty })
  assert.deepEqual(labels(draft), [...TRANSFER_STEPS]); assert.equal(states(draft), 'current todo todo')
  const moving = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 10, received: 0, qty })
  assert.equal(states(moving), 'done current todo'); assert.equal(moving[1].sub, '10 units on the way')
  const part = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 10, received: 4, qty })
  // round 6: part received, the rest still on the way: In transit is the one current step; Received says it is in progress
  assert.equal(states(part), 'done current todo'); assert.equal(part[2].sub, 'In progress · 4 of 10 units')
  // 26 Dec: short units written off or sent back are not on the way any more
  const lost = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 6, received: 5, writtenOff: 1, receivedOn: '11 Dec 2026', qty })
  assert.deepEqual(lost.map(s => [s.state, s.sub]), [['done', '10 Dec 2026'], ['done', 'Arrived'], ['done', '11 Dec 2026 · 5 of 6 units']])
  const some = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 6, received: 3, writtenOff: 1, returned: 1, qty })
  assert.equal(some[1]!.sub, '1 unit on the way')
  const refused = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 6, received: 0, returned: 6, qty })
  assert.deepEqual(refused.map(s => [s.state, s.sub]), [['done', '10 Dec 2026'], ['done', 'Returned'], ['todo', '']])
  const done = transferChain({ dispatched: { date: '10 Dec 2026' }, units: 10, received: 10, receivedOn: '11 Dec 2026', qty })
  assert.equal(states(done), 'done done done'); assert.equal(done[2].sub, '11 Dec 2026')
})

test('5a: the sales order panel never says Delivered while goods are still to go out', () => {
  const line = (delivered: number, toDeliver: number, toInvoice: number, kind = 'stock') => ({ kind, delivered, toDeliver, toInvoice })
  // part delivered, nothing invoiced (server status confirmed)
  assert.deepEqual(soPanelStatus('Confirmed', { actions: ['deliver', 'invoice'], lines: [line(1, 2, 1), line(0, 2, 0)] }), { status: 'Partly delivered', invoiceDue: true })
  // the sales role sees the same, though it cannot deliver itself
  assert.deepEqual(soPanelStatus('Confirmed', { actions: ['invoice'], lines: [line(1, 2, 1)] }), { status: 'Partly delivered', invoiceDue: true })
  // part invoiced (server partly_invoiced) with goods still to go
  assert.equal(soPanelStatus('Partly delivered', { actions: ['deliver'], lines: [line(1, 2, 0)] }).status, 'Partly delivered')
  // everything out, part invoiced: delivered, invoice due
  assert.deepEqual(soPanelStatus('Partly delivered', { actions: ['invoice'], lines: [line(3, 0, 2)] }), { status: 'Delivered', invoiceDue: true })
  // nothing out yet stays as it was
  assert.equal(soPanelStatus('Confirmed', { actions: ['deliver'], lines: [line(0, 3, 0)] }).status, 'Confirmed')
  // a closed order that gave up the rest keeps the server's status
  assert.equal(soPanelStatus('Delivered', { actions: [], lines: [line(1, 2, 0)] }).status, 'Delivered')
  // services only, hold, cancelled and the demo (no flow) are left alone
  assert.equal(soPanelStatus('Confirmed', { actions: ['invoice'], lines: [line(0, 0, 1, 'service')] }).status, 'Confirmed')
  assert.equal(soPanelStatus('On credit hold', { actions: [], lines: [line(1, 2, 0)] }).status, 'On credit hold')
  assert.equal(soPanelStatus('Delivered').status, 'Delivered')
})

test('5c: an order lists the documents that post for it, with the payments against its invoices or bills, once each', () => {
  const docs = chainPostingDocs({
    deliveries: [{ id: 'dn1', no: 'DN-1' }], invoices: [{ id: 'i1', no: 'INV-1' }, { id: 'i1', no: 'INV-1' }],
    payments: [{ id: 'p1', no: 'RCT-1', allocations: [{ docId: 'i1' }] }, { id: 'p2', no: 'RCT-2', allocations: [{ docId: 'other' }] }],
  })
  assert.deepEqual(docs.map(d => `${d.kind}:${d.no}`), ['delivery:DN-1', 'invoice:INV-1', 'payment:RCT-1'])
  const po = chainPostingDocs({ grns: [{ id: 'g1', no: 'GRN-1' }], bills: [{ id: 'b1', no: 'BILL-1' }], payments: [{ id: 'sp', no: 'PAY-1', allocations: [{ docId: 'b1' }] }] })
  assert.deepEqual(po.map(d => d.kind), ['grn', 'bill', 'payment'])
  assert.deepEqual(chainPostingDocs({}), [])
})

test('5d: the message after invoicing an order names the invoice and says truly whether its goods went out', () => {
  const base = { invNo: 'INV-2026-00007', soNo: 'SO-2026-00003', total: 1050, money, goodsToGo: 0, hasGoods: true, deliverLeft: false, invoiceLeft: false }
  const delivered = invoicedMessage(base)
  assert.match(delivered, /^Tax invoice INV-2026-00007 raised from SO-2026-00003 for AED 1050\.00\./)
  assert.match(delivered, /already delivered/)
  assert.doesNotMatch(delivered, /Stock stays reserved|send the delivery note/)
  assert.match(delivered, /Nothing is left to invoice/)
  assert.match(invoicedMessage({ ...base, goodsToGo: 3 }), /still in the store: send the delivery note/)
  assert.match(invoicedMessage({ ...base, hasGoods: false }), /service lines/)
  assert.match(invoicedMessage({ ...base, deliverLeft: true }), /still to deliver\.$/)
  assert.match(invoicedMessage({ ...base, deliverLeft: true, invoiceLeft: true }), /still to deliver and invoice\.$/)
  assert.match(invoicedMessage({ ...base, total: undefined }), /^Tax invoice INV-2026-00007 raised from SO-2026-00003\. /)
})

test('5e: a part-paid bill says Partly paid, as an invoice does, not Open', () => {
  const bill = { total: 1000, paid: 0, credits: 0, dueDate: '2026-12-31' }
  assert.equal(billStatus(bill, '2026-12-11'), 'Open')
  assert.equal(billStatus({ ...bill, paid: 400 }, '2026-12-11'), 'Partly paid')
  assert.equal(billStatus({ ...bill, paid: 400 }, '2027-01-05'), 'Partly paid, overdue')
  assert.equal(billStatus({ ...bill, credits: 100 }, '2026-12-11'), 'Partly paid')
  assert.equal(billStatus({ ...bill, paid: 1000 }, '2026-12-11'), 'Paid')
  assert.equal(billStatus({ ...bill, paid: 900, credits: 100 }, '2027-01-05'), 'Paid')
  assert.equal(billStatus(bill, '2027-01-05'), 'Overdue')
})
