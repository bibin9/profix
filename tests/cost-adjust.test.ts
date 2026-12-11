import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { avgCostAsOf, buildIndex } from '../src/lib/engine'
import type { Data, Movement } from '../src/lib/types'

// Retest 11 Dec: a supplier bill at 50.40 against a goods receipt at 50.00 for 60 units raised the ledger's stock value
// to 3,024, but Items and Home still showed 3,000 because the screens never saw that value change. The server now
// sends each value change; the screens apply it at the point it was posted.
const SKU = 'CA-TEST'
function scenario(valuation: 'average' | 'fifo' = 'average'): Data {
  const d = seedData()
  d.company.valuation = valuation
  d.items.push({ ...d.items[0]!, sku: SKU, name: 'Cost test item', cost: 0 })
  const mv = (srvId: number, date: string, kind: Movement['kind'], qty: number, unitCost?: number): Movement =>
    ({ id: `mv-${srvId}`, seq: 10_000 + srvId, srvId, date, sku: SKU, wh: 'WH-DXB-MAIN', qty, kind, docType: 'GRN', docId: `d${srvId}`, docNo: `N${srvId}`, refNo: '', ...(unitCost !== undefined ? { unitCost } : {}) })
  d.movements.push(mv(9001, '2026-12-01', 'RECEIPT', 60, 50), mv(9002, '2026-12-05', 'ISSUE', -10))
  return d
}

test('no value changes: stock value stays at the receipt price', () => {
  const d = scenario(); const idx = buildIndex(d)
  assert.equal(avgCostAsOf(idx, SKU, '2026-12-02') * 60, 3000)
})

test('a bill at a higher price raises the stock value to match the ledger (60 x 50.40 = 3,024)', () => {
  const d = scenario()
  d.costAdjustments = [{ date: '2026-12-02', sku: SKU, amount: 24, afterMoveId: 9001, source: 'bill_price', docNo: 'BILL-1' }]
  const idx = buildIndex(d)
  assert.equal(Math.round(avgCostAsOf(idx, SKU, '2026-12-01') * 100) / 100, 50, 'before the bill, still 50.00')
  assert.equal(Math.round(avgCostAsOf(idx, SKU, '2026-12-02') * 60 * 100) / 100, 3024)
  // the later issue leaves at the new cost, as on the server
  assert.equal(Math.round(idx.movCost.get('mv-9002')! * 100) / 100, 50.4)
})

test('same-day value change goes after the moves posted before it and before the ones after it', () => {
  const d = scenario()
  // posted on the 5th, after the issue of 10 (server move 9002): 50 units held, so +25 adds 0.50 a unit
  d.costAdjustments = [{ date: '2026-12-05', sku: SKU, amount: 25, afterMoveId: 9002, source: 'bill_landed', docNo: 'BILL-2' }]
  const idx = buildIndex(d)
  assert.equal(idx.movCost.get('mv-9002'), 50, 'the issue posted before the charge keeps 50.00')
  assert.equal(avgCostAsOf(idx, SKU, '2026-12-05'), 50.5)
  // posted on the 5th before the issue (afterMoveId 9001): 60 held, +24 is 0.40 a unit, and the issue leaves at 50.40
  d.costAdjustments = [{ date: '2026-12-05', sku: SKU, amount: 24, afterMoveId: 9001, source: 'bill_price', docNo: 'BILL-3' }]
  assert.equal(Math.round(buildIndex(d).movCost.get('mv-9002')! * 100) / 100, 50.4)
})

test('FIFO spreads the change over the layers still held', () => {
  const d = scenario('fifo')
  d.costAdjustments = [{ date: '2026-12-02', sku: SKU, amount: 24, afterMoveId: 9001, source: 'landed_voucher', docNo: 'LCV-1' }]
  const idx = buildIndex(d)
  assert.equal(Math.round(idx.movCost.get('mv-9002')! * 100) / 100, 50.4)
  assert.equal(Math.round(avgCostAsOf(idx, SKU, '2026-12-06') * 50 * 100) / 100, 2520)
})

test('a value change when nothing is held changes nothing (the server sends it to cost of sales)', () => {
  const d = scenario()
  d.costAdjustments = [{ date: '2026-11-20', sku: SKU, amount: 99, afterMoveId: 1, source: 'bill_price', docNo: 'BILL-0' }]
  assert.equal(avgCostAsOf(buildIndex(d), SKU, '2026-12-02'), 50)
})
