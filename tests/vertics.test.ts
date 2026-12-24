import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strFromU8, unzipSync } from 'fflate'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { round2 } from '../src/lib/util'
import { LIBRARY, runSpec, sourceById } from '../src/reports/reportBuilder'
import { SALES_REPORTS, salesSpec } from '../src/reports/salesReportRows'
import { outTable, tableXlsx } from '../src/reports/outTable'
import { colRef } from '../src/lib/xlsx'

const d = seedData()
const idx = buildIndex(d)
const lines = sourceById('sales-items')!.rows(idx)
const sum = (rs: Record<string, unknown>[], k: string) => round2(rs.reduce((s, r) => s + (Number(r[k]) || 0), 0))

test('sales lines carry the old ERP\'s item and customer columns', () => {
  const keys = sourceById('sales-items')!.fields.map(f => f.key)
  for (const k of ['transactionCode', 'transactionMode', 'customerCode', 'customerCity', 'customerCategory', 'customerType', 'customerSlab', 'salesman', 'branchCode', 'brand', 'division', 'department', 'itemType', 'color', 'finish', 'size', 'width', 'height', 'substance', 'unit', 'factor', 'discount', 'totalWithVat', 'cost'])
    assert.ok(keys.includes(k), `missing ${k}`)
  assert.ok(lines.length > 20)
  assert.ok(lines.every(r => r.brand && r.department && r.division && r.customerCategory), 'seeded attributes on every line')
  assert.ok(lines.some(r => r.transactionCode === 'POS') && lines.some(r => r.transactionCode === 'SI'))
  assert.ok(lines.some(r => r.transactionMode === 'Credit'))
  for (const r of lines.slice(0, 50)) assert.equal(round2(r.totalWithVat), round2(r.amount + r.vat))
})

test('cash, card and credit reports split every sale with nothing lost or counted twice', () => {
  const f = { from: undefined, to: undefined }
  const total = sum(runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === 'all')!, f)).rows, 'amount')
  assert.equal(total, sum(lines, 'amount'))
  const parts = ['cash-pos', 'cash-direct', 'card-pos', 'card-direct', 'credit-pos', 'credit-direct'].map(id => runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === id)!, f)).rows)
  assert.equal(round2(parts.reduce((s, rs) => s + sum(rs, 'amount'), 0)), total)
  assert.ok(parts[0].length > 0, 'some POS cash sales')
})

test('multi-level grouping gives subtotals that add up, in summary and detailed layouts', () => {
  const def = SALES_REPORTS.find(r => r.id === 'salesman-item')!
  const sumOut = runSpec(idx, salesSpec(def, { detail: false }))
  const leaves = sumOut.flat!.filter(r => r._kind === 'leaf'), subs = sumOut.flat!.filter(r => r._kind === 'sub')
  assert.ok(leaves.length > subs.length && subs.length > 0)
  assert.equal(round2(leaves.reduce((s, r) => s + r.amount, 0)), sumOut.totals.amount)
  for (const s of subs) assert.equal(s.amount, round2(leaves.filter(l => l._g0 === s._g0.replace(/ total$/, '')).reduce((t, r) => t + r.amount, 0)))
  const det = runSpec(idx, salesSpec(def, { detail: true }))
  const recs = det.flat!.filter(r => r._kind === 'row')
  assert.equal(recs.length, det.rows.length)
  assert.ok(det.flat!.some(r => r._kind === 'head'))
  const t = outTable(det, salesSpec(def, { detail: true }))
  const amt = t.cols.find(c => c.key === 'amount')!
  assert.equal(amt.totalFn!(t.rows), det.totals.amount, 'footer counts records only, not subtotals')
})

test('filters from the screen narrow the lines', () => {
  const def = SALES_REPORTS.find(r => r.id === 'item')!
  const brand = String(lines[0].brand)
  const out = runSpec(idx, salesSpec(def, { brand, code: 'SI' }))
  assert.ok(out.rows.length > 0 && out.rows.every(r => String(r.brand).includes(brand) && r.transactionCode === 'SI'))
})

test('month-wise pivot and customer sales trend add up to the period', () => {
  const trend = runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === 'trend')!, {}))
  const p = trend.pivot!
  assert.ok(p.months.length >= 2 && p.trend)
  assert.equal(round2(p.rows.reduce((s, r) => s + r.total, 0)), sum(lines, 'amount'))
  for (const r of p.rows) assert.equal(round2(p.months.reduce((s, m) => s + r[m], 0)), r.total)
  const r0 = p.rows[0]; assert.equal(r0.change, round2(r0[p.months.at(-1)!] - r0[p.months.at(-2)!]))
  const y = Number(p.months.at(-1)!.slice(0, 4)), m = Number(p.months.at(-1)!.slice(5, 7))
  const one = runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === 'mw-sales')!, { fromYear: y, toYear: y, months: [m] })).pivot!
  assert.deepEqual(one.months, [p.months.at(-1)])
  assert.equal(one.totals.total, sum(lines.filter(r => String(r.date).startsWith(p.months.at(-1)!)), 'amount'))
  const qty = runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === 'mw-item-qty')!, {})).pivot!
  assert.equal(qty.measure.key, 'qty')
})

test('every report runs, and each one is in All reports', () => {
  const names = new Set(LIBRARY.flatMap(a => a.reports.map(r => r.name)))
  for (const def of SALES_REPORTS) {
    assert.ok(names.has(def.name), def.name)
    for (const detail of [false, true]) { const spec = salesSpec(def, { detail }); const out = runSpec(idx, spec); assert.ok(outTable(out, spec).cols.length > 1, def.name) }
  }
  assert.ok(SALES_REPORTS.filter(r => r.area === 'Month wise').length === 9)
  assert.ok(runSpec(idx, salesSpec(SALES_REPORTS.find(r => r.id === 'pending-enquiry')!, {})).rows.every(r => r.status === 'Open'))
})

test('Excel export is a real workbook with numbers and a bold totals row', () => {
  assert.equal(colRef(0), 'A'); assert.equal(colRef(25), 'Z'); assert.equal(colRef(26), 'AA'); assert.equal(colRef(701), 'ZZ')
  const def = SALES_REPORTS.find(r => r.id === 'customer')!
  const spec = salesSpec(def, {}), t = outTable(runSpec(idx, spec), spec)
  const files = unzipSync(tableXlsx('Customer Wise', ['Silver Star · Customer Wise'], t))
  assert.ok(files['xl/workbook.xml'] && files['xl/styles.xml'])
  const xml = strFromU8(files['xl/worksheets/sheet1.xml'])
  assert.match(xml, /<v>\d+(\.\d+)?<\/v>/)
  assert.match(xml, /Customer Wise/)
  assert.match(xml, /s="1"[^>]*><is><t xml:space="preserve">Total</)
})

test('values can be averaged, counted, lowest or highest instead of summed', () => {
  const base = { id: '', name: '', source: 'sales-items', columns: ['customer', 'qty', 'amount'], conds: [], groupBy: 'customer', chart: 'none' as const }
  const sumOut = runSpec(idx, base)
  const avg = runSpec(idx, { ...base, aggs: { amount: 'avg', qty: 'count' } })
  assert.equal(avg.totals.qty, lines.length)
  assert.equal(avg.totals.amount, round2(sumOut.totals.amount / lines.length))
  const g = avg.groups![0], rs = g.rows
  assert.equal(g.sums.amount, round2(rs.reduce((s, r) => s + r.amount, 0) / rs.length))
  const mx = runSpec(idx, { ...base, aggs: { amount: 'max' } }), mn = runSpec(idx, { ...base, aggs: { amount: 'min' } })
  assert.equal(mx.totals.amount, Math.max(...lines.map(r => r.amount)))
  assert.equal(mn.totals.amount, Math.min(...lines.map(r => r.amount)))
  const t = outTable(avg, { ...base, aggs: { amount: 'avg', qty: 'count' } })
  assert.ok(t.cols.some(c => c.label === 'Amount (average)'))
  assert.equal(t.cols.find(c => c.key === 'amount')!.totalFn!(t.rows), avg.totals.amount)
})
