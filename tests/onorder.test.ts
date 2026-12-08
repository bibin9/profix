import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, createTransfer, receivePO, key } from '../src/lib/engine'
import { createPOWithApproval } from '../src/lib/approvals'
import { createMR, mrPlan } from '../src/lib/buying'
import { addDays, today } from '../src/lib/util'
import { buyCheck, hasWarning, onOrderQty, openPOLines, stockElsewhere } from '../src/lib/onorder'

/* Stock already on order, and stock free in another warehouse, before a purchase order is issued (demo data). */
const buyer = (d: ReturnType<typeof seedData>, roleId: string) => d.users.find(u => u.roleId === roleId)!

test('a second order for the same item: the first one, raised by another user, is listed with what is still to come', () => {
  const d = seedData()
  const before = onOrderQty(d, 'MCB-32', 'WH-SHJ')
  const po = createPOWithApproval(d, { supplierId: d.suppliers[0].id, wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 25, cost: 5 }] }, buyer(d, 'owner').id)
  assert.equal(onOrderQty(d, 'MCB-32', 'WH-SHJ'), before + 25)
  const c = buyCheck(buildIndex(d), 'MCB-32', 'WH-SHJ')
  const row = c.openPOs.find(o => o.no === po.no)!
  assert.equal(row.toCome, 25)
  assert.equal(row.raisedBy, buyer(d, 'owner').name)
  assert.ok(hasWarning(c))
})

test('partial receipt counts only what is still to come; a fully received order is no longer on order', () => {
  const d = seedData()
  const base = onOrderQty(d, 'SWT-1G', 'WH-DXB-MAIN')
  const po = createPOWithApproval(d, { supplierId: d.suppliers[0].id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: 10, cost: 2 }] }, buyer(d, 'owner').id)
  receivePO(d, po.id, [{ sku: 'SWT-1G', qty: 4 }])
  assert.equal(openPOLines(d, 'SWT-1G', 'WH-DXB-MAIN').find(o => o.poId === po.id)!.toCome, 6)
  assert.equal(onOrderQty(d, 'SWT-1G', 'WH-DXB-MAIN'), base + 6)
  receivePO(d, po.id, [{ sku: 'SWT-1G', qty: 6 }])
  assert.equal(openPOLines(d, 'SWT-1G').some(o => o.poId === po.id), false)
  // a cancelled order (server mode) is never on order
  const p2 = createPOWithApproval(d, { supplierId: d.suppliers[0].id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'SWT-1G', qty: 3, cost: 2 }] }, buyer(d, 'owner').id)
  p2.cancelled = true
  assert.equal(onOrderQty(d, 'SWT-1G', 'WH-DXB-MAIN'), base)
})

test('stock elsewhere: other warehouses with stock free after reservations and draft transfers out; the part above reorder level is spare', () => {
  const d = seedData()
  let idx = buildIndex(d)
  const it = idx.items.get('LED-12')!
  const dxb = stockElsewhere(idx, 'LED-12', 'WH-SHJ').find(s => s.wh === 'WH-DXB-MAIN')!
  const free = (idx.balance.get(key('LED-12', 'WH-DXB-MAIN')) ?? 0) - (idx.reserved.get(key('LED-12', 'WH-DXB-MAIN')) ?? 0)
  assert.equal(dxb.available, free)
  assert.equal(dxb.spare, Math.max(0, Math.floor(free - it.reorderLevel)))
  assert.equal(stockElsewhere(idx, 'LED-12', 'WH-SHJ').some(s => s.wh === 'WH-SHJ'), false)
  createTransfer(d, { fromWh: 'WH-DXB-MAIN', toWh: 'WH-AUH-MUS', lines: [{ sku: 'LED-12', qty: 5 }] })
  idx = buildIndex(d)
  assert.equal(stockElsewhere(idx, 'LED-12', 'WH-SHJ').find(s => s.wh === 'WH-DXB-MAIN')!.available, free - 5)
})

test('an item nobody holds and nobody has ordered: no warning', () => {
  const d = seedData()
  d.items.push({ ...d.items[0], sku: 'NEW-DIMMER', name: 'Rotary dimmer', barcode: '' })
  assert.equal(hasWarning(buyCheck(buildIndex(d), 'NEW-DIMMER', 'WH-DXB-MAIN')), false)
})

test('material request plan shows what is already on order for the requesting warehouse; transfer and buy are worked out as before', () => {
  const d = seedData()
  const po = createPOWithApproval(d, { supplierId: d.suppliers[0].id, wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 15, cost: 5 }] }, buyer(d, 'owner').id)
  const mr = createMR(d, { wh: 'WH-SHJ', neededBy: addDays(today(), 3), purpose: 'Site stock', lines: [{ sku: 'MCB-32', qty: 40 }] }, buyer(d, 'warehouse').id)
  const p = mrPlan(d, mr).find(x => x.sku === 'MCB-32')!
  assert.ok(p.onOrderPOs.includes(po.no))
  assert.equal(p.onOrder, onOrderQty(d, 'MCB-32', 'WH-SHJ'))
  assert.equal(p.transfer + p.buy, p.need)
})
