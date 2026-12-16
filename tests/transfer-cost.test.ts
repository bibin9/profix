import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { avgCostAsOf, buildIndex, key, stockAsOf } from '../src/lib/engine'
import { ACC, balances, journalFor } from '../src/lib/accounting'
import type { Data, Movement } from '../src/lib/types'

// 16 Dec: the stock value on Stock on Hand & Valuation did not match Inventory (1300) in the ledger, by AED 100.33 in one
// demo company and by a different amount in the next, because a transfer was received at the average cost of the day it
// arrived, not at the cost it left with. When a purchase changed the average while the goods were on the road, the
// ledger kept the gap in Goods in transit (1350) for ever and Inventory (1300) moved away from the stock value.
const SKU = 'TRF-COST'
const DAY = (n: number) => `2026-11-${String(n).padStart(2, '0')}`
function scenario(valuation: 'average' | 'fifo' = 'average'): Data {
  const d = seedData()
  d.company.valuation = valuation
  // keep only this test's item and moves, so the ledger's Inventory is this item alone
  d.items = [{ ...d.items[0]!, sku: SKU, name: 'Transfer cost test item', cost: 0 }]
  d.movements = []; d.pos = []; d.openings = []; d.transfers = []; d.salesOrders = []; d.purchaseReturns = []; d.salesReturns = []
  d.stockEntries = []; d.landedCosts = []; d.costAdjustments = []; d.invoices = []; d.bills = []; d.payments = []; d.journals = []
  const t = { id: 'trf-1', no: 'TRF-T1', fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', status: 'Received', note: '', lines: [{ sku: SKU, qty: 10, received: 10 }],
    dispatch: { id: 'dsp-1', no: 'DSP-T1', date: DAY(2), lines: [{ sku: SKU, qty: 10 }], wh: 'WH-DXB-MAIN' },
    receipts: [{ id: 'rcv-1', no: 'RCV-T1', date: DAY(4), lines: [{ sku: SKU, qty: 4 }], wh: 'WH-SHJ' }, { id: 'rcv-2', no: 'RCV-T2', date: DAY(6), lines: [{ sku: SKU, qty: 6 }], wh: 'WH-SHJ' }] }
  d.transfers = [t as unknown as Data['transfers'][number]]
  const mv = (seq: number, date: string, kind: Movement['kind'], wh: string, qty: number, refNo: string, extra: Partial<Movement> = {}): Movement =>
    ({ id: `mv-t${seq}`, seq: 20_000 + seq, date, sku: SKU, wh, qty, kind, docType: 'TRF', docId: 'trf-1', docNo: 'TRF-T1', refNo, ...extra })
  d.movements = [
    mv(1, DAY(1), 'OPENING', 'WH-DXB-MAIN', 20, 'OPN', { docType: 'OPEN', docId: 'op', docNo: 'OPN', unitCost: 10 }),
    mv(2, DAY(2), 'TRANSFER_OUT', 'WH-DXB-MAIN', -10, 'DSP-T1'),
    // while the 10 are on the road, 20 more arrive at 25: the average goes from 10 to 20
    mv(3, DAY(3), 'RECEIPT', 'WH-DXB-MAIN', 20, 'GRN-T', { docType: 'GRN', docId: 'g', docNo: 'GRN-T', unitCost: 25 }),
    mv(4, DAY(4), 'TRANSFER_IN', 'WH-SHJ', 4, 'RCV-T1'),
    mv(5, DAY(6), 'TRANSFER_IN', 'WH-SHJ', 6, 'RCV-T2'),
  ]
  d.pos = [{ id: 'g', no: 'PO-T', date: DAY(3), expected: DAY(3), supplierId: d.suppliers[0]!.id, wh: 'WH-DXB-MAIN', status: 'Received', note: '',
    lines: [{ sku: SKU, qty: 20, cost: 25, received: 20 }], receipts: [{ id: 'grn-t', no: 'GRN-T', date: DAY(3), lines: [{ sku: SKU, qty: 20 }], wh: 'WH-DXB-MAIN' }] } as unknown as Data['pos'][number]]
  d.openings = [{ id: 'op', no: 'OPN', date: DAY(1), lines: [] } as unknown as Data['openings'][number]]
  return d
}
const value = (d: Data, asOf: string) => {
  const idx = buildIndex(d); const st = stockAsOf(idx, asOf); let v = 0
  for (const w of d.warehouses) v += Math.round((st.get(key(SKU, w.id)) ?? 0) * avgCostAsOf(idx, SKU, asOf) * 100) / 100
  return { idx, v: Math.round(v * 100) / 100 }
}
const gl = (d: Data, acc: string, asOf: string) => { const idx = buildIndex(d); return Math.round((balances(idx, journalFor(idx), null, asOf).get(acc)?.net ?? 0) * 100) / 100 }

for (const method of ['average', 'fifo'] as const) {
  test(`${method}: a transfer arrives at the cost it left with, so a finished transfer leaves nothing in transit`, () => {
    const d = scenario(method)
    const { idx } = value(d, DAY(6))
    const out = idx.movCost.get('mv-t2')!
    assert.equal(idx.movCost.get('mv-t4'), out, 'first part received at the dispatch cost')
    assert.equal(idx.movCost.get('mv-t5'), out, 'second part received at the dispatch cost')
    assert.equal(gl(d, ACC.transit, DAY(6)), 0, 'Goods in transit (1350) is empty once all is received')
  })
}

test('average: the stock value equals Inventory (1300) once the transfer is received, also part way', () => {
  const d = scenario('average')
  // 40 in the company at an average of (20 x 10 + 20 x 25) / 40 = 17.50 = 700; the ledger: 200 opening + 500 receipt = 700
  assert.equal(value(d, DAY(6)).v, 700)
  assert.equal(gl(d, ACC.inventory, DAY(6)), 700)
  assert.equal(gl(d, ACC.transit, DAY(4)), 60, '6 still on the road at 10 each')
  assert.equal(gl(d, ACC.inventory, DAY(4)), 640, '700 less the 6 still in transit at the 10 they left with')
})

test('the seeded demo company: every received transfer leaves Goods in transit at zero, whatever the seed draws', () => {
  for (let i = 0; i < 5; i++) {
    const d = seedData(); const idx = buildIndex(d)
    const byRef = (ref: string) => idx.sorted.filter(m => m.refNo === ref).reduce((s, m) => s + Math.abs(m.qty) * (idx.movCost.get(m.id) ?? 0), 0)
    for (const t of d.transfers) {
      if (!t.dispatch || t.lines.some(l => l.received < l.qty)) continue
      const left = byRef(t.dispatch.no), arrived = t.receipts.reduce((s, r) => s + byRef(r.no), 0)
      assert.ok(Math.abs(left - arrived) < 0.005, `run ${i}, ${t.no}: left with ${left.toFixed(2)}, arrived as ${arrived.toFixed(2)}`)
    }
  }
})
