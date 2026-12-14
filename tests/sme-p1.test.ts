/* SME review 14 Dec, priority 1: a role the server withholds stock cost from must never see a profit, margin or stock
   value worked out from that missing cost. The server sends null; the screens used to read it as 0, so Sales saw every
   sale at 100% gross margin while Finance saw the real 12.7%, and stock in transit at AED 0. */
import { test } from 'node:test'
import * as React from 'react'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { round2 } from '../src/lib/util'
import { costRestricted, postedUnitCost, seesStockCostPerms, serverWithheldCost } from '../src/lib/costAccess'
import { groupBy, marginOf, profitLines, total } from '../src/reports/mis/profit'
import { reportById } from '../src/reports/defs'
import { defaultFilters } from '../src/lib/store'

// the report builders draw a few cells as JSX; tsx compiles it to React.createElement
(globalThis as { React?: typeof React }).React = React
const data = seedData()
const open = () => {}
const allowed = buildIndex(data)
const restricted = buildIndex({ ...data, costRestricted: true })
const sum = (xs: number[]) => round2(xs.reduce((s, x) => s + x, 0))

test('the client follows the server rule: finance viewers and inventory exporters see cost, nobody else', () => {
  assert.equal(seesStockCostPerms({ finance: ['view'] }), true)
  assert.equal(seesStockCostPerms({ inventory: ['view', 'export'] }), true)
  assert.equal(seesStockCostPerms({ sales: ['view', 'create'], inventory: ['view'] }), false)
  assert.equal(seesStockCostPerms({ inventory: ['view', 'post'] }), false)
  assert.equal(seesStockCostPerms(undefined), false)
})

test('a null cost from the server marks the books restricted; a posted zero does not', () => {
  assert.equal(serverWithheldCost([{ stdCost: '14.0000' }], [{ unitCost: '0.0000' }]), false)
  assert.equal(serverWithheldCost([{ stdCost: '0' }], [{ unitCost: 0 }]), false)
  assert.equal(serverWithheldCost([{ stdCost: null }], []), true)
  assert.equal(serverWithheldCost([], [{ unitCost: null }]), true)
  assert.equal(costRestricted({}), false)
  assert.equal(costRestricted({ costRestricted: true }), true)
})

test('a posted zero cost stays zero on the server; the demo falls back to its own average only when nothing was posted', () => {
  assert.equal(postedUnitCost({ unitCost: 0, srvId: 7 }, () => 99), 0)
  assert.equal(postedUnitCost({ unitCost: 12.5, srvId: 7 }, () => 99), 12.5)
  assert.equal(postedUnitCost({ unitCost: 12.5 }, () => 99), 12.5)
  assert.equal(postedUnitCost({ unitCost: 0 }, () => 99), 99)
  assert.equal(postedUnitCost({}, () => 99), 99)
})

test('restricted: same net sales as Finance, but no line has a cost, a gross profit or a margin', () => {
  const a = profitLines(allowed), r = profitLines(restricted)
  assert.equal(r.length, a.length)
  assert.equal(sum(r.map(l => l.net)), sum(a.map(l => l.net)))
  for (const l of r) { assert.equal(l.status, 'restricted'); assert.equal(l.cost, null); assert.equal(l.gp, null) }
  const t = total(r)
  assert.equal(t.net, total(a).net)
  assert.equal(t.gp, 0); assert.equal(t.costedNet, 0); assert.equal(t.cost, 0)
  assert.equal(marginOf(t), null, 'never a derived margin')
  assert.equal(t.restrictedLines, r.length)
  for (const g of groupBy(r, l => l.branchId)) assert.equal(marginOf(g), null)
})

test('authorised: the cost-derived figures are unchanged and no line is marked restricted', () => {
  const a = profitLines(allowed)
  assert.ok(!a.some(l => l.status === 'restricted'))
  const t = total(a)
  assert.ok(t.costedNet > 0 && marginOf(t) != null)
  assert.ok((marginOf(t) ?? 1) < 1, 'a real margin, not 100%')
  assert.equal(t.restrictedLines, 0)
})

test('report definitions name their cost columns, so a restricted role gets neither the column nor the CSV of it', () => {
  const f = { ...defaultFilters() }
  const want: Record<string, string[]> = { 'stock-valuation': ['avg', 'value'], ledger: ['cost', 'value'], 'in-transit': ['value'], 'stock-aging': ['value'], 'sales-margin': ['cogs', 'margin', 'pct'] }
  for (const [id, keys] of Object.entries(want)) {
    const def = reportById(id); assert.ok(def, id)
    const out = def!.build({ idx: allowed, f, open })
    assert.deepEqual(out.costCols, keys, id)
    for (const k of keys) assert.ok(out.cols.some(c => c.key === k), `${id} has ${k}`)
  }
  for (const id of ['stock-valuation', 'stock-aging', 'sales-margin']) assert.equal(reportById(id)!.build({ idx: allowed, f, open }).costChart, true, id)
})

/* SME review P3: Excel and HTML exports take every matching row, not the page the table shows, with the totals row */
import { toShareTable } from '../src/components/shareTable'
import { tCount, setLang } from '../src/lib/i18n'
test('export table holds every row given and a totals row for the totalled columns', () => {
  const cols = [{ key: 'no', label: 'Invoice' }, { key: 'bal', label: 'Balance due', type: 'aed' as const, total: true }]
  const rows = Array.from({ length: 120 }, (_, i) => ({ _id: String(i), no: `INV-${i}`, bal: 1.005 }))
  const t = toShareTable('Receivables Ageing', cols, rows)
  assert.equal(t.rows.length, 121)
  assert.deepEqual(t.header, ['Invoice', 'Balance due (AED)'])
  assert.deepEqual(t.rows.at(-1), { cells: ['Total', round2(120 * 1.005).toFixed(2)], bold: true })
})
test('the search scope wording has Arabic, counted by the Arabic number forms', () => {
  assert.equal(tCount(1, 'matching row', 'matching rows'), '1 matching row')
  setLang('ar')
  try { assert.equal(tCount(2, 'matching row', 'matching rows'), 'صفان مطابقان'); assert.match(tCount(5, 'matching row', 'matching rows'), /صفوف مطابقة/) } finally { setLang('en') }
})
