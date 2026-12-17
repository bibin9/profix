import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planPicks } from '../src/lib/payPick'
import { seedData } from '../src/lib/seed'
import { invoiceBalance } from '../src/lib/engine'
import { ACC, billBalance, paySupplier, receiveFromCustomer } from '../src/lib/accounting'

/* 17 Dec: Receive payment and Pay supplier take ticks and an amount per invoice or bill */
const docs = [{ id: 'a', no: 'INV-1', balance: 100 }, { id: 'b', no: 'INV-2', balance: 50 }, { id: 'c', no: 'INV-3', balance: 30 }]

test('nothing typed: as before, oldest first over the ticked ones or all, the last part-paid', () => {
  assert.deepEqual(planPicks(docs, [], {}, null), { rows: [{ id: 'a', amount: 100 }, { id: 'b', amount: 50 }, { id: 'c', amount: 30 }], needed: 180, byRow: false })
  assert.deepEqual(planPicks(docs, [], {}, 120).rows, [{ id: 'a', amount: 100 }, { id: 'b', amount: 20 }])
  assert.deepEqual(planPicks(docs, ['c', 'b'], {}, 60), { rows: [{ id: 'b', amount: 50 }, { id: 'c', amount: 10 }], needed: 80, byRow: false })
})

test('typed amounts: each row gets what is typed, other ticked rows their full balance', () => {
  const p = planPicks(docs, ['a', 'c'], { a: '40' }, null)
  assert.deepEqual(p, { rows: [{ id: 'a', amount: 40 }, { id: 'c', amount: 30 }], needed: 70, byRow: true })
  // a typed row counts as picked even before its tick is set
  assert.deepEqual(planPicks(docs, [], { b: '12.345' }, null).rows, [{ id: 'b', amount: 12.35 }])
  // more than the rows need is fine (the server keeps it as an advance); less is refused
  assert.equal(planPicks(docs, ['a', 'c'], { a: '40' }, 90).error, undefined)
  assert.match(planPicks(docs, ['a', 'c'], { a: '40' }, 60).error!, /add up to 70.00, more than the 60.00/)
  // blank and zero rows do not switch to row amounts
  assert.equal(planPicks(docs, [], { a: '', b: '0' }, null).byRow, false)
})

test('a row amount above its balance or below zero is refused, naming the document', () => {
  assert.match(planPicks(docs, [], { b: '50.01' }, null).error!, /INV-2 has only 50.00 open; 50.01 was entered/)
  assert.match(planPicks(docs, [], { c: '-1' }, null).error!, /INV-3/)
  assert.equal(planPicks(docs, [], { b: '50' }, null).error, undefined)
})

test('demo books: a receipt with amounts per invoice, and the checks on them', () => {
  const d = seedData()
  const c = d.customers.find(x => d.invoices.filter(i => i.customerId === x.id && !i.fx && invoiceBalance(i) > 10).length >= 3)!
  const open = d.invoices.filter(i => i.customerId === c.id && !i.fx && invoiceBalance(i) > 10).sort((a, b) => a.date.localeCompare(b.date))
  const [x, y] = [open[2], open[0]], bx = invoiceBalance(x), by = invoiceBalance(y)
  assert.throws(() => receiveFromCustomer(d, { customerId: c.id, amount: 5, bankAccount: ACC.bank, allocations: [{ id: x.id, amount: 3 }, { id: y.id, amount: 3 }] }), /add up to AED 6.00, not the AED 5.00/)
  assert.throws(() => receiveFromCustomer(d, { customerId: c.id, amount: bx + 1, bankAccount: ACC.bank, allocations: [{ id: x.id, amount: bx + 1 }] }), /has only/)
  const pay = receiveFromCustomer(d, { customerId: c.id, amount: 15, bankAccount: ACC.bank, allocations: [{ id: x.id, amount: 10 }, { id: y.id, amount: 5 }] })
  assert.deepEqual(pay.allocations, [{ docId: x.id, amount: 10 }, { docId: y.id, amount: 5 }])
  assert.equal(Math.round(invoiceBalance(x) * 100) / 100, Math.round((bx - 10) * 100) / 100)
  assert.equal(Math.round(invoiceBalance(y) * 100) / 100, Math.round((by - 5) * 100) / 100)
  // without amounts per invoice it still settles the oldest first
  const before = invoiceBalance(open[0])
  receiveFromCustomer(d, { customerId: c.id, amount: 1, bankAccount: ACC.bank })
  assert.equal(Math.round(invoiceBalance(open[0]) * 100) / 100, Math.round((before - 1) * 100) / 100)
})

test('demo books: a supplier payment on the bills picked, a newer one before an older one', () => {
  const d = seedData()
  const s = d.suppliers.find(x => d.bills.filter(b => b.supplierId === x.id && !b.hold && billBalance(b) > 10).length >= 2)!
  const open = d.bills.filter(b => b.supplierId === s.id && !b.hold && billBalance(b) > 10).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const last = open[open.length - 1], first = open[0], bl = billBalance(last), bf = billBalance(first)
  const pay = paySupplier(d, { supplierId: s.id, amount: 7, bankAccount: ACC.bank, billIds: [last.id], allocations: [{ id: last.id, amount: 7 }] })
  assert.deepEqual(pay.allocations, [{ docId: last.id, amount: 7 }])
  assert.equal(Math.round(billBalance(last) * 100) / 100, Math.round((bl - 7) * 100) / 100)
  assert.equal(billBalance(first), bf)
  assert.throws(() => paySupplier(d, { supplierId: s.id, amount: 7, bankAccount: ACC.bank, allocations: [{ id: first.id, amount: 7 }, { id: first.id, amount: 0 }] }), /listed twice/)
})
