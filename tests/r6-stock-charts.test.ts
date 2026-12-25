/* Round 6 (UAT 14 Dec):
   1. On the server books a partly delivered order kept its whole quantity reserved (SO-2026-00002: 5 ordered, 3 delivered,
      "Reserved for orders 5"), because the delivered quantity read only the demo's delivery events. It now reads the server's
      delivery notes when the order has them; the demo is unchanged.
   2. Report charts drew only their axes on every visit: their data was built afresh on each render, which starts recharts'
      draw-in over. The data is now kept while the figures are the same, and every Home and report chart uses the bounded
      draw-in that always ends drawn.
   3. Sales & Gross Margin says what it reads (tax invoices on the server books, deliveries in the demo), in Arabic too.
   4. The Profitability ranking chart asks "Which items contribute most?", with the plural for every dimension. */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { seedData } from '../src/lib/seed'
import { buildIndex, createSO, deliverSO, deliveredQty, key, lowStock, reservedQty, soOutstanding } from '../src/lib/engine'
import type { SalesOrder } from '../src/lib/types'
import { sameData } from '../src/lib/chartData'
import { AR, setLang } from '../src/lib/i18n'
import { MARGIN_WORDS, reportById, setMarginInvoiceBasis } from '../src/reports/defs'
import { contributeQuestion, pluralLabel } from '../src/reports/mis/question'

Object.assign(globalThis, { React })
after(() => { setMarginInvoiceBasis(false); setLang('en') })

/* ---------- 1. reservations on the server books ---------- */
const MAIN = 'WH-DXB-MAIN', SHJ = 'WH-SHJ', SKU = 'LED-12'
/** An order as the server build loads it: no demo delivery events, its delivery notes in serverDeliveries. */
function serverSO(qty: number, delivered: number[], wh = MAIN, status: SalesOrder['status'] = 'Partly delivered'): SalesOrder {
  return {
    id: `so-srv-${qty}-${delivered.join('-')}-${wh}`, no: 'SO-2026-00002', date: '2026-12-10', customerId: 'c1', wh, status,
    lines: [{ sku: SKU, qty, price: 38, lineNo: 1 }],
    ...(delivered.length ? { serverDeliveries: delivered.map((q, i) => ({ invoiceId: `inv-${i}`, event: { id: `dn-${i}`, no: `DN-${i}`, date: '2026-12-11', wh, lines: [{ sku: SKU, qty: q }] } })) } : {}),
  }
}
const withOrders = (...sos: SalesOrder[]) => { const d = seedData(); const before = { main: reservedQty(d, SKU, MAIN), shj: reservedQty(d, SKU, SHJ) }; d.salesOrders.push(...sos); return { d, before } }

test('server books: an order of 5 with 3 delivered reserves the 2 still to go, everywhere stock is reserved', () => {
  const so = serverSO(5, [3])
  const { d, before } = withOrders(so)
  assert.equal(deliveredQty(so, SKU), 3)
  assert.equal(reservedQty(d, SKU, MAIN) - before.main, 2)
  assert.deepEqual(soOutstanding(so), [{ sku: SKU, qty: 2, price: 38 }])
  const idx = buildIndex(d)
  const base = buildIndex(seedData()).reserved.get(key(SKU, MAIN)) ?? 0
  assert.equal((idx.reserved.get(key(SKU, MAIN)) ?? 0) - base, 2, 'the item panel and Home read this map')
  const row = lowStock(idx, new Set([MAIN])).find(r => r.sku === SKU)
  if (row) assert.equal(row.reserved, idx.reserved.get(key(SKU, MAIN)), 'Low Stock subtracts the same reservation')
})

test('server books: deliveries over several notes add up, and a fully delivered order reserves nothing', () => {
  const two = serverSO(5, [1, 2])
  const full = serverSO(5, [3, 2], SHJ)
  const { d, before } = withOrders(two, full)
  assert.equal(deliveredQty(two, SKU), 3)
  assert.equal(reservedQty(d, SKU, MAIN) - before.main, 2)
  assert.equal(reservedQty(d, SKU, SHJ) - before.shj, 0)
  assert.deepEqual(soOutstanding(full), [])
})

test('server books: the reserved map is per location; an order with nothing delivered yet still reserves all of it', () => {
  const a = serverSO(5, [3], MAIN), b = serverSO(4, [], SHJ, 'Confirmed')
  const { d } = withOrders(a, b)
  const base = buildIndex(seedData()).reserved, idx = buildIndex(d)
  assert.equal((idx.reserved.get(key(SKU, MAIN)) ?? 0) - (base.get(key(SKU, MAIN)) ?? 0), 2)
  assert.equal((idx.reserved.get(key(SKU, SHJ)) ?? 0) - (base.get(key(SKU, SHJ)) ?? 0), 4)
})

test('demo books: a partly delivered order reserves what is left, read from its own delivery events, as before', () => {
  const d = seedData()
  const before = reservedQty(d, SKU, SHJ)
  const so = createSO(d, { customerId: 'c1', wh: SHJ, lines: [{ sku: SKU, qty: 5, price: 38 }] })
  assert.equal(reservedQty(d, SKU, SHJ) - before, 5)
  deliverSO(d, so.id, undefined, [{ sku: SKU, qty: 3 }])
  assert.equal(so.serverDeliveries, undefined)
  assert.equal(deliveredQty(so, SKU), 3)
  assert.equal(reservedQty(d, SKU, SHJ) - before, 2)
})

test('the delivered quantity prefers the server delivery notes and falls back to the demo events', () => {
  const engine = readFileSync('src/lib/engine.ts', 'utf8')
  assert.match(engine, /export const deliveredQty = \(so: SalesOrder, sku: string\) => \(so\.serverDeliveries \?\? deliveriesOf\(so\)\)\.reduce/)
  // reservedQty and the reserved map both go through deliveredQty
  assert.match(engine, /q \+= Math\.max\(0, l\.qty - deliveredQty\(so, l\.sku\)\)/)
  assert.match(engine, /reserved\.set\(key\(l\.sku, so\.wh\), \(reserved\.get\(key\(l\.sku, so\.wh\)\) \?\? 0\) \+ Math\.max\(0, l\.qty - deliveredQty\(so, l\.sku\)\)\)/)
})

/* ---------- 2. charts always finish drawing ---------- */
test('chart data with the same figures counts as the same, so the chart keeps its array and does not start over', () => {
  const a = [{ name: 'LED', value: 10 }, { name: 'Cable', value: 4 }]
  assert.equal(sameData(a, a), true)
  assert.equal(sameData(a, a.map(x => ({ ...x }))), true)
  assert.equal(sameData(a, [{ name: 'LED', value: 11 }, { name: 'Cable', value: 4 }]), false)
  assert.equal(sameData(a, a.slice(0, 1)), false)
  assert.equal(sameData(null, undefined), false)
})

const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [] })
test('no chart anywhere animates without the hard stop', () => {
  const left = walk('src').filter(f => /isAnimationActive=\{chartAnim\(\)\}/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(left, [])
})

test('report charts keep their data stable and use the bounded draw-in', () => {
  const rv = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(rv, /const f = useMemo\(\(\) => \(\{ \.\.\.rs\.filters, branch: prefs\.branch, warehouse: prefs\.warehouse \}\), \[rs\.filters, prefs\.branch, prefs\.warehouse\]\)/)
  assert.match(rv, /const rs = useMemo<ReportState>\(\(\) => saved \?\? \{ filters: startOf\(id\)/)
  // round 12: the bars are the chart data, less an outlier such as opening stock when the person has it left out
  assert.match(rv, /splitOutlier\(chart\?\.data \?\? NO_BARS, chart\?\.outlier, showOut\)/)
  assert.match(rv, /const \{ data: plot, anim \} = useSteadyChart\(bars\)/)
  assert.match(rv, /<BarChart data=\{plot\}/)
  const mis = readFileSync('src/reports/mis/charts.tsx', 'utf8')
  for (const name of ['TrendChart', 'SortedBars', 'GroupedBars', 'Waterfall', 'MarginScatter', 'BucketBars']) {
    const body = mis.slice(mis.indexOf(`export function ${name}`), mis.indexOf('\n}\n', mis.indexOf(`export function ${name}`)))
    assert.match(body, /useSteadyChart\(/, `${name} keeps its data and stops its draw-in`)
    assert.match(body, /\{\.\.\.anim\}/, `${name} passes the bounded animation to its series`)
  }
  const pie = readFileSync('src/reports/rx/RxPie.tsx', 'utf8')
  assert.match(pie, /const parts = useStableData\(data\)/)
  assert.match(pie, /const anim = useChartMotion\(slices\)/)
  assert.match(pie, /\{\.\.\.anim\} startAngle=\{90\}/)
})

test('Home charts use the bounded draw-in too', () => {
  const home = readFileSync('src/reports/home/HomeDash.tsx', 'utf8')
  assert.equal((home.match(/\{\.\.\.anim\}/g) ?? []).length, 10)
  assert.doesNotMatch(home, /chartAnim/)
})

/* ---------- 3. Sales & Gross Margin wording ---------- */
test('Sales & Gross Margin describes invoices on the server books and deliveries in the demo', () => {
  const def = reportById('sales-margin')!
  setMarginInvoiceBasis(true)
  assert.equal(def.description, MARGIN_WORDS.invoice.description)
  assert.equal(def.method, MARGIN_WORDS.invoice.method)
  assert.match(def.description, /^Invoiced sales lines \(tax invoices, less credit notes\)/)
  assert.doesNotMatch(def.description + def.method!, /Delivered sales lines|moment of delivery/)
  setMarginInvoiceBasis(false)
  assert.equal(def.description, 'Delivered sales lines in the date range with revenue, cost of goods sold and gross margin.')
  assert.equal(def.method, 'Revenue excludes VAT. Cost of goods sold uses the moving weighted average cost at the moment of delivery.')
})

test('both wordings have Arabic, and the report page shows the description and method through the translation', () => {
  for (const w of [MARGIN_WORDS.invoice, MARGIN_WORDS.delivery]) {
    assert.ok(AR[w.description], w.description)
    assert.ok(AR[w.method], w.method)
  }
  const rv = readFileSync('src/reports/ReportView.tsx', 'utf8')
  assert.match(rv, /<span className="muted">\{tr\(def\.description\)\}<\/span>/)
  // round 11 (15 Dec): the method is put into product wording first and then translated, and the demo note is translated on its own
  assert.match(rv, /\{tr\(productWording\(def\.method\)\)\}\{productWording\(' Accounting entries and VAT are illustrative demo scope\.'\) && ` \$\{tr\('Accounting entries and VAT are illustrative demo scope\.'\)\}`\}/)
})

/* ---------- 4. "Which items contribute most?" ---------- */
test('every Profitability dimension reads in the plural', () => {
  const want: Record<string, string> = {
    Item: 'items', Category: 'categories', 'Stock group': 'stock groups', Brand: 'brands', 'Variant template': 'variant templates', Division: 'divisions',
    Department: 'departments', Region: 'regions', Area: 'areas', Warehouse: 'warehouses', Customer: 'customers', 'Customer type': 'customer types',
    'Business type': 'business types', Salesperson: 'salespeople', Channel: 'channels', Invoice: 'invoices', Branch: 'branches',
  }
  for (const [label, plural] of Object.entries(want)) {
    assert.equal(pluralLabel(label), plural)
    assert.ok(AR[plural], `Arabic for ${plural}`)
  }
  setLang('en')
  assert.equal(contributeQuestion('Item'), 'Which items contribute most? Click a bar to see its transactions.')
  assert.equal(contributeQuestion('Category'), 'Which categories contribute most? Click a bar to see its transactions.')
  assert.equal(contributeQuestion('Salesperson'), 'Which salespeople contribute most? Click a bar to see its transactions.')
  assert.equal(contributeQuestion('Division › Department'), 'Which division and department pairs contribute most? Click a bar to see its transactions.')
})

test('the question in Arabic uses the plural nouns and the Arabic sentence', () => {
  setLang('ar')
  try {
    const q = contributeQuestion('Item')
    assert.ok(q.startsWith('أيّ '), q)
    assert.ok(q.includes(AR.items), q)
    assert.ok(q.includes('تساهم أكثر؟'), q)
    assert.doesNotMatch(q, /[A-Za-z]/)
    const pair = contributeQuestion('Region › Area')
    assert.ok(pair.includes(AR.regions) && pair.includes(AR.areas), pair)
    assert.doesNotMatch(pair, /[A-Za-z]/)
  } finally { setLang('en') }
  const prof = readFileSync('src/reports/mis/Profitability.tsx', 'utf8')
  assert.match(prof, /question=\{contributeQuestion\(label\)\}/)
})
