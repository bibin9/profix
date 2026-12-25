import { test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { seedData } from '../src/lib/seed'
import { avgCostAsOf, buildIndex, createSO, key, lowStock, post, stockShown, suggestQty } from '../src/lib/engine'
import { stockStatus } from '../src/lib/stockstatus'
import { reportById } from '../src/reports/defs'
import { defaultFilters } from '../src/lib/store'
import { stockByBranch } from '../src/reports/charts/stockBranch'
import { round2, today } from '../src/lib/util'
;(globalThis as { React?: unknown }).React = React // the report tables are JSX

/* 25 Dec: on hand, committed, available, on order and in transit are never shown below zero. What is ordered or delivered
   beyond the stock is said beside the 0, and still counts in full in what to buy, in the value and in the ledger. */
const SHJ = 'WH-SHJ', SKU = 'LED-12'
/** Sharjah's 6: ordered 10 and 5 (short by 9). A second item went out 6 more than was there. */
function scenario() {
  const d = seedData()
  for (const qty of [10, 5]) createSO(d, { customerId: 'c1', wh: SHJ, lines: [{ sku: SKU, qty, price: 38 }] })
  const other = d.items.find(i => i.sku !== SKU && !i.kind && !i.hasVariants && i.reorderLevel > 0)!.sku
  const have = buildIndex(d).balance.get(key(other, SHJ)) ?? 0
  post(d, { date: today(), sku: other, wh: SHJ, qty: -(have + 6), kind: 'SALE', docType: 'SO', docId: 'x', docNo: 'DN-X', refNo: 'DN-X' })
  return { d, idx: buildIndex(d), other }
}

test('an item ordered beyond the stock is 0 available, and one delivered before its receipt is 0 on hand', () => {
  const { idx, other } = scenario()
  const a = stockShown(idx, SKU, SHJ), b = stockShown(idx, other, SHJ)
  assert.equal(a.available, 0); assert.ok(a.net < 0); assert.equal(a.ahead, 0); assert.equal(a.onHand - a.reserved, a.net)
  assert.equal(b.onHand, 0); assert.equal(b.ahead, 6); assert.equal(b.available, 0)
  assert.equal(idx.balance.get(key(other, SHJ)), -6, 'the ledger keeps the true figure')
})

test('no stock figure of any stock report is below zero, and what is short is still suggested for buying', () => {
  const { idx, other } = scenario()
  for (const s of stockStatus(idx).values()) for (const k of ['onHand', 'committed', 'available', 'backOrder', 'inTransit', 'onOrder', 'ahead'] as const) assert.ok(s[k] >= 0, `${k} ${s.sku} ${s.wh}`)
  assert.equal(stockStatus(idx).get(key(other, SHJ))!.ahead, 6)
  const f = { ...defaultFilters(), branch: 'all', warehouse: 'all' }
  for (const [id, cols] of [['stock-status', ['onHand', 'committed', 'available', 'backOrder', 'inTransit', 'onOrder']], ['low-stock', ['onHand', 'reserved', 'available', 'onOrder']], ['stock-valuation', ['qty']]] as const) {
    const rows = reportById(id)!.build({ idx, f, open: () => {} }).rows
    assert.ok(rows.length, id)
    for (const r of rows) for (const c of cols) assert.ok((r[c] as number) >= 0, `${id} ${c} ${r.sku}: ${r[c]}`)
  }
  const low = lowStock(idx, new Set([SHJ]))
  for (const sku of [SKU, other]) {
    const l = low.find(x => x.sku === sku)!
    assert.equal(l.available, 0); assert.equal(l.shortfall, l.reorder - l.net); assert.ok(l.shortfall > l.reorder)
    const row = reportById('low-stock')!.build({ idx, f, open: () => {} }).rows.find(r => r.sku === sku && r._wh === SHJ)!
    assert.equal(row.suggested, suggestQty(l.net, l.reorder)); assert.ok((row.suggested as number) >= l.reorder * 2 - l.net)
  }
})

test('the value of the stock keeps the true quantity, so it agrees with the books', () => {
  const { idx, other } = scenario()
  const f = { ...defaultFilters(), branch: 'all', warehouse: 'all' }
  const row = reportById('stock-valuation')!.build({ idx, f, open: () => {} }).rows.find(r => r.sku === other && r.warehouse === idx.whs.get(SHJ)!.name)!
  assert.equal(row.qty, 0); assert.equal(row.value, round2(-6 * avgCostAsOf(idx, other, f.asOf)))
})

test('the branch chart: one short warehouse does not eat the free stock of another', () => {
  const { idx } = scenario()
  const whs = idx.data.warehouses.filter(w => !w.subcontractor)
  for (const r of stockByBranch(idx, today(), { branch: 'all', branches: 'all' }, null)) assert.ok(r.qty >= 0 && r.available >= 0)
  const free = whs.reduce((s, w) => s + stockShown(idx, SKU, w.id).available, 0), net = whs.reduce((s, w) => s + stockShown(idx, SKU, w.id).net, 0)
  assert.ok(free > net)
})
