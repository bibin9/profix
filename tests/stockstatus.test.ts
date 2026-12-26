import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, createPO, createSO, createTransfer, dispatchTransfer, receivePO, receiveTransfer, key, lowStock, transitLines, stockTotal } from '../src/lib/engine'
import { backOrderRows, backOrderedByLocation } from '../src/lib/backorders'
import { onOrderQty } from '../src/lib/onorder'
import { lineStockBadges, stockStatus } from '../src/lib/stockstatus'
import { reportById } from '../src/reports/defs'
import { runSpec } from '../src/reports/reportBuilder'
import { stockByBranch } from '../src/reports/charts/stockBranch'
import { defaultFilters } from '../src/lib/store'
import { addDays, today } from '../src/lib/util'

/* BRD v1.3, BR-89 and BR-94: the six stock figures per item and warehouse agree with the screens they come from (Low
   Stock, Back Orders, In Transit), add up to their documents, and never show a negative Available. */
const SHJ = 'WH-SHJ', MAIN = 'WH-DXB-MAIN', SKU = 'LED-12'
const so = (d: ReturnType<typeof seedData>, qty: number, wh = SHJ, date?: string) => createSO(d, { customerId: 'c1', wh, lines: [{ sku: SKU, qty, price: 38 }], ...(date ? { date } : {}) })

/** Two warehouses for one test item: zero, part and reserved-elsewhere stock, a transfer on the road, a PO part received. */
function scenario() {
  const d = seedData()
  // Sharjah has 6: an order for 10 holds 6 and back-orders 4; a later order for 5 holds nothing
  const a = so(d, 10, SHJ, addDays(today(), -2)), b = so(d, 5, SHJ, addDays(today(), -1))
  // Dubai: an order holds 20 of its stock
  const c = so(d, 20, MAIN, addDays(today(), -1))
  // 7 on the road from Dubai to Sharjah
  const t = createTransfer(d, { fromWh: MAIN, toWh: SHJ, lines: [{ sku: SKU, qty: 7 }] }); dispatchTransfer(d, t.id)
  // a PO for 12 to Sharjah, 5 received (the 5 go to the waiting orders first)
  const po = createPO(d, { supplierId: 's1', wh: SHJ, lines: [{ sku: SKU, qty: 12, cost: 22 }], expected: addDays(today(), 6) })
  po.status = 'Open'
  receivePO(d, po.id, [{ sku: SKU, qty: 5 }])
  return { d, a, b, c, t, po }
}

test('each column equals the sum of its source documents, and totals equal the sum of the rows', () => {
  const { d, t, po } = scenario()
  const idx = buildIndex(d)
  const ss = stockStatus(idx)
  const s = ss.get(key(SKU, SHJ))!
  for (const f of ['committed', 'backOrder', 'inTransit', 'onOrder'] as const)
    assert.equal(s.docs[f].reduce((x, y) => x + y.qty, 0), s[f], f)
  assert.equal(s.onHand, 11)
  // client, 26 Dec: committed is all that is sold and not delivered (10 + 5), back order the part stock does not cover
  assert.equal(s.committed, 15)
  assert.equal(s.available, 0)
  assert.equal(s.backOrder, 4)
  assert.equal(s.inTransit, 7); assert.equal(s.docs.inTransit[0].no, t.no)
  assert.equal(s.onOrder, 7); assert.equal(s.docs.onOrder[0].no, po.no); assert.equal(s.docs.onOrder[0].expected, addDays(today(), 6))
  const m = ss.get(key(SKU, MAIN))!
  assert.equal(m.committed, 20); assert.equal(m.backOrder, 0); assert.equal(m.available, m.onHand - 20)
  // the report: one row per warehouse, the item's totals are the sum of its rows
  const rep = reportById('stock-status')!
  assert.equal(rep.defaultGroupBy, 'sku')
  const rows = rep.build({ idx, f: { ...defaultFilters(), branch: 'all', warehouse: 'all', sku: SKU }, open: () => {} }).rows
  for (const k of ['onHand', 'committed', 'available', 'backOrder', 'inTransit', 'onOrder'])
    assert.equal(rows.reduce((x, r) => x + (r[k] as number), 0), [...ss.values()].filter(v => v.sku === SKU && rows.some(r => r._wh === v.wh)).reduce((x, v) => x + (v as unknown as Record<string, number>)[k], 0), k)
  assert.ok(rows.some(r => r._wh === SHJ) && rows.some(r => r._wh === MAIN))
})

test('the figures match the Low Stock, Back Orders and In Transit screens', () => {
  const { d } = scenario()
  const idx = buildIndex(d)
  const ss = stockStatus(idx)
  const bo = backOrderedByLocation(d)
  for (const s of ss.values()) {
    assert.equal(s.backOrder, bo.get(key(s.sku, s.wh)) ?? 0, `back order ${s.sku} ${s.wh}`)
    assert.equal(s.onOrder, onOrderQty(d, s.sku, s.wh), `on order ${s.sku} ${s.wh}`)
    assert.equal(s.inTransit, transitLines(idx, '9999-12-31').filter(l => l.sku === s.sku && l.transfer.toWh === s.wh).reduce((x, l) => x + l.outstanding, 0))
    assert.ok(s.available >= 0)
  }
  // Low Stock lists by this Available less Back order, and shows Available itself, never below 0 (25 Dec)
  for (const l of lowStock(idx, new Set(d.warehouses.map(w => w.id)))) {
    const s = ss.get(key(l.sku, l.wh))
    if (!s) continue
    assert.equal(l.net, s.available - s.backOrder, `${l.sku} ${l.wh}`)
    assert.equal(l.available, s.available, `${l.sku} ${l.wh}`)
    assert.equal(l.onHand, s.onHand)
  }
  assert.equal(backOrderRows(d).reduce((x, r) => x + r.backOrdered, 0), [...ss.values()].reduce((x, s) => x + s.backOrder, 0))
})

test('receiving the transfer moves it from In transit to On hand and fills the back order', () => {
  const { d, t } = scenario()
  receiveTransfer(d, t.id, [{ sku: SKU, qty: 7 }])
  const s = stockStatus(buildIndex(d)).get(key(SKU, SHJ))!
  assert.equal(s.inTransit, 0); assert.equal(s.onHand, 18); assert.equal(s.backOrder, 0); assert.equal(s.committed, 15); assert.equal(s.available, 3)
})

test('services and non-stock items are left out; an awaiting-approval PO counts as on order, as on Low Stock', () => {
  const d = seedData()
  const svc = d.items.find(i => i.kind)
  if (svc) assert.ok(![...stockStatus(buildIndex(d)).values()].some(s => s.sku === svc.sku))
  const po = createPO(d, { supplierId: 's1', wh: SHJ, lines: [{ sku: SKU, qty: 3, cost: 22 }] })
  po.status = 'Awaiting approval'
  assert.equal(stockStatus(buildIndex(d)).get(key(SKU, SHJ))!.onOrder, onOrderQty(d, SKU, SHJ))
})

test('BR-94: an order line shows Available as 0 or more, the short quantity as Backordered, and On order only when short', () => {
  assert.deepEqual(lineStockBadges(-4, 5, { coming: 12, firstExpected: '2026-12-20' }), { available: 0, backordered: 5, onOrder: 12, expected: '2026-12-20' })
  assert.deepEqual(lineStockBadges(3, 5), { available: 3, backordered: 2, onOrder: 0, expected: null })
  assert.deepEqual(lineStockBadges(10, 5, { coming: 12, firstExpected: '2026-12-20' }), { available: 10, backordered: 0, onOrder: 0, expected: null })
  assert.deepEqual(lineStockBadges(0, 0), { available: 0, backordered: 0, onOrder: 0, expected: null })
  assert.deepEqual(lineStockBadges(2.5, 3.25), { available: 2.5, backordered: 0.75, onOrder: 0, expected: null })
})
test('an item total sets free stock in one warehouse against orders in another (client, 26 Dec)', () => {
  assert.deepEqual(stockTotal([{ onHand: 10, committed: 30 }, { onHand: 20, committed: 0 }]), { onHand: 30, committed: 30, available: 0, backOrder: 0 }) // PART1
  assert.deepEqual(stockTotal([{ onHand: 10, committed: 30 }, { onHand: 14, committed: 0 }]), { onHand: 24, committed: 30, available: 0, backOrder: 6 })
  assert.deepEqual(stockTotal([{ onHand: 0.1, committed: 0 }, { onHand: 0.2, committed: 0.3 }]), { onHand: 0.1 + 0.2, committed: 0.3, available: 0, backOrder: 0 })
  assert.deepEqual(stockTotal([]), { onHand: 0, committed: 0, available: 0, backOrder: 0 })
})
test('the report total nets each item on its own: one item never covers another', () => {
  const { d } = scenario(), idx = buildIndex(d)
  const out = reportById('stock-status').build({ idx, f: defaultFilters(), open: () => undefined } as never)
  const total = (k: string, rows = out.rows) => out.cols.find(c => c.key === k)!.totalFn!(rows)
  const mine = out.rows.filter(r => r.sku === SKU), sum = (k: string) => mine.reduce((s, r) => s + r[k], 0)
  assert.equal(total('available', mine), Math.max(0, sum('onHand') - sum('committed'))); assert.equal(total('backOrder', mine), Math.max(0, sum('committed') - sum('onHand')))
  const skus = [...new Set(out.rows.map(r => r.sku))]
  assert.equal(total('available'), skus.reduce((s, k) => s + total('available', out.rows.filter(r => r.sku === k)), 0))
})
test('the report builder\'s Stock balance totals net each item too, in groups, totals and the matrix; warehouse rows stay as they are', () => {
  const d = seedData(); so(d, 10, SHJ) // Sharjah has 6 and sells 10; Dubai has plenty
  const idx = buildIndex(d), cond = [{ field: 'sku', op: '=', value: SKU }]
  const base = { id: 'x', name: 'x', source: 'stock-balance', columns: ['sku', 'warehouse', 'qty', 'reserved', 'available', 'backOrder'], conds: cond, chart: 'none' }
  const out = runSpec(idx, { ...base, groupBy: 'sku' } as never), t = out.totals as Record<string, number>
  const shj = out.rows.find(r => r._id === key(SKU, SHJ))!
  assert.deepEqual([shj.qty, shj.reserved, shj.available, shj.backOrder], [6, 10, 0, 4])
  assert.equal(t.available, t.qty! - t.reserved!); assert.equal(t.backOrder, 0)
  assert.equal(out.groups![0]!.sums.available, t.available)
  const m = runSpec(idx, { ...base, groupBy: '', matrix: { rows: 'sku', cols: 'warehouse', measure: 'available', agg: 'sum' } } as never).matrix!
  assert.equal(m.totals.total, t.available)
})
test('stock by branch, one item: what one Dubai warehouse has free covers what the other owes', () => {
  const d = seedData(), AQZ = 'WH-DXB-AQZ'
  const before = stockByBranch(buildIndex(d), today(), { branch: 'all', branches: 'all' }, SKU).find(b => b.branchId === 'BR-DXB')!
  so(d, 7, AQZ)
  const b = stockByBranch(buildIndex(d), today(), { branch: 'all', branches: 'all' }, SKU).find(x => x.branchId === 'BR-DXB')!
  assert.equal(b.reserved, before.reserved + 7); assert.equal(b.available, Math.max(0, b.qty - b.reserved))
})
