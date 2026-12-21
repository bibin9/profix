/* Stationery checklist 8.4 and 8.5 (21 Dec): Daily Sales & Collection and Pending Deliveries. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { createSO, deliverSO } from '../src/lib/engine'
import { receiveCustomer } from '../src/lib/accounting'
import { dailySales, pendingDeliveries } from '../src/lib/dailysales'
import { salesmenOf } from '../src/lib/trade'
import { addDays, today } from '../src/lib/util'

const T = today()

test('daily sales: cash and credit apart, collections by salesman and account, other days and opening balances left out', () => {
  const d = seedData()
  const sm = salesmenOf(d)
  const cashSo = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, price: 40 }], date: T, salesmanId: sm[0].id })
  const cash = deliverSO(d, cashSo.id, T); cash.saleType = 'cash'
  const creditSo = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, price: 40 }], date: T, salesmanId: sm[1].id })
  const credit = deliverSO(d, creditSo.id, T); credit.saleType = 'credit'
  const oldSo = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3, price: 40 }], date: addDays(T, -3), salesmanId: sm[1].id })
  const old = deliverSO(d, oldSo.id, addDays(T, -3))
  receiveCustomer(d, cash.id, cash.total, '1110', T)          // paid in cash today
  receiveCustomer(d, old.id, 50, '1120', T)                    // part of an older invoice collected today
  receiveCustomer(d, credit.id, 10, '1120', addDays(T, -1))    // another day: not in today's figures

  const r = dailySales(d, { from: T, to: T, branch: 'all' })
  const ids = r.invoices.map(i => i.id)
  assert.ok(ids.includes(cash.id) && ids.includes(credit.id) && !ids.includes(old.id), 'only today\'s invoices')
  const mine = r.invoices.filter(i => i.id === cash.id || i.id === credit.id)
  assert.equal(mine.find(i => i.id === cash.id)!.saleType, 'cash'); assert.equal(mine.find(i => i.id === cash.id)!.due, 0)
  assert.equal(mine.find(i => i.id === credit.id)!.saleType, 'credit')
  const ours = r.receipts.filter(x => x.invoices.includes(cash.no) || x.invoices.includes(old.no))
  assert.equal(ours.length, 2)
  assert.equal(ours.reduce((t, x) => t + x.amount, 0), Math.round((cash.total + 50) * 100) / 100)
  assert.ok(!r.receipts.some(x => x.invoices.includes(credit.no)), 'yesterday\'s receipt is left out')
  // the older invoice's money counts for its salesman on the day it came in
  const s1 = r.bySalesman.find(x => x.salesmanId === sm[1].id)!
  assert.ok(s1.collected >= 50 && s1.credit >= credit.total)
  const s0 = r.bySalesman.find(x => x.salesmanId === sm[0].id)!
  assert.ok(s0.cash >= cash.total && s0.collected >= cash.total)
  // by account: cash went to 1110, the part payment to 1120
  assert.ok(r.byAccount.find(a => a.account === '1110')!.amount >= cash.total)
  assert.ok(r.byAccount.find(a => a.account === '1120')!.amount >= 50)
  assert.equal(r.totals.sales, Math.round(r.invoices.reduce((t, i) => t + i.total, 0) * 100) / 100)

  // a salesperson sees only their own sales and the money against them
  const own = dailySales(d, { from: T, to: T, branch: 'all', mineOnly: true, userId: sm[0].id })
  assert.ok(own.invoices.every(i => i.salesmanId === sm[0].id) && own.invoices.some(i => i.id === cash.id))
  assert.ok(!own.receipts.some(x => x.invoices.includes(old.no)), 'another salesman\'s collection is not shown')
  assert.ok(own.bySalesman.every(x => x.salesmanId === sm[0].id))

  // another branch: none of these Dubai sales
  const other = d.branches.find(b => b.id !== cash.branchId)!
  assert.ok(!dailySales(d, { from: T, to: T, branch: other.id }).invoices.some(i => i.id === cash.id))
  // an opening-balance invoice is not a sale of the day
  cash.opening = true
  assert.ok(!dailySales(d, { from: T, to: T, branch: 'all' }).invoices.some(i => i.id === cash.id))
})

test('pending deliveries: open lines only, with stock on hand deciding ready, part or waiting', () => {
  const d = seedData()
  const so = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, price: 40 }, { sku: 'CBL-25', qty: 4, price: 200 }], date: addDays(T, -4) })
  const done = createSO(d, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, price: 40 }], date: T })
  deliverSO(d, done.id, T)
  const stock: Record<string, number> = { 'LED-12': 10, 'CBL-25': 2 }
  const rows = pendingDeliveries(d, sku => stock[sku] ?? 0, { branch: 'all', asOf: T })
  const mine = rows.filter(r => r.soId === so.id)
  assert.equal(mine.length, 2)
  const led = mine.find(r => r.sku === 'LED-12')!, cbl = mine.find(r => r.sku === 'CBL-25')!
  assert.equal(led.toDeliver, 5); assert.equal(led.state, 'ready'); assert.equal(led.ageDays, 4); assert.equal(led.value, 200)
  assert.equal(cbl.state, 'part')
  assert.ok(!rows.some(r => r.soId === done.id), 'a delivered order is not pending')
  assert.equal(pendingDeliveries(d, () => 0, { branch: 'all', asOf: T }).find(r => r.soId === so.id)!.state, 'waiting')
  // a branch the user may not see, or another branch picked, hides the order
  const dxb = d.warehouses.find(w => w.id === 'WH-DXB-MAIN')!.branchId!
  const other = d.branches.find(b => b.id !== dxb)!.id
  assert.ok(!pendingDeliveries(d, () => 1, { branch: other, asOf: T }).some(r => r.soId === so.id))
  assert.ok(!pendingDeliveries(d, () => 1, { branch: 'all', asOf: T, branchesAllowed: [other] }).some(r => r.soId === so.id))
  // on credit hold
  so.status = 'On credit hold'
  assert.equal(pendingDeliveries(d, () => 99, { branch: 'all', asOf: T }).find(r => r.soId === so.id)!.state, 'hold')
  so.status = 'Cancelled'
  assert.ok(!pendingDeliveries(d, () => 99, { branch: 'all', asOf: T }).some(r => r.soId === so.id))
})
