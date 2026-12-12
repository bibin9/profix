/* Round 5 (12 Dec), ninth pass R1: Sales & Gross Margin was empty on the server books, because it read only sales order
   deliveries while a server sale is the tax invoice. On the server basis it now lists invoice lines with the cost their
   delivery posted (the same facts as Home and Profitability); the demo books keep their sales order deliveries. */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { defaultFilters } from '../src/lib/store'
import { reportById, setMarginInvoiceBasis } from '../src/reports/defs'
import { profitLines } from '../src/reports/mis/profit'
import { round2 } from '../src/lib/util'
import type { Filters } from '../src/lib/types'
import * as React from 'react'

Object.assign(globalThis, { React })
after(() => setMarginInvoiceBasis(false))

const idx = buildIndex(seedData())
const facts = profitLines(idx)
const from = facts.reduce((m, l) => (l.date < m ? l.date : m), '9999-12-31')
const to = facts.reduce((m, l) => (l.date > m ? l.date : m), '0000-01-01')
const f = (extra: Partial<Filters> = {}): Filters => ({ ...defaultFilters(), branch: 'all', warehouse: 'all', from, to, ...extra })
const run = (x: Filters) => reportById('sales-margin')!.build({ idx, f: x, open: () => {} })
const sum = (xs: number[]) => round2(xs.reduce((s, v) => s + v, 0))

test('demo books: the report still lists sales order deliveries, unchanged', () => {
  setMarginInvoiceBasis(false)
  const out = run(f())
  assert.ok(out.rows.length > 0)
  assert.equal(out.cols.find(c => c.key === 'so')!.label, 'Sales order')
  assert.equal(out.cols.find(c => c.key === 'date')!.label, 'Delivered')
})

test('server books: every invoice and credit-note line with an item is listed, and revenue matches the profit facts', () => {
  setMarginInvoiceBasis(true)
  const out = run(f())
  const want = facts.filter(l => l.sku && idx.items.has(l.sku))
  assert.ok(want.length > 0)
  assert.equal(out.rows.length, want.length)
  assert.equal(sum(out.rows.map(r => r.revenue)), sum(want.map(l => l.net)))
  assert.equal(out.cols.find(c => c.key === 'so')!.label, 'Invoice')
  assert.match(out.empty!, /No invoices/)
})

test('server books: a line not costed yet shows no cost and stays out of the margin %', () => {
  setMarginInvoiceBasis(true)
  const out = run(f())
  for (const r of out.rows) {
    if (r.cogs == null) { assert.equal(r.margin, null); assert.equal(r.pct, null) }
    else assert.equal(round2(r.margin), round2(r.revenue - r.cogs))
  }
  const pct = out.cols.find(c => c.key === 'pct')!.totalFn!(out.rows)
  const costed = out.rows.filter(r => r.cogs != null)
  const rev = sum(costed.map(r => r.revenue))
  assert.equal(round2(pct), rev ? round2(sum(costed.map(r => r.margin)) / rev) : 0)
})

test('server books: date range, branch, customer, category and brand filters narrow the rows', () => {
  setMarginInvoiceBasis(true)
  const all = run(f()).rows
  const one = all[0]
  assert.ok(run(f({ from: '1900-01-01', to: '1900-01-02' })).rows.length === 0)
  const br = facts.find(l => l.sku && l.branch === one.branch)!.branchId
  assert.ok(run(f({ branch: br })).rows.every(r => r.branch === one.branch))
  const cust = facts.find(l => l.id === one._id)!.customerId
  assert.ok(run(f({ customer: cust })).rows.every(r => r.customer === one.customer))
  assert.ok(run(f({ category: one.category })).rows.every(r => r.category === one.category))
  assert.ok(run(f({ brand: one.brand })).rows.every(r => r.brand === one.brand))
})

test('server books: a row opens its invoice, or its credit note for a return', () => {
  setMarginInvoiceBasis(true)
  const def = reportById('sales-margin')!
  const rows = run(f()).rows
  const sale = rows.find(r => !r._srn)!
  assert.deepEqual(def.rowOpen!(sale), { kind: 'invoice', id: sale._inv })
  const ret = rows.find(r => r._srn)
  if (ret) assert.deepEqual(def.rowOpen!(ret), { kind: 'srn', id: ret._srn })
})
