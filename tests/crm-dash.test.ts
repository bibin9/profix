/* CRM stage 2d: the figures of the dashboard on CRM Home, checked against records made here and against the CRM reports. */
import React from 'react'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import type { Data, Deal } from '../src/lib/types'
import type { Activity, Lead } from '../src/lib/crm'
import type { Goal } from '../src/lib/goals'
import { addDays, round2, today } from '../src/lib/util'
import { crmPeople, dealAgeRows, followRows, leadRows, personRows, soldLines, wonRows } from '../src/lib/crmReports'
import { dashBefore, dashCharts, dashKpis, dashNext, dashRange, dashTarget, KPI_IDS, KPI_LABELS, USUAL, type DashFilter } from '../src/lib/crmDash'
import { reportById } from '../src/reports/defs'
;(globalThis as { React?: unknown }).React = React

const T = today(), day = (n: number) => addDays(T, n)
const f = (p: Partial<DashFilter> = {}): DashFilter => ({ from: day(-60), to: T, asOf: T, branch: 'all', customer: 'all', sku: 'all', person: 'all', city: 'all', ...p })
const lead = (p: Partial<Lead>): Lead => ({ id: 'l', no: 'L', name: 'N', company: 'Co', email: '', phone: '', city: 'Dubai', source: 'Website', status: 'New', rating: 'Warm', owner: 'Ann', estValue: 100, created: day(-20), ...p })
const deal = (p: Partial<Deal>): Deal => ({ id: 'x', no: 'D', title: 'T', customerId: 'c1', owner: 'Ann', stage: 'Lead', created: day(-20), expectedClose: day(40), wh: 'WH-DXB-MAIN', lines: [], amount: 1000, history: [{ date: day(-20), stage: 'Lead' }], ...p })
const act = (p: Partial<Activity>): Activity => ({ id: 'a', no: 'A', type: 'Call', subject: 'S', due: day(-5), owner: 'Ann', priority: 'Normal', status: 'Open', related: { kind: 'lead', id: 'l1' }, created: day(-10), by: 'u1', ...p })
const books = (p: Partial<Data>) => { const d = seedData(); Object.assign(d, { leads: [], deals: [], activities: [], enquiries: [], quotations: [], campaigns: [], ...p }); return buildIndex(d) }

test('periods run from the 1st to today, and compare with the same days of the months before', () => {
  assert.deepEqual(dashRange('This month', '2026-12-24'), { from: '2026-12-01', to: '2026-12-24' })
  assert.deepEqual(dashRange('Last month', '2026-01-10'), { from: '2025-12-01', to: '2025-12-31' })
  assert.deepEqual(dashRange('This quarter', '2026-11-09'), { from: '2026-10-01', to: '2026-11-09' })
  assert.deepEqual(dashBefore('2026-12-01', '2026-12-24'), { from: '2026-11-01', to: '2026-11-24' })
  assert.deepEqual(dashBefore('2026-03-01', '2026-03-31'), { from: '2026-02-01', to: '2026-02-28' })
  assert.deepEqual(dashBefore('2026-03-01', '2026-03-30'), { from: '2026-02-01', to: '2026-02-28' })
  assert.deepEqual(dashBefore('2026-10-01', '2026-11-09'), { from: '2026-08-01', to: '2026-09-09' })
  assert.deepEqual(dashBefore('2026-01-01', '2026-12-24'), { from: '2025-01-01', to: '2025-12-24' })
  assert.deepEqual(dashBefore('2026-12-10', '2026-12-19'), { from: '2026-11-30', to: '2026-12-09' })
})

test('pipeline, overdue, closing and open leads: each counts the records it opens, today', () => {
  const idx = books({ leads: [lead({ id: 'l1', rating: 'Hot' }), lead({ id: 'l2', status: 'Converted', dealId: 'x1' }), lead({ id: 'l3', status: 'Unqualified' }), lead({ id: 'l4', owner: 'Bob', city: 'Sharjah' })],
    deals: [deal({ id: 'x1', expectedClose: T }), deal({ id: 'x2', owner: 'Bob', customerId: 'c2', amount: 500 }), deal({ id: 'x3', stage: 'Lost', history: [{ date: day(-3), stage: 'Lost' }] }), deal({ id: 'x4', stage: 'Won', history: [{ date: day(-4), stage: 'Won' }] })],
    activities: [act({ id: 'a1' }), act({ id: 'a2', due: T, related: { kind: 'deal', id: 'x2' }, owner: 'Bob' }), act({ id: 'a3', status: 'Done', doneOn: day(-5) }), act({ id: 'a4', due: day(-200) })] })
  const K = dashKpis(idx, f(), dashBefore(day(-60), T))
  assert.deepEqual([K.leads.value, K.leads.sub[1]], [2, { n: 1, rate: '50%' }])
  assert.deepEqual([K.pipeline.value, K.overdue.value, K.today.value, K.closing.value], [1500, 2, 1, 1])
  assert.equal(round2(K.winRate.value!), 0.5)
  // narrowed to one person the overdue figure opens the report on the same records, however old they are
  const mine = f({ person: 'Ann' }), O = dashKpis(idx, mine, dashBefore(day(-60), T)).overdue
  assert.ok('report' in O.go)
  if ('report' in O.go) { const p = O.go.patch; assert.equal(followRows(idx, { ...mine, from: p.from!, to: p.to!, person: p.person }).filter(r => r.result === p.segment!.value).length, O.value) }
  // a customer and a territory narrow deals, leads and follow-ups alike
  const city = idx.customers.get('c2')!.city, C = dashKpis(idx, f({ customer: 'c2' }), dashBefore(day(-60), T))
  assert.deepEqual([C.pipeline.value, C.leads.value, C.today.value, C.overdue.value], [500, 0, 1, 0])
  assert.equal(dashKpis(idx, f({ city }), dashBefore(day(-60), T)).pipeline.value, dealAgeRows(idx, f()).filter(r => r.city === city).reduce((s, r) => s + r.value, 0))
  assert.deepEqual(leadRows(idx, f({ city: 'Sharjah' })).map(l => l.id), ['l4'])
})

test('sales equal the sales lines of the books, and the people add up to them', () => {
  const idx = buildIndex(seedData()), F = f({ from: day(-89) }), K = dashKpis(idx, F, dashBefore(F.from, F.to)), all = soldLines(idx, F)
  assert.ok(K.sales.value! > 0)
  assert.equal(K.sales.value, round2(all.reduce((s, l) => s + l.net, 0)))
  assert.equal(round2(personRows(idx, F).reduce((s, r) => s + r.sales, 0)), round2(all.filter(l => l.salesmanId).reduce((s, l) => s + l.net, 0)))
  assert.equal(K.wonValue.value, round2(wonRows(idx, F).reduce((s, r) => s + r.value, 0)))
  const c = dashCharts(idx, F); assert.equal(c.sales.length, 12); assert.equal(c.retention.length, 6)
  assert.equal(c.sources.reduce((s, x) => s + x.value, 0), leadRows(idx, F).length)
  assert.equal(round2(c.ageing.reduce((s, x) => s + x.value, 0)), K.pipeline.value)
  // each figure leads to something that exists, and every usual one can be chosen
  for (const id of KPI_IDS) { const g = K[id].go; if ('report' in g) assert.ok(reportById(g.report), id); assert.ok(KPI_LABELS[id]) }
  for (const l of Object.values(USUAL)) { assert.equal(l.length, 8); for (const id of l) assert.ok(KPI_IDS.includes(id)) }
})

test('a role limited to its own records gets its own sales and nobody else\'s', () => {
  const d = seedData(), who = d.invoices.map(i => i.salesmanId).find(Boolean)!, name = buildIndex(d) && (d.users.find(u => u.id === who)?.name ?? '')
  const F = f({ from: day(-365) }), full = buildIndex(d), n = soldLines(full, F), one = n.find(l => l.salesmanId)!.salesman
  d.crmSetup = { ...(d.crmSetup ?? {}), scope: 'own', people: [{ id: who, name: one || name }] } as unknown as Data['crmSetup']
  const idx = buildIndex(d), mine = soldLines(idx, F)
  assert.ok(mine.length && mine.every(l => l.salesman === one)); assert.deepEqual(crmPeople(idx.data).filter(p => p !== one), [])
})

test('target achieved: the company target for the month, no figure when a product is chosen, and not another period\'s target', () => {
  const m = T.slice(0, 7), goal = (p: Partial<Goal>): Goal => ({ id: 'g', name: '', scope: 'company', scopeId: '', metric: 'revenue', period: 'month', starts: m, sku: '', category: '', amount: 100000, ...p })
  const d = seedData(); d.salesGoals = [goal({}), goal({ id: 'y', period: 'year', starts: `${T.slice(0, 4)}-01`, amount: 9e6 })]
  const idx = buildIndex(d), month = f({ ...dashRange('This month'), period: 'month' }), X = dashTarget(idx, month)!
  assert.equal(X.target, 100000); assert.equal(dashKpis(idx, month, dashBefore(month.from, month.to)).target.value, X.sales / 100000)
  assert.equal(dashTarget(idx, f({ ...dashRange('This year'), period: 'year' }))!.target, 9e6)
  assert.equal(dashTarget(idx, { ...month, sku: d.items[0]!.sku }), null)
})

test('what is next: overdue first, then the coming days, never what is done', () => {
  const idx = books({ leads: [lead({ id: 'l1' })], activities: [act({ id: 'b', due: day(3) }), act({ id: 'a', due: day(-9) }), act({ id: 'c', due: day(30) }), act({ id: 'd', status: 'Done', doneOn: day(-1) })] })
  assert.deepEqual(dashNext(idx, f()).map(a => a.id), ['a', 'b'])
})
