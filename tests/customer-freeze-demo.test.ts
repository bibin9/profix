import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { addParty, createSO, deliverSO } from '../src/lib/engine'
import { setControls } from '../src/lib/trade'
import { bestForItems, supplierOptions } from '../src/lib/ratings'
import { askUnlock, declineUnlock, freezeCustomer, freezeOf, frozen, frozenWhy, unlockCustomer } from '../src/lib/freeze'
import { addDays, today } from '../src/lib/util'

const start = () => {
  const d = seedData()
  const c = addParty(d, 'customers', { name: 'Late Payer Trading', contact: '', phone: '', email: '', city: 'Dubai', trn: '', creditDays: 0, stage: 'Customer' })
  const order = (date = today()) => createSO(d, { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: d.items[0]!.sku, qty: 1, price: d.items[0]!.price }], date })
  const so = order(addDays(today(), -40)); deliverSO(d, so.id, addDays(today(), -40))
  return { d, c, order }
}

test('freeze: after 60 days by default, 0 is off; the company number freezes a late payer, an unlock holds to its day', () => {
  const { d, c, order } = start()
  assert.equal(frozen(d, c.id), false)
  const due = d.invoices.find(i => i.customerId === c.id)!, was = due.dueDate
  due.dueDate = addDays(today(), -59); assert.equal(frozen(d, c.id), false)
  due.dueDate = addDays(today(), -60); assert.equal(frozen(d, c.id), true)
  setControls(d, { freezeAfter: 0 }, 'u1'); assert.equal(frozen(d, c.id), false)
  due.dueDate = was
  setControls(d, { freezeAfter: 41 }, 'u1'); assert.equal(frozen(d, c.id), false)
  setControls(d, { freezeAfter: 40 }, 'u1'); assert.equal(frozen(d, c.id), true)
  assert.match(frozenWhy(freezeOf(d, c.id)), /40 days past its due date/)
  assert.throws(() => order(), /frozen/)
  askUnlock(d, c.id, 'Cheque is on its way', 'u2')
  assert.throws(() => askUnlock(d, c.id, 'Cheque is on its way', 'u2'), /already asked/)
  declineUnlock(d, c.id, 'Wait for the cheque', 'u1'); assert.equal(freezeOf(d, c.id).ask, undefined)
  unlockCustomer(d, c.id, 'Cheque received', addDays(today(), 3), 'u1')
  assert.equal(frozen(d, c.id), false)
  order()
  c.unlocked!.until = addDays(today(), -1)
  assert.equal(frozen(d, c.id), true)
})

test('freeze: a customer number wins over the company one, 0 is never; one frozen by hand stays so until unlocked', () => {
  const { d, c } = start()
  setControls(d, { freezeAfter: 10 }, 'u1')
  c.freezeDays = 0; assert.equal(frozen(d, c.id), false)
  c.freezeDays = 60; assert.equal(frozen(d, c.id), false)
  c.freezeDays = 30; assert.equal(frozen(d, c.id), true)
  c.freezeDays = 0
  assert.throws(() => freezeCustomer(d, c.id, 'no', 'u1'), /at least 5/)
  freezeCustomer(d, c.id, 'Cheque returned', 'u1'); assert.equal(frozen(d, c.id), true)
  unlockCustomer(d, c.id, 'Paid in cash', today(), 'u1'); assert.equal(frozen(d, c.id), false)
})

test('best supplier for several items: the one best for the most of them', () => {
  const d = seedData()
  const skus = d.items.filter(i => supplierOptions(d, i.sku).length).slice(0, 6).map(i => i.sku)
  assert.ok(skus.length > 1)
  assert.equal(bestForItems(d, [skus[0]!])!.supplierId, supplierOptions(d, skus[0]!)[0]!.supplierId)
  const b = bestForItems(d, skus)!, count = (id: string) => skus.filter(s => supplierOptions(d, s)[0]!.supplierId === id).length
  assert.equal(b.items, count(b.supplierId))
  for (const s of d.suppliers) assert.ok(count(s.id) <= b.items)
  assert.equal(bestForItems(d, []), undefined)
})
