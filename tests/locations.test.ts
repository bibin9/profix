import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { addBranch, addWarehouse, balance, createPO, createSO, createTransfer, dispatchTransfer, receivePO, receiveTransfer, PostingError } from '../src/lib/engine'
import { createMR } from '../src/lib/buying'
import {
  branchBlockers, branchNeverUsed, deactivateBranch, deactivateWarehouse, deleteBranch, deleteWarehouse, isLiveWarehouse,
  liveBranches, liveWarehouses, reactivateBranch, reactivateWarehouse, warehouseBlockers, warehouseNeverUsed,
} from '../src/lib/locations'

const MAIN = 'WH-DXB-MAIN', SHJ = 'WH-SHJ', OWNER = 'u1'
const sup = (d: ReturnType<typeof seedData>) => d.suppliers.find(s => !s.internal)!.id
const throwsMsg = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: unknown) => e instanceof PostingError && re.test(e.message))

test('a warehouse holding stock cannot be deactivated or deleted', () => {
  const d = seedData()
  assert.ok(balance(d, 'LED-12', SHJ) > 0)
  assert.ok(warehouseBlockers(d, SHJ).some(b => /Stock on hand/.test(b.label)))
  throwsMsg(() => deactivateWarehouse(d, SHJ, OWNER), /can't be deactivated yet/)
  assert.equal(warehouseNeverUsed(d, SHJ), false)
  throwsMsg(() => deleteWarehouse(d, SHJ, OWNER), /has been used/)
  assert.ok(d.warehouses.some(w => w.id === SHJ))
})

test('a new, never used warehouse can be deactivated, reactivated and deleted', () => {
  const d = seedData()
  const w = addWarehouse(d, { code: 'DXB-SPARE', name: 'Dubai Spare Store', branchId: 'BR-DXB' })
  assert.deepEqual(warehouseBlockers(d, w.id), [])
  assert.equal(warehouseNeverUsed(d, w.id), true)
  deactivateWarehouse(d, w.id, OWNER)
  assert.equal(isLiveWarehouse(d, w.id), false)
  assert.ok(!liveWarehouses(d).some(x => x.id === w.id), 'not offered on new documents')
  assert.ok(liveWarehouses(d, w.id).some(x => x.id === w.id), 'kept when already chosen')
  throwsMsg(() => createPO(d, { supplierId: sup(d), wh: w.id, lines: [{ sku: 'LED-12', qty: 5, cost: 10 }] }), /inactive/)
  throwsMsg(() => createTransfer(d, { fromWh: MAIN, toWh: w.id, lines: [{ sku: 'LED-12', qty: 1 }] }), /inactive/)
  throwsMsg(() => createMR(d, { wh: w.id, neededBy: '2030-01-01', purpose: 'x', lines: [{ sku: 'LED-12', qty: 1 }] }, OWNER), /inactive/)
  reactivateWarehouse(d, w.id, OWNER)
  assert.equal(isLiveWarehouse(d, w.id), true)
  deleteWarehouse(d, w.id, OWNER)
  assert.ok(!d.warehouses.some(x => x.id === w.id))
  assert.ok(d.audit.some(a => a.action === 'Deleted warehouse' && a.docNo === 'DXB-SPARE'))
})

test('open documents block deactivation until they are finished; a used warehouse is never deletable', () => {
  const d = seedData()
  const w = addWarehouse(d, { code: 'DXB-OVF', name: 'Dubai Overflow', branchId: 'BR-DXB' })
  // partial receipt: PO still open
  const po = createPO(d, { supplierId: sup(d), wh: w.id, lines: [{ sku: 'LED-12', qty: 10, cost: 10 }] })
  if (po.status === 'Awaiting approval') po.status = 'Open'
  receivePO(d, po.id, [{ sku: 'LED-12', qty: 4 }])
  let bs = warehouseBlockers(d, w.id)
  assert.ok(bs.some(b => b.label.includes(po.no) && b.open?.kind === 'po'))
  assert.ok(bs.some(b => /Stock on hand: 4 × LED-12/.test(b.label)))
  receivePO(d, po.id, [{ sku: 'LED-12', qty: 6 }])
  // move all stock out: transfer in transit still blocks
  const t = createTransfer(d, { fromWh: w.id, toWh: MAIN, lines: [{ sku: 'LED-12', qty: 10 }] })
  dispatchTransfer(d, t.id)
  bs = warehouseBlockers(d, w.id)
  assert.deepEqual(bs.map(b => b.open?.kind), ['transfer'])
  receiveTransfer(d, t.id, [{ sku: 'LED-12', qty: 10 }])
  assert.deepEqual(warehouseBlockers(d, w.id), [])
  assert.equal(warehouseNeverUsed(d, w.id), false)
  throwsMsg(() => deleteWarehouse(d, w.id, OWNER), /Deactivate it instead/)
  deactivateWarehouse(d, w.id, OWNER)
  assert.equal(d.warehouses.find(x => x.id === w.id)!.inactive, true)
  // history stays: the movements still name it
  assert.ok(d.movements.some(m => m.wh === w.id))
})

test('an open sales order blocks deactivation', () => {
  const d = seedData()
  const so = createSO(d, { customerId: d.customers[0].id, wh: MAIN, lines: [{ sku: 'LED-12', qty: 1, price: 50 }] })
  assert.ok(warehouseBlockers(d, MAIN).some(b => b.open?.kind === 'so' && b.label.includes(so.no)))
})

test('branch: blocked by active warehouses, users and employees; warehouses in an inactive branch are not offered', () => {
  const d = seedData()
  const b = addBranch(d, { code: 'RAK', name: 'Ras Al Khaimah', city: 'RAK' })
  const w = addWarehouse(d, { code: 'RAK-1', name: 'RAK Store', branchId: b.id })
  assert.ok(branchBlockers(d, b.id).some(x => /RAK Store is still active/.test(x.label)))
  throwsMsg(() => deleteBranch(d, b.id, OWNER), /has been used/)
  deactivateWarehouse(d, w.id, OWNER)
  d.users.push({ id: 'u9', name: 'Rak Clerk', email: 'r@x.example', roleId: 'warehouse', branches: [b.id], active: true })
  assert.ok(branchBlockers(d, b.id).some(x => /Rak Clerk works only in this branch/.test(x.label)))
  d.users.find(u => u.id === 'u9')!.branches = [b.id, 'BR-DXB']
  deactivateBranch(d, b.id, OWNER)
  assert.ok(!liveBranches(d).some(x => x.id === b.id))
  throwsMsg(() => reactivateWarehouse(d, w.id, OWNER), /Reactivate the branch first/)
  reactivateBranch(d, b.id, OWNER)
  reactivateWarehouse(d, w.id, OWNER)
  assert.equal(isLiveWarehouse(d, w.id), true)
})

test('a seeded branch with a user only on it is blocked; never-used branch can be deleted; last branch is kept', () => {
  const d = seedData()
  // Yousuf (warehouse) works only in Sharjah
  assert.ok(branchBlockers(d, 'BR-SHJ').some(x => /Yousuf Rahman/.test(x.label)))
  const b = addBranch(d, { code: 'FUJ', name: 'Fujairah', city: 'Fujairah' })
  assert.equal(branchNeverUsed(d, b.id), true)
  deleteBranch(d, b.id, OWNER)
  assert.ok(!d.branches.some(x => x.id === b.id))
  const one = seedData()
  one.branches = [one.branches[0]]
  throwsMsg(() => deactivateBranch(one, one.branches[0].id, OWNER), /only active branch/)
})
