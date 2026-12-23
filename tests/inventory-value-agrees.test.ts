import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { seedData } from '../src/lib/seed'
import { avgCostAsOf, buildIndex, key, stockAsOf, stockLineValue, type Index } from '../src/lib/engine'
import { inventory } from '../src/lib/metrics'
import { addDays, round2, today } from '../src/lib/util'
import { reportById } from '../src/reports/defs'
import { inventoryBy, type Scope } from '../src/reports/home/data'
import { stockByBranch } from '../src/reports/charts/stockBranch'
import { compute, normalise, type Widget } from '../src/reports/dash/engine'
import type { Data, Movement, MovementKind } from '../src/lib/types'

/* PFQA-002: the inventory figure, its warehouse and category breakdowns and Stock on Hand & Valuation are one calculation:
 * each item in each warehouse is worth its quantity × the average cost, rounded to the fils once, and totals add those. */
Object.assign(globalThis, { React }) // the report's note under the table is JSX
const T = today()
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))
const scope = (idx: Index, x: Partial<Scope> = {}): Scope => ({ idx, today: T, branch: 'all', warehouse: 'all', branches: 'all', ...x })
/** The total the Stock on Hand & Valuation report shows. */
const report = (idx: Index, asOf = T, branch = 'all', warehouse = 'all') =>
  sum((reportById('stock-valuation')!.build({ idx, f: { asOf, branch, warehouse, category: 'all', brand: 'all', group: 'all', sku: 'all' }, open: () => undefined } as never).rows as { value: number }[]).map(r => r.value))

/** Every place that shows the inventory value, for the whole company and for each branch, warehouse and date. */
function agree(idx: Index, asOf = T) {
  const at = (x: Partial<Scope> = {}) => scope(idx, { today: asOf, ...x })
  const check = (want: number, s: Scope, what: string) => {
    for (const by of ['warehouse', 'category'] as const) {
      const r = inventoryBy(s, by, null, 999)
      assert.equal(r.total, want, `${what}: total by ${by}`)
      assert.equal(sum(r.rows.map(x => x.value)), want, `${what}: the ${by} rows add up`)
    }
  }
  const all = inventory(idx, asOf).value
  assert.equal(all, report(idx, asOf), 'the metric is the report total')
  check(all, at(), 'company')
  assert.equal(sum(idx.data.branches.map(b => inventory(idx, asOf, b.id).value)), all, 'the branches add up')
  for (const b of idx.data.branches) {
    const v = inventory(idx, asOf, b.id).value
    assert.equal(v, report(idx, asOf, b.id), b.name)
    check(v, at({ branch: b.id }), b.name); check(v, at({ branches: [b.id] }), `a user of ${b.name} only`)
    assert.equal(stockByBranch(idx, asOf, { branch: b.id, branches: 'all' }, null)[0]?.value ?? 0, v, `chart: ${b.name}`)
  }
  for (const w of idx.data.warehouses) check(report(idx, asOf, 'all', w.id), at({ warehouse: w.id }), w.name)
  return all
}

/** The sample company with no stock but the given moves (quantities signed as the books keep them). */
const A = 'WH-DXB-MAIN', B = 'WH-SHJ'
function books(moves: [kind: MovementKind, sku: string, wh: string, qty: number, cost?: number, date?: string, doc?: string][], change: (d: Data) => void = () => undefined): Index {
  const d = seedData()
  for (const wh of [A, B]) assert.ok(d.warehouses.some(w => w.id === wh), wh)
  Object.assign(d, { movements: [], transfers: [], salesOrders: [], pos: [], invoices: [], salesReturns: [], purchaseReturns: [], landedCosts: [], costAdjustments: [] })
  d.movements = moves.map(([kind, sku, wh, qty, unitCost, date = T, doc = 'D1'], i): Movement => ({ id: `m${i}`, seq: i + 1, date, sku, wh, qty, kind, docType: kind.startsWith('TRANSFER') ? 'TRF' : 'OPEN', docId: doc, docNo: doc, refNo: doc, ...(unitCost === undefined ? {} : { unitCost }) }))
  change(d)
  return buildIndex(d)
}
const skus = seedData().items.filter(i => !i.kind).map(i => i.sku)

test('the sample company: the metric, both breakdowns, every branch and warehouse, and the valuation report agree to the fils', () => {
  const idx = buildIndex(seedData())
  assert.ok(agree(idx) > 0)
  for (const back of [1, 15, 45, 90]) agree(idx, addDays(T, -back))
})

test('fractional average costs in several warehouses: many lines that each end in part of a fils do not drift from the total', () => {
  // each line is worth 1.004: rounded it is 1.00, so the unrounded sum would be ahead by 0.004 a line
  const lines = skus.slice(0, 12).flatMap(s => [A, B].map(w => ['OPENING', s, w, 1, 1.004] as [MovementKind, string, string, number, number]))
  assert.equal(lines.length, 24)
  assert.equal(agree(books(lines)), 24)
  // and an average that never ends: 3 at 10 and 4 at 11 (74 ÷ 7) in one place, 2 more in another
  const third = books([['RECEIPT', skus[0]!, A, 3, 10], ['RECEIPT', skus[0]!, A, 4, 11], ['TRANSFER_OUT', skus[0]!, A, -2, undefined, T, 'T1'], ['TRANSFER_IN', skus[0]!, B, 2, undefined, T, 'T1']])
  assert.ok(Math.abs(avgCostAsOf(third, skus[0]!, T) - 74 / 7) < 1e-9)
  assert.equal(agree(third), round2(round2(5 * 74 / 7) + round2(2 * 74 / 7)))
})

test('returns and transfers: goods back in and sent back carry their own cost; stock on the road is in neither warehouse', () => {
  const s = skus[0]!, start: Parameters<typeof books>[0] = [['RECEIPT', s, A, 7, 10.333], ['ISSUE', s, A, -3]]
  assert.equal(agree(books(start)), round2(4 * 10.333))
  // a customer brings one back at what it cost when it left; two go back to the supplier at their purchase cost
  const back = books([...start, ['RETURN_IN', s, A, 1, 10.333], ['RETURN_OUT', s, A, -2, 9.777]])
  assert.equal(agree(back), round2(3 * ((5 * 10.333 - 2 * 9.777) / 3)))
  const sent = books([...start, ['TRANSFER_OUT', s, A, -3, undefined, T, 'T1']])
  assert.equal(agree(sent), round2(10.333))
  const landed = books([...start, ['TRANSFER_OUT', s, A, -3, undefined, T, 'T1'], ['TRANSFER_IN', s, B, 3, undefined, T, 'T1']])
  assert.equal(agree(landed), round2(round2(10.333) + round2(3 * 10.333)))
  assert.equal(inventory(landed, T, landed.whs.get(B)!.branchId).value, round2(3 * 10.333))
})

test('negative stock (delivered before it was received) keeps its minus value in the total, the breakdowns and the report', () => {
  const [s, u] = [skus[0]!, skus[1]!]
  const idx = books([['RECEIPT', s, A, 5, 10.333], ['ISSUE', s, B, -2], ['RECEIPT', u, A, 1, 3.337]])
  assert.equal(stockAsOf(idx, T).get(key(s, B)), -2)
  assert.equal(stockLineValue(idx, s, -2, T), round2(-2 * 10.333))
  assert.equal(agree(idx), round2(round2(5 * 10.333) - 20.67 + 3.34))
  const row = inventoryBy(scope(idx), 'warehouse', null, 99).rows.find(r => r.key === B)
  assert.equal(row?.value, -20.67)
})

test('the date: a later receipt changes neither the quantity nor the cost of an earlier day; first in, first out agrees too', () => {
  const s = skus[0]!, moves: Parameters<typeof books>[0] = [['RECEIPT', s, A, 3, 10.111, addDays(T, -10)], ['RECEIPT', s, B, 3, 20.227, addDays(T, -2)], ['ISSUE', s, A, -1, undefined, T]]
  const idx = books(moves)
  assert.equal(agree(idx, addDays(T, -11)), 0)
  assert.equal(agree(idx, addDays(T, -5)), round2(3 * 10.111))
  agree(idx)
  const fifo = books(moves, d => { d.company = { ...d.company, valuation: 'fifo' } })
  assert.notEqual(agree(fifo), inventory(idx, T).value)
})

test('my dashboards: the stock value measure, alone and by warehouse or category, is the same figure', () => {
  const idx = buildIndex(seedData()), v = inventory(idx, T).value
  const w = (viz: string, dim?: string) => compute(normalise({ id: 'x', measure: 'stock', viz, ...(dim ? { dim } : {}), top: 20 } as unknown as Widget), { idx, today: T, branch: 'all', branches: 'all' })
  assert.equal((w('kpi') as { value: number }).value, v)
  for (const dim of ['warehouse', 'category']) assert.equal(sum((w('bar', dim) as { data: { value: number }[] }).data.map(x => x.value)), v, dim)
})

test('adding up the value changes no quantity and no cost', () => {
  const d = seedData(), idx = buildIndex(d), before = JSON.stringify([d.movements, [...idx.balance], [...idx.movCost]])
  inventory(idx, T); inventoryBy(scope(idx), 'warehouse', null, 99); inventoryBy(scope(idx), 'category', null, 99)
  assert.equal(JSON.stringify([d.movements, [...idx.balance], [...idx.movCost]]), before)
})
