import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { createSO, deliverSO } from '../src/lib/engine'
import { receiveCustomer } from '../src/lib/accounting'
import { cashCollection, cashCollectDays, isCashSale, setCashCollectDays } from '../src/lib/cashcollect'
import { salesmenOf } from '../src/lib/trade'
import { addDays, today } from '../src/lib/util'

const T = today()
/** A cash sale invoiced on a date, as the New sales invoice screen does when Cash sale is chosen. */
function cashSale(d: ReturnType<typeof seedData>, date: string, salesmanId?: string, qty = 2) {
  const so = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty, price: 40 }], date, salesmanId })
  const inv = deliverSO(d, so.id, date)
  inv.saleType = 'cash'; inv.dueDate = inv.date
  return inv
}

test('cash sales collection: on time, late, open and overdue, with days taken and the salesman summary', () => {
  const d = seedData()
  const sm = salesmenOf(d)
  assert.ok(sm.length >= 2)
  assert.equal(cashCollectDays(d), 1)
  const paidSameDay = cashSale(d, addDays(T, -12), sm[0].id)
  receiveCustomer(d, paidSameDay.id, paidSameDay.total, '1120', paidSameDay.date)
  const paidLate = cashSale(d, addDays(T, -20), sm[0].id)
  receiveCustomer(d, paidLate.id, 30, '1120', addDays(T, -18))
  receiveCustomer(d, paidLate.id, paidLate.total - 30, '1120', addDays(T, -13)) // fully paid 7 days after the sale
  const unpaidOld = cashSale(d, addDays(T, -10), sm[1].id)
  const unpaidToday = cashSale(d, T, sm[1].id)
  const credit = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, price: 40 }], date: addDays(T, -5) })
  const creditInv = deliverSO(d, credit.id, addDays(T, -5))

  const r = cashCollection(d, { from: addDays(T, -30), to: T, asOf: T })
  const by = new Map(r.rows.map(x => [x.invoiceId, x]))
  assert.equal(by.get(paidSameDay.id)!.status, 'collected'); assert.equal(by.get(paidSameDay.id)!.daysToCollect, 0)
  assert.equal(by.get(paidLate.id)!.status, 'collected_late'); assert.equal(by.get(paidLate.id)!.daysToCollect, 7); assert.equal(by.get(paidLate.id)!.settledOn, addDays(T, -13))
  assert.equal(by.get(unpaidOld.id)!.status, 'overdue'); assert.equal(by.get(unpaidOld.id)!.daysOpen, 10); assert.equal(Number(by.get(unpaidOld.id)!.outstanding), unpaidOld.total)
  assert.equal(by.get(unpaidToday.id)!.status, 'open')
  assert.ok(!by.has(creditInv.id), 'a credit sale is not a cash sale')
  assert.equal(isCashSale(d, creditInv), false)

  const s0 = r.salesmen.find(s => s.salesmanId === sm[0].id)!, s1 = r.salesmen.find(s => s.salesmanId === sm[1].id)!
  const rows0 = r.rows.filter(x => x.salesmanId === sm[0].id), settled0 = rows0.filter(x => x.daysToCollect != null)
  assert.equal(s0.cashSales, rows0.length); assert.equal(s0.collectedOnTime, rows0.filter(x => x.status === 'collected').length); assert.ok(s0.collectedOnTime >= 1)
  assert.equal(s0.collectedLate, 1); assert.equal(s0.overdue, 0)
  assert.equal(s0.avgDaysToCollect, (settled0.reduce((t, x) => t + x.daysToCollect!, 0) / settled0.length).toFixed(1))
  assert.equal(s1.overdue, 1); assert.equal(Number(s1.overdueAmount), unpaidOld.total)
  assert.ok(r.salesmen.indexOf(s1) < r.salesmen.indexOf(s0), 'the salesman with unpaid cash sales comes first')

  // more allowed days: the 7-day collection is on time, the 10-day unpaid one still overdue
  setCashCollectDays(d, 8)
  const r8 = cashCollection(d, { from: addDays(T, -30), to: T, asOf: T })
  assert.equal(r8.allowedDays, 8)
  assert.equal(r8.rows.find(x => x.invoiceId === paidLate.id)!.status, 'collected')
  assert.equal(r8.rows.find(x => x.invoiceId === unpaidOld.id)!.status, 'overdue')
  assert.throws(() => setCashCollectDays(d, 31)); assert.throws(() => setCashCollectDays(d, 1.5))

  // dates and salesman narrow it
  assert.ok(cashCollection(d, { from: addDays(T, -11), to: T, asOf: T }).rows.every(x => x.date >= addDays(T, -11)))
  assert.ok(cashCollection(d, { salesmanId: sm[1].id, asOf: T }).rows.every(x => x.salesmanId === sm[1].id))
})

test('cash sales collection: a salesperson sees only their own sales; the seeded counter sales paid on the day count as collected on time', () => {
  const d = seedData()
  const sm = salesmenOf(d).filter(s => s.email)
  assert.ok(sm.length >= 1)
  const mine = cashSale(d, addDays(T, -4), sm[0].id)
  const other = cashSale(d, addDays(T, -4), salesmenOf(d).find(s => s.id !== sm[0].id)!.id)
  const user = { ...d.users[0], email: sm[0].email.toUpperCase(), branches: 'all' as const }
  const own = cashCollection(d, { asOf: T, user, mineOnly: true })
  assert.ok(own.rows.some(x => x.invoiceId === mine.id)); assert.ok(!own.rows.some(x => x.invoiceId === other.id))
  assert.equal(cashCollection(d, { asOf: T, user: { ...user, email: 'nobody@example.com' }, mineOnly: true }).rows.length, 0)
  // sales from before the choice existed: paid in full in cash on the day
  const seeded = cashCollection(seedData(), { asOf: T }).rows
  assert.ok(seeded.length > 0)
  assert.ok(seeded.every(x => x.status === 'collected' && x.daysToCollect === 0))
})
