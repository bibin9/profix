import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, lowStock, stockAsOf, avgCostAsOf, key, whInScope } from '../src/lib/engine'
import { inventory } from '../src/lib/metrics'
import { round2, today } from '../src/lib/util'
import { stockByBranch } from '../src/reports/charts/stockBranch'

/* Items chart: stock by branch, with the items below reorder level marked (four charts, 12 Dec). */
const T = today()
const idx = buildIndex(seedData())
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))
const branches = idx.data.branches.map(b => b.id)

/* ---------- 4. stock by branch ---------- */
test('stock by branch: the value of all branches equals the inventory value at average cost', () => {
  const rows = stockByBranch(idx, T, { branch: 'all', branches: 'all' }, null)
  assert.ok(rows.length >= 1)
  assert.ok(Math.abs(sum(rows.map(r => r.value)) - inventory(idx, T, 'all').value) < 0.05)
  for (const r of rows) {
    assert.ok(r.lowValue <= r.value + 0.01)
    assert.ok(r.okItems <= r.items)
    assert.equal(r.available, round2(r.qty - r.reserved))
  }
})

test('stock by branch: below reorder level is exactly the low-stock list for the branch warehouses', () => {
  const rows = stockByBranch(idx, T, { branch: 'all', branches: 'all' }, null)
  const low = lowStock(idx, new Set(idx.data.warehouses.map(w => w.id)))
  for (const r of rows) {
    const whs = new Set(idx.data.warehouses.filter(w => w.branchId === r.branchId).map(w => w.id))
    const here = low.filter(l => whs.has(l.wh))
    assert.equal(r.lowItems, new Set(here.map(l => l.sku)).size, r.name)
    assert.deepEqual(r.lowWhs, [...new Set(here.map(l => idx.whs.get(l.wh)!.name))].sort(), r.name)
  }
  assert.ok(rows.some(r => r.lowItems > 0), 'the sample books have low stock')
})

test('stock by branch: one item adds up to its stock in every warehouse, and is marked where it is low', () => {
  const lowRow = lowStock(idx, new Set(idx.data.warehouses.map(w => w.id)))[0]
  const sku = lowRow.sku
  const rows = stockByBranch(idx, T, { branch: 'all', branches: 'all' }, sku)
  const st = stockAsOf(idx, T)
  assert.equal(sum(rows.map(r => r.qty)), round2(idx.data.warehouses.reduce((s, w) => s + (st.get(key(sku, w.id)) ?? 0), 0)))
  const lowBranch = idx.whs.get(lowRow.wh)!.branchId
  assert.ok(rows.find(r => r.branchId === lowBranch)!.lowItems === 1)
  for (const r of rows) {
    assert.ok(r.lowItems <= 1)
    assert.ok(Math.abs(r.value - r.qty * avgCostAsOf(idx, sku, T)) < 0.05)
  }
})

test('stock by branch: the branch in the top bar and the branches the user may see limit the bars', () => {
  const b = branches[0]
  const one = stockByBranch(idx, T, { branch: b, branches: 'all' }, null)
  assert.deepEqual(one.map(r => r.branchId), whInScope(idx, b, 'all').length ? [b] : [])
  assert.deepEqual(stockByBranch(idx, T, { branch: 'all', branches: [] }, null), [])
  assert.deepEqual(stockByBranch(idx, T, { branch: 'all', branches: [b] }, null).map(r => r.branchId), one.map(r => r.branchId))
})

