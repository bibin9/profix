// Round 3 (UAT retest): the new stock transfer form (stock items only, Save and dispatch waits while a line is short, To
// chosen when only one warehouse can take the stock) and the Home grid (compact cards share a row equally, one or two bars
// keep a short card, and a tiny payables bar beside large receivables stays visible on an honest axis).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultTransferTo, transferShortLines } from '../src/lib/docFacts'
import { transferable } from '../src/lib/itemChecks'
import { fewBars, fillRows, pairsEvenly, rankBarsHeight, SPAN_MID, SPAN_WIDE, STARTER_WIDGETS, FEW_BARS_MIN, type Size } from '../src/reports/home/layout'
import { lopsided, minBarPx, MIN_BAR_PX } from '../src/reports/charts/ageing'

test('transfer item picker: stock items only; services and non-stock items are left out', () => {
  const items = [{ sku: 'LED-12' }, { sku: 'INSTALL', kind: 'service' }, { sku: 'FREIGHT', kind: 'nonstock' }, { sku: 'MCB-32', kind: undefined }]
  assert.deepEqual(items.filter(transferable).map(i => i.sku), ['LED-12', 'MCB-32'])
  assert.equal(transferable(undefined), false)
})

test('transfer: a line asking for more than From has free is short, with what is available; dispatch waits, the rest is fine', () => {
  const avail: Record<string, number> = { 'LED-12': 12, 'MCB-32': 40 }
  const o = { isStock: (s: string) => s !== 'INSTALL', avail: (s: string) => avail[s] ?? 0 }
  const lines = [{ sku: 'LED-12', qty: 50 }, { sku: 'MCB-32', qty: 40 }, { sku: 'INSTALL', qty: 3 }, { sku: '', qty: 9 }, { sku: 'LED-12x', qty: 0 }]
  assert.deepEqual(transferShortLines(lines, 'WH-A', o), [{ sku: 'LED-12', qty: 50, avail: 12 }])
  // exactly what is available fits
  assert.deepEqual(transferShortLines([{ sku: 'MCB-32', qty: 40 }], 'WH-A', o), [])
  // nothing is short before a source warehouse is chosen
  assert.deepEqual(transferShortLines(lines, '', o), [])
  // nothing available at all: every unit is short
  assert.deepEqual(transferShortLines([{ sku: 'NEW-1', qty: 1 }], 'WH-A', o), [{ sku: 'NEW-1', qty: 1, avail: 0 }])
})

test('transfer: To starts on the only other warehouse (company or branch in scope), otherwise empty, and never equals From', () => {
  const two = [{ id: 'A', branchId: 'B1' }, { id: 'B', branchId: 'B2' }]
  assert.equal(defaultTransferTo(two, 'A'), 'B')
  assert.equal(defaultTransferTo(two, 'B'), 'A')
  const four = [{ id: 'DXB-MAIN', branchId: 'DXB' }, { id: 'DXB-AQZ', branchId: 'DXB' }, { id: 'SHJ', branchId: 'SHJ' }, { id: 'AUH', branchId: 'AUH' }]
  assert.equal(defaultTransferTo(four, 'DXB-MAIN'), '', 'three other warehouses: the user chooses')
  assert.equal(defaultTransferTo(four, 'DXB-MAIN', 'all'), '')
  assert.equal(defaultTransferTo(four, 'DXB-MAIN', 'DXB'), 'DXB-AQZ', 'one other warehouse in the branch in the top bar')
  assert.equal(defaultTransferTo(four, 'SHJ', 'SHJ'), '', 'From is the branch\'s only warehouse: no other in scope')
  assert.equal(defaultTransferTo(four, 'DXB-MAIN', 'SHJ'), 'SHJ')
  assert.equal(defaultTransferTo([{ id: 'A', branchId: 'B1' }], 'A'), '', 'one warehouse: nowhere to send it')
  for (const f of ['A', 'B']) assert.notEqual(defaultTransferTo(two, f), f)
  for (const w of four) for (const b of ['all', 'DXB', 'SHJ', 'AUH']) assert.notEqual(defaultTransferTo(four, w.id, b), w.id)
})

test('home grid: a donut card and a short bar list in one row share it equally; other rows still widen their last card', () => {
  assert.ok(['ar-age', 'category', 'inventory', 'branch', 'customers', 'products'].every(k => pairsEvenly(k as never)))
  assert.ok(!pairsEvenly('trend') && !pairsEvenly('margin-6m') && !pairsEvenly('ageing-both') && !pairsEvenly('attention'))
  // Branch performance (small) beside Receivables ageing (small), then a medium card that does not fit: 6 and 6, not 4 and 8
  assert.deepEqual(fillRows(['s', 's', 'm'] as Size[], SPAN_WIDE, 12, [true, true, false]), [6, 6, 12])
  // without the pairing flags the old rule holds (last widens)
  assert.deepEqual(fillRows(['s', 's', 'm'] as Size[], SPAN_WIDE), [4, 8, 12])
  // a mixed row widens its last card as before
  assert.deepEqual(fillRows(['m', 's', 'm'] as Size[], SPAN_WIDE, 12, [false, true, false]), [6, 6, 12])
  assert.deepEqual(fillRows(['s', 's', 'm'] as Size[], SPAN_WIDE, 12, [true, false, false]), [4, 8, 12])
  // a pairable small card beside a medium one: the small card is not made narrower than its size
  assert.deepEqual(fillRows(['s', 'm', 'm'] as Size[], SPAN_WIDE, 12, [true, true, true]), [6, 6, 12])
  // three small compact cards already fill the row equally; one alone takes the row
  assert.deepEqual(fillRows(['s', 's', 's'] as Size[], SPAN_WIDE, 12, [true, true, true]), [4, 4, 4])
  assert.deepEqual(fillRows(['s'] as Size[], SPAN_WIDE, 12, [true]), [12])
  // the owner's Home (26 Dec order): category, ageing and branch share a row at 4 each; every row still adds up to 12
  const owner = STARTER_WIDGETS.owner
  const wide = fillRows(owner.map(w => w.size), SPAN_WIDE, 12, owner.map(w => pairsEvenly(w.kind)))
  const at = (id: string) => wide[owner.findIndex(w => w.id === id)]
  assert.equal(at('category'), 4); assert.equal(at('ar-age'), 4); assert.equal(at('branch'), 4)
  for (const st of Object.keys(STARTER_WIDGETS) as (keyof typeof STARTER_WIDGETS)[]) for (const span of [SPAN_WIDE, SPAN_MID]) {
    const ws = STARTER_WIDGETS[st], out = fillRows(ws.map(w => w.size), span, 12, ws.map(w => pairsEvenly(w.kind)))
    let row = 0
    out.forEach((n, i) => { assert.ok(n >= Math.min(12, span[ws[i].size]), `${st} ${ws[i].id}`); row += n; assert.ok(row <= 12); if (row === 12) row = 0 })
    assert.equal(row, 0, st)
  }
  // the sales Home: Top customers no longer stretches to 8 beside a small branch donut
  const sales = STARTER_WIDGETS.sales
  const sw = fillRows(sales.map(w => w.size), SPAN_WIDE, 12, sales.map(w => pairsEvenly(w.kind)))
  assert.equal(sw[sales.findIndex(w => w.id === 'branch')], 6); assert.equal(sw[sales.findIndex(w => w.id === 'customers')], 6)
})

test('home bars: one or two bars get a short chart with a floor; three or more keep the height they had', () => {
  assert.equal(fewBars(0), false); assert.equal(fewBars(1), true); assert.equal(fewBars(2), true); assert.equal(fewBars(3), false)
  assert.equal(rankBarsHeight(1), FEW_BARS_MIN)
  assert.ok(rankBarsHeight(2) >= FEW_BARS_MIN && rankBarsHeight(2) < 120)
  assert.ok(rankBarsHeight(1) < rankBarsHeight(2))
  for (const n of [0, 3, 5, 8, 12]) assert.equal(rankBarsHeight(n), Math.max(120, n * 34 + 16))
})

test('receivables and payables: when one side is under 5% of the other, a bar above zero is at least 3px; zero stays zero', () => {
  assert.equal(lopsided(10200, 89), true, 'AED 89 beside AED 10.2K')
  assert.equal(lopsided(89, 10200), true)
  assert.equal(lopsided(10200, 600), false, 'about 6%: both bars can be seen')
  assert.equal(lopsided(10200, 0), false, 'nothing on one side: no sliver to show')
  assert.equal(lopsided(0, 0), false)
  assert.equal(minBarPx(89, true), MIN_BAR_PX)
  assert.equal(minBarPx(0, true), 0)
  assert.equal(minBarPx(89, false), 0, 'balanced series: the axis draws every bar as it is')
  assert.equal(MIN_BAR_PX, 3)
})
