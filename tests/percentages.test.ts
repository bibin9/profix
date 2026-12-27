/* Percentages (27 Dec): four figures read wrong to the user. Only the look of a very large rise changes; the other checks pin
 * down how the figures are worked out today, so a later choice on what they should count is a deliberate change. */
import React from 'react'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { setLang } from '../src/lib/i18n'
import { MULTIPLE_FROM, multipleText, riseMultiple } from '../src/lib/bigChange'
import { Delta } from '../src/components/Kpi'
import { totals } from '../src/reports/home/data'
import type { ProfitLine } from '../src/reports/mis/profit'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { soldLines } from '../src/lib/crmReports'
import { dashRange, dashTarget, type DashFilter } from '../src/lib/crmDash'
import { round2, today } from '../src/lib/util'
;(globalThis as { React?: unknown }).React = React

const inAr = <T,>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }
const html = (el: React.ReactElement) => renderToStaticMarkup(el)
const strip = (s: string) => s.replace(/[\u2066-\u2069]/g, '')

test('a rise of ten times or more reads as a multiple; smaller rises and falls are as before', () => {
  assert.equal(MULTIPLE_FROM, 10)
  assert.equal(riseMultiple(40.81), 42) // Home on the test data: +4081% is 41.8 times the period before
  assert.equal(riseMultiple(40.72), 42)
  assert.equal(riseMultiple(10), 11)
  for (const v of [9.99, 5, 0.25, 0, -0.5, -1, NaN, Infinity, null, undefined]) assert.equal(riseMultiple(v as number), null, String(v))
  assert.equal(multipleText(42), '42×')
  assert.equal(multipleText(1234), '1,234×')
  assert.equal(strip(inAr(() => multipleText(42))), '42 ضعفًا')
})

test('the change badge: "42×" with the exact percentage in its tooltip; ordinary changes and points unchanged', () => {
  const big = html(React.createElement(Delta, { value: 40.81, label: 'vs previous period' }))
  assert.match(big, />42×<span class="delta-label">vs previous period<\/span>/)
  assert.match(big, /title="\+4081% vs previous period"/)
  assert.match(big, /data-exact="\+4081%"/)
  assert.match(big, /delta-good/)
  // a table badge with no label still has the percentage to hover on
  assert.match(html(React.createElement(Delta, { value: 40.81, label: '' })), /title="\+4081%"/)
  // exactly as before: the text, the tooltip, and no extra attribute
  assert.equal(html(React.createElement(Delta, { value: 0.25, label: 'vs previous period' })),
    html(React.createElement(Delta, { value: 0.25, label: 'vs previous period' })))
  const small = html(React.createElement(Delta, { value: 0.25, label: 'vs previous period' }))
  assert.match(small, />\+25%<span class="delta-label">/); assert.match(small, /title="vs previous period"/); assert.doesNotMatch(small, /data-exact/)
  assert.match(html(React.createElement(Delta, { value: 9.99, label: 'x' })), />\+999%</)
  assert.match(html(React.createElement(Delta, { value: -0.6, label: 'x' })), />-60%</)
  // a change in points (a margin, a rate) is never a multiple
  assert.match(html(React.createElement(Delta, { value: 40, points: true, label: 'x' })), />\+4000\.0 pts</)
  assert.match(strip(inAr(() => html(React.createElement(Delta, { value: 40.81, label: 'مقابل الفترة السابقة' })))), />42 ضعفًا</)
})

const line = (p: Partial<ProfitLine>): ProfitLine => ({ id: 'x', kind: 'sale', date: '2026-12-01', month: '2026-12', invoiceId: 'i1', invoice: 'SI-1', doc: 'SI-1', customerId: 'c', customer: 'C', customerType: '', businessType: '', slab: '', region: '', area: '',
  salesmanId: '', salesman: '', branchId: 'b', branch: 'B', warehouse: 'w', channel: '', sku: 'S', item: 'S', category: '', group: '', brand: '', division: '', department: '', template: '',
  qty: 1, list: 0, discount: 0, net: 0, cost: 0, gp: 0, status: 'posted', currency: 'AED', ...p })

test('Home margin is gross profit on costed sales over costed sales, never over all net sales', () => {
  // the UAT figure: every line costed, so costed sales are all the sales: 1,420 / 1,490 = 95.3%
  const uat = totals([line({ net: 1000, cost: 20, gp: 980 }), line({ id: 'y', invoiceId: 'i2', net: 490, cost: 50, gp: 440 })])
  assert.deepEqual([uat.net, uat.costedNet, uat.gp, uat.uncostedNet], [1490, 1490, 1420, 0])
  assert.equal((uat.margin! * 100).toFixed(1), '95.3')
  // with a line not costed yet, the margin stays on the costed lines and the rest is reported as not costed
  const part = totals([line({ net: 1000, cost: 200, gp: 800 }), line({ id: 'y', invoiceId: 'i2', net: 500, cost: null, gp: null, status: 'pending' })])
  assert.deepEqual([part.net, part.costedNet, part.gp, part.uncostedNet], [1500, 1000, 800, 500])
  assert.equal(part.margin, 0.8) // 800 / 1,000, not 800 / 1,500
})

test('CRM target achieved today: every salesperson\'s sales against the targets that are set; a branch leaves out people with no branch', () => {
  const d = seedData(), I0 = buildIndex(d), month = dashRange('This month'), T = today()
  const F: DashFilter = { ...month, asOf: T, branch: 'all', customer: 'all', sku: 'all', person: 'all', city: 'all', period: 'month' }
  const sold = soldLines(I0, F).filter(l => l.salesmanId)
  const people = [...new Set(sold.map(l => l.salesmanId))]
  assert.ok(people.length >= 2, 'the sample books have two salespeople with sales this month')
  // one salesperson has a target; the other has none
  d.targetsBySalesman = true
  d.salesmanTargets = [{ salesmanId: people[0]!, month: T.slice(0, 7), amount: 500 }]
  // no standing targets either, and nobody set up in a branch
  d.salesmen = (d.salesmen ?? []).map(s => ({ ...s, target: 0, branchId: undefined }))
  const idx = buildIndex(d), X = dashTarget(idx, F)!
  assert.equal(X.target, 500)
  const names = new Set((d.salesmen ?? []).map(s => s.name))
  assert.equal(X.sales, round2(soldLines(idx, F).filter(l => names.has(l.salesman)).reduce((s, l) => s + l.net, 0)))
  assert.ok(X.sales > round2(sold.filter(l => l.salesmanId === people[0]).reduce((s, l) => s + l.net, 0)), 'the other salesperson\'s sales count too')
  // with a branch chosen, a salesperson set up with no branch brings no target
  assert.equal(dashTarget(idx, { ...F, branch: d.branches[0]!.id }), null)
})
