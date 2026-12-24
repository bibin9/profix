/* CRM stage 2c: the figures of the CRM reports, checked against records made here and against the books they are read from. */
import React from 'react'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { addDays, round2, today } from '../src/lib/util'
import type { Data, Deal } from '../src/lib/types'
import type { Activity, Lead } from '../src/lib/crm'
import { campaignTrace, crmPeople, customerValueRows, dealAgeRows, followRows, funnelRows, funnelSteps, leadRows, lostRows, personRows, quietRows, quoteRows, retentionRows, type CrmFilter } from '../src/lib/crmReports'
import { CRM_REPORT_DEFS } from '../src/reports/crmDefs'
import { REPORTS, reportById } from '../src/reports/defs'
import { MODULES } from '../src/lib/store'
import { reportsInGroup } from '../src/reports/reportBuilder'
;(globalThis as { React?: unknown }).React = React // the report tables are JSX

const T = today(), day = (n: number) => addDays(T, n)
const all: CrmFilter = { from: day(-60), to: T, asOf: T, branch: 'all', customer: 'all', sku: 'all', person: 'all' }
const lead = (p: Partial<Lead>): Lead => ({ id: 'l', no: 'L', name: 'N', company: 'Co', email: '', phone: '', city: 'Dubai', source: 'Website', status: 'New', rating: 'Warm', owner: 'Ann', estValue: 100, created: day(-20), ...p })
const deal = (p: Partial<Deal>): Deal => ({ id: 'x', no: 'D', title: 'T', customerId: 'c1', owner: 'Ann', stage: 'Lead', created: day(-20), expectedClose: day(10), wh: 'WH-DXB-MAIN', lines: [], amount: 1000, history: [{ date: day(-20), stage: 'Lead' }], ...p })
const act = (p: Partial<Activity>): Activity => ({ id: 'a', no: 'A', type: 'Call', subject: 'S', due: day(-5), owner: 'Ann', priority: 'Normal', status: 'Open', related: { kind: 'lead', id: 'l1' }, created: day(-10), by: 'u1', ...p })
/** The sample books with only these CRM records in them. */
const books = (p: Partial<Data>) => { const d = seedData(); Object.assign(d, { leads: [], deals: [], activities: [], enquiries: [], quotations: [], campaigns: [], ...p }); return buildIndex(d) }

test('lead conversion: converted over every lead added in the period, with the days it took', () => {
  const idx = books({ leads: [lead({ id: 'l1', status: 'Converted', convertedOn: day(-10), dealId: 'x1' }), lead({ id: 'l2', status: 'Qualified' }), lead({ id: 'l3', status: 'Unqualified', owner: 'Bob' }), lead({ id: 'old', created: day(-90), status: 'Converted', convertedOn: day(-1) })],
    deals: [deal({ id: 'x1', stage: 'Won', quoteId: 'q' })], activities: [act({ id: 'a1', status: 'Done', doneOn: day(-17) }), act({ id: 'a2', status: 'Done', doneOn: day(-12) })] })
  const rows = leadRows(idx, all)
  assert.deepEqual(rows.map(r => r.id).sort(), ['l1', 'l2', 'l3'])
  const l1 = rows.find(r => r.id === 'l1')!
  assert.deepEqual([l1.converted, l1.days, l1.firstTouch, l1.won, l1.wonValue], [1, 10, 3, 1, 1000])
  assert.deepEqual(leadRows(idx, { ...all, person: 'Bob' }).map(r => r.id), ['l3'])
  const out = reportById('crm-leads')!.build({ idx, f: { ...all, warehouse: 'all', category: 'all', group: 'all', segment: null }, open: () => {} })
  assert.equal(round2(out.cols.find(c => c.key === 'rate_converted')!.totalFn!(out.rows)), 0.33)
  assert.equal(out.facts!(out.rows)[0]!.value, '33.3%')
})

test('funnel: a lead and its deal are one row, and deals without a lead do not swell the step before', () => {
  const idx = books({ leads: [lead({ id: 'l1', status: 'Converted', dealId: 'x1' }), lead({ id: 'l2', status: 'Contacted' }), lead({ id: 'l3' }), lead({ id: 'l4' })], activities: [act({ id: 'a1', status: 'Done', doneOn: day(-3), related: { kind: 'lead', id: 'l4' } })],
    deals: [deal({ id: 'x1', leadId: 'l1', stage: 'Won', quoteId: 'q1' }), deal({ id: 'x2', stage: 'Lost', quoteId: 'q2' }), deal({ id: 'x3' })] })
  const rows = funnelRows(idx, all)
  assert.equal(rows.length, 6)
  const s = funnelSteps(rows)
  assert.deepEqual(s.map(x => x.count), [4, 3, 1, 3, 2, 1])
  assert.deepEqual(s.map(x => x.started), [4, 0, 0, 2, 0, 0])
  assert.deepEqual(s.map(x => x.through == null ? null : round2(x.through)), [null, 0.75, 0.33, 1, 0.67, 0.5])
  assert.equal(rows.find(r => r.id === 'x2')!.state, 'Lost')
})

test('open deals by age and lost deals by the day they were lost', () => {
  const idx = books({ deals: [deal({ id: 'x1', created: day(-45), history: [{ date: day(-45), stage: 'Lead' }, { date: day(-7), stage: 'Proposal' }], expectedClose: day(-2), lines: [{ sku: 'A', qty: 2, price: 50 }, { sku: 'B', qty: 1, price: 30 }] }),
    deal({ id: 'x2', stage: 'Lost', created: day(-200), history: [{ date: day(-200), stage: 'Lead' }, { date: day(-5), stage: 'Lost' }], lostReason: 'No budget' }), deal({ id: 'x3', stage: 'Lost', history: [{ date: day(-100), stage: 'Lost' }] })] })
  const [a] = dealAgeRows(idx, all)
  assert.deepEqual([a!.days, a!.inStage, a!.late, a!.band, a!.value], [45, 7, 2, '31 to 60 days', 130])
  assert.equal(dealAgeRows(idx, { ...all, sku: 'B' })[0]!.value, 30)
  const l = lostRows(idx, all)
  assert.deepEqual(l.map(r => [r.id, r.days, r.reason, r.competitor]), [['x2', 195, 'No budget', 'Not recorded']])
})

test('quotation conversion counts what went out, with or without a deal, and leaves out declined lines', () => {
  const src = seedData(), q0 = src.quotations[0]!
  const q = (p: object) => ({ ...q0, enquiryId: undefined, soId: undefined, declines: undefined, accepted: undefined, decidedOn: undefined, date: day(-10), validUntil: day(10), owner: 'Ann', lines: [{ sku: q0.lines[0]!.sku, qty: 10, price: 10 }], ...p })
  const idx = books({ deals: [deal({ id: 'x1', quoteId: 'q1', owner: 'Bob' })], quotations: [q({ id: 'q1', status: 'Accepted', decidedOn: day(-6), declines: [{ lineNo: 1, sku: q0.lines[0]!.sku, qty: 4, value: 40, reason: 'Price' }] }), q({ id: 'q2', status: 'Sent' }), q({ id: 'q3', status: 'Sent', validUntil: day(-1) }), q({ id: 'q4', status: 'Draft' }), q({ id: 'q5', status: 'Revised' }), q({ id: 'q6', status: 'Declined' })] as Data['quotations'] })
  const rows = quoteRows(idx, all)
  assert.deepEqual(rows.map(r => [r.id, r.result, r.owner]).sort(), [['q1', 'Partly accepted', 'Bob'], ['q2', 'Waiting', 'Ann'], ['q3', 'Expired', 'Ann'], ['q6', 'Declined', 'Ann']])
  const q1 = rows.find(r => r.id === 'q1')!
  assert.deepEqual([q1.value, q1.acceptedValue, q1.days, q1.from], [100, 60, 4, 'From a deal'])
  assert.equal(rows.find(r => r.id === 'q2')!.from, 'Made directly')
})

test('follow-ups: on time, late, overdue and planned, cancelled left out, and what moved within 14 days', () => {
  const idx = books({ deals: [deal({ id: 'x1', history: [{ date: day(-20), stage: 'Lead' }, { date: day(-3), stage: 'Proposal' }] }), deal({ id: 'x2', stage: 'Lost', history: [{ date: day(-20), stage: 'Lead' }, { date: day(-3), stage: 'Lost' }] })],
    activities: [act({ id: 'a1', status: 'Done', doneOn: day(-6), related: { kind: 'deal', id: 'x1' } }), act({ id: 'a2', status: 'Done', doneOn: day(-4), related: { kind: 'deal', id: 'x2' } }), act({ id: 'a3' }), act({ id: 'a4', due: T }), act({ id: 'a5', status: 'Cancelled' })] })
  assert.deepEqual(followRows(idx, all).map(r => [r.id, r.result, r.moved]).sort(), [['a1', 'On time', 1], ['a2', 'Late', 0], ['a3', 'Overdue', 0], ['a4', 'Planned', 0]])
})

test('customer reports reconcile to the invoices and credit notes of the books', () => {
  const idx = buildIndex(seedData()), d = idx.data
  const outside = d.invoices.filter(i => !i.interco && !i.opening && i.customerId !== 'c-walkin')
  const rows = customerValueRows(idx, all)
  const total = outside.reduce((s, i) => s + i.net, 0) - (d.salesReturns ?? []).filter(r => r.customerId !== 'c-walkin').reduce((s, r) => s + r.lines.reduce((a, l) => a + l.qty * l.price, 0), 0)
  assert.ok(Math.abs(rows.reduce((s, r) => s + r.sales, 0) - total) < 1, `${rows.reduce((s, r) => s + r.sales, 0)} against ${total}`)
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
  // nobody is both a recent buyer and inactive, and nobody is missing from both
  const quiet = new Set(quietRows(idx, all).map(r => r.id))
  for (const c of d.customers.filter(c => !c.internal && !c.inactive && !c.mergedInto && c.id !== 'c-walkin')) assert.equal(quiet.has(c.id), !(rows.find(r => r.id === c.id) && rows.find(r => r.id === c.id)!.since <= 30), c.name)
  // retention: who bought in a month is kept or not kept in the next one
  const R = retentionRows(idx, { ...all, from: day(-120) }), months = [...new Set(R.map(r => r.month))].sort()
  for (let i = 1; i < months.length; i++) assert.equal(R.filter(r => r.month === months[i] && r.before).length, R.filter(r => r.month === months[i - 1] && r.bought).length, months[i])
})

test('a campaign is credited through its leads and its enquiries, each order once', () => {
  const src = seedData(), so = src.salesOrders.find(s => s.status !== 'Cancelled' && s.lines.length)!, worth = round2(so.lines.reduce((s, l) => s + l.qty * l.price, 0))
  const d = books({ leads: [lead({ id: 'l1', campaignId: 'k', status: 'Converted', dealId: 'x1' })], deals: [deal({ id: 'x1', stage: 'Won', soId: so.id, quoteId: 'q1' })],
    enquiries: [{ ...src.enquiries[0]!, id: 'e1', campaignId: 'k' }], quotations: [{ ...src.quotations[0]!, id: 'q1', enquiryId: 'e1', status: 'Accepted' }], salesOrders: [{ ...so, quoteId: 'q1' }] }).data
  const r = campaignTrace(d, { id: 'k' } as Parameters<typeof campaignTrace>[1])
  assert.deepEqual([r.leads, r.enquiries, r.quotes, r.orders, r.won], [1, 1, 1, 1, worth])
})

test('salesperson performance adds up from the other reports, and a limited role sees its own people only', () => {
  const idx = buildIndex(seedData()), P = personRows(idx, all), L = leadRows(idx, all), Q = quoteRows(idx, all)
  for (const r of P) { assert.equal(r.leads, L.filter(x => x.owner === r.owner).length); assert.equal(r.quotes, Q.filter(x => x.owner === r.owner).length) }
  idx.data.crmSetup = { ...(idx.data.crmSetup ?? { stages: [], teams: [], canEdit: false }), scope: 'own', people: [{ id: 'u', name: 'Aisha' }] } as unknown as Data['crmSetup']
  assert.deepEqual(crmPeople(idx.data), ['Aisha'])
  assert.ok(personRows(idx, all).every(r => r.owner === 'Aisha'))
  assert.ok(quoteRows(idx, all).every(r => r.owner === 'Aisha'))
})

test('every CRM report is a screen, is listed once under All CRM reports, and hides cost it must not show', () => {
  const pages = new Set(MODULES.find(m => m.id === 'reports')!.pages.map(p => p.id)), listed = reportsInGroup('crm').flatMap(e => 'page' in e.target ? [e.target.page.join('/')] : [])
  const idx = buildIndex(seedData())
  assert.equal(CRM_REPORT_DEFS.length, 12)
  for (const r of CRM_REPORT_DEFS) {
    assert.ok(pages.has(r.id), r.id); assert.ok(REPORTS.includes(r)); assert.equal(listed.filter(k => k === `reports/${r.id}`).length, 1, r.id)
    const o = r.build({ idx, f: { ...all, warehouse: 'all', category: 'all', group: 'all', segment: null }, open: () => {} })
    assert.equal(new Set(o.rows.map(x => x._id)).size, o.rows.length, `${r.id} rows are unique`)
    for (const g of [...o.groupable, ...(o.chart ? [o.chart.segmentKey] : []), ...(r.defaultGroupBy ? [r.defaultGroupBy] : [])]) assert.ok(o.cols.some(c => c.key === g), `${r.id} has a ${g} column`)
  }
  assert.deepEqual(reportById('crm-customer-value')!.build({ idx, f: { ...all, warehouse: 'all', category: 'all', group: 'all', segment: null }, open: () => {} }).costCols, ['profit', 'margin'])
})
