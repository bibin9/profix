import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupClosed } from '../src/lib/groupAccess'
import type { ModuleId } from '../src/lib/types'

/* 24 Dec test run: a typed address of a group page or report closed to the role opened an empty list ("No report matches",
 * "No unpaid invoices"), as if there were no records. It says No access now; the pages the role has still open. */
const sees = (...m: ModuleId[]) => (x: ModuleId) => m.includes(x)
const all = () => true
const warehouse = sees('reports', 'inventory', 'procurement', 'projects', 'branches')
const hr = sees('reports', 'hr', 'projects', 'branches')
const userAdmin = sees('branches', 'settings')

test('group pages close when the role has nothing in them, and stay open otherwise', () => {
  for (const g of ['finance', 'hr', 'sales', 'crm']) assert.equal(groupClosed('reports', g, warehouse, all), true, `warehouse reports/${g}`)
  for (const g of ['inventory', 'purchase', 'dashboards', 'production']) assert.equal(groupClosed('reports', g, warehouse, all), false, `warehouse reports/${g}`)
  assert.equal(groupClosed('masters', 'hr', warehouse, all), true)
  assert.equal(groupClosed('masters', 'inventory', warehouse, all), false)
  assert.equal(groupClosed('masters', 'home', warehouse, all), false)
  for (const g of ['sales', 'purchase', 'finance', 'crm']) assert.equal(groupClosed('transactions', g, hr, all), true, `hr transactions/${g}`)
  assert.equal(groupClosed('transactions', 'hr', hr, all), false)
  assert.equal(groupClosed('reports', 'category-brand', hr, all), false, 'it says Not for your role itself')
})

test('a role with no business records gets no reports, but keeps Home, Help and My Tasks', () => {
  for (const p of ['stock-valuation', 'receivables-aging', 'report-hub', 'sales-reports', 'dashboards']) assert.equal(groupClosed('reports', p, userAdmin, all), true, p)
  assert.equal(groupClosed('settings', 'deleted', userAdmin, all), true)
  assert.equal(groupClosed('settings', 'users', userAdmin, all), false)
  for (const p of ['home', 'help', 'approvals', 'assist']) assert.equal(groupClosed('reports', p, userAdmin, all), false, p)
})

test('a role given screens one by one has a group only where one of its screens is in it', () => {
  const only = (m: ModuleId, p: string) => m === 'sales' && p === 'invoices'
  assert.equal(groupClosed('transactions', 'sales', sees('sales'), only), false)
  assert.equal(groupClosed('transactions', 'sales', sees('sales'), () => false), true)
})

test('the Owner has every group; a screen that is no group is left to the other rules', () => {
  for (const [m, p] of [['reports', 'finance'], ['masters', 'hr'], ['transactions', 'crm'], ['reports', 'category-brand'], ['reports', 'stock-aging'], ['finance', 'journal']]) assert.equal(groupClosed(m!, p!, all, all), false, `${m}/${p}`)
})
