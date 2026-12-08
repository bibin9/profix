import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { createSO, deliverSO, receivePO, dispatchTransfer, receiveTransfer, balance } from '../src/lib/engine'
import { backOrderRows, raiseBackOrderPO, requestBackOrderTransfer, setBackOrderExpected, orderAllocation, backOrderedByLocation } from '../src/lib/backorders'
import { today, addDays } from '../src/lib/util'

/* Back orders in the demo (worked out from the books): open orders share out each warehouse's stock, oldest first, and
   a line's own purchase order or transfer gives it first claim on what arrives. */
const SHJ = 'WH-SHJ', MAIN = 'WH-DXB-MAIN'
const so = (d: ReturnType<typeof seedData>, qty: number, wh = SHJ, date?: string) => createSO(d, { customerId: 'c1', wh, lines: [{ sku: 'LED-12', qty, price: 38 }], ...(date ? { date } : {}) })

test('the seed has no back orders; an order larger than the stock is held in part and back-ordered for the rest', () => {
  const d = seedData()
  assert.deepEqual(backOrderRows(d), [])
  const a = so(d, 10, SHJ, addDays(today(), -2))
  assert.deepEqual(orderAllocation(d, a).map(x => [x.sku, x.allocated, x.backOrdered]), [['LED-12', 6, 4]])
  const b = so(d, 5, SHJ, addDays(today(), -1))
  const rows = backOrderRows(d)
  assert.deepEqual(rows.map(r => [r.soNo, r.allocated, r.backOrdered]), [[a.no, 6, 4], [b.no, 0, 5]])
  assert.ok(rows[0].elsewhere.some(e => e.wh === MAIN && e.free === 84))
  assert.equal(backOrderedByLocation(d).get(`LED-12|${SHJ}`), 9)
})

test('a PO raised for the later order gives it the goods first; a second PO for the same line is refused', () => {
  const d = seedData()
  const a = so(d, 10, SHJ, addDays(today(), -2)), b = so(d, 5, SHJ, addDays(today(), -1))
  const po = raiseBackOrderPO(d, b.id, 'LED-12', { supplierId: 's1', cost: 22, expected: addDays(today(), 5) })
  assert.equal(po.wh, SHJ); assert.equal(po.lines[0].qty, 5)
  assert.throws(() => raiseBackOrderPO(d, b.id, 'LED-12', { supplierId: 's1', cost: 22 }), /already being sourced/)
  assert.equal(backOrderRows(d).find(r => r.soId === b.id)!.source?.no, po.no)
  receivePO(d, po.id, [{ sku: 'LED-12', qty: 5 }])
  assert.deepEqual(orderAllocation(d, b).map(x => [x.allocated, x.backOrdered]), [[5, 0]])
  assert.deepEqual(orderAllocation(d, a).map(x => [x.allocated, x.backOrdered]), [[6, 4]])
})

test('a transfer takes only what the other warehouse has free; once received, the older order is complete', () => {
  const d = seedData()
  const a = so(d, 10, SHJ, addDays(today(), -2))
  assert.throws(() => requestBackOrderTransfer(d, a.id, 'LED-12', { fromWh: SHJ }), /no free/)
  const t = requestBackOrderTransfer(d, a.id, 'LED-12', { fromWh: MAIN })
  assert.equal(t.lines[0].qty, 4); assert.equal(t.status, 'Draft')
  dispatchTransfer(d, t.id)
  assert.equal(backOrderRows(d)[0].backOrdered, 4, 'still waiting while in transit')
  receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 4 }])
  assert.deepEqual(backOrderRows(d), [])
  assert.equal(balance(d, 'LED-12', MAIN), 80)
})

test('the expected date cannot be in the past; delivering what is held leaves the rest waiting; cancelled lines leave the list', () => {
  const d = seedData()
  const a = so(d, 10, SHJ)
  assert.throws(() => setBackOrderExpected(d, a.id, 'LED-12', '2020-01-01', today()), /past/)
  setBackOrderExpected(d, a.id, 'LED-12', addDays(today(), 3), today())
  assert.equal(backOrderRows(d)[0].source?.expected, addDays(today(), 3))
  deliverSO(d, a.id, today(), [{ sku: 'LED-12', qty: 6 }])
  assert.deepEqual(backOrderRows(d).map(r => [r.allocated, r.backOrdered]), [[0, 4]])
  d.salesOrders.find(x => x.id === a.id)!.status = 'Cancelled'
  assert.deepEqual(backOrderRows(d), [])
})
