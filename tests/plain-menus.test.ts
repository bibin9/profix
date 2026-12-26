import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defaultPrefs, renameDefaultGroups, GROUP_LINE, OLD_GROUP_LABEL, MODULES } from '../src/lib/store'
import { quickGroups } from '../src/components/QuickActions'
import { AR } from '../src/lib/i18n'
import { TRANSACTIONS } from '../src/lib/transactions'
import { MASTERS } from '../src/lib/masters'
import { ROUTE_ALIASES } from '../src/lib/routeAlias'

/* Report step 5 (21 Dec): plain menu names, a line for each group, Quick Actions as Sell, Buy, Stock, Money and Reports. */

test('the groups keep their ids, so saved menus, pins, hidden screens and test ids keep working', () => {
  assert.deepEqual(defaultPrefs().sections.map(s => s.id), ['masters', 'transactions', 'operations', 'money', 'people', 'insights', 'setup'])
  assert.equal(defaultPrefs().v, 7)
})

test('a saved menu takes the new names only where the old default name was never changed', () => {
  const saved = [
    { id: 'masters', label: 'Masters', modules: ['masters'] }, { id: 'transactions', label: 'Transactions', modules: ['transactions'] },
    { id: 'operations', label: 'Our shop floor', modules: ['inventory', 'sales'] }, { id: 'money', label: 'Finance & Relationships', modules: ['finance'] },
    { id: 'people', label: 'People', modules: ['hr'] }, { id: 'mine', label: 'Masters', modules: ['crm'] },
  ] as Parameters<typeof renameDefaultGroups>[0]
  const out = renameDefaultGroups(saved)
  assert.deepEqual(out.map(s => s.label), ['Lists', 'All documents', 'Our shop floor', 'Money & Contacts', 'People', 'Masters'])
  assert.deepEqual(out.map(s => s.modules), saved.map(s => s.modules), 'what each group holds, and the order, are kept')
  assert.equal(saved[0].label, 'Masters', 'the saved menu itself is not changed in place')
})

test('the old default names are the ones before step 5, and every new name and line has Arabic', () => {
  assert.deepEqual(OLD_GROUP_LABEL, { masters: 'Masters', transactions: 'Transactions', operations: 'Operations', money: 'Finance & Relationships' })
  const words = [...defaultPrefs().sections.map(s => s.label), ...Object.values(GROUP_LINE), 'All lists', 'Sell', 'Buy', 'Stock', 'Money', 'Lists']
  for (const w of words) assert.ok(AR[w], `Arabic for "${w}"`)
  assert.equal(MODULES.find(m => m.id === 'masters')?.label, 'Lists')
  assert.equal(MODULES.find(m => m.id === 'transactions')?.label, 'All documents')
})

test('every address that worked still points at a screen: modules, pages and aliases are unchanged', () => {
  for (const x of TRANSACTIONS) assert.ok(MODULES.find(m => m.id === x.module)?.pages.some(p => p.id === x.page), `${x.module}/${x.page}`)
  for (const x of MASTERS) assert.ok(MODULES.find(m => m.id === x.module)?.pages.some(p => p.id === x.page), `${x.module}/${x.page}`)
  for (const [from, to] of Object.entries(ROUTE_ALIASES)) assert.ok(MODULES.find(m => m.id === to.module), `${from} → ${to.module}`)
  for (const [m, p] of [['sales', 'quotations'], ['sales', 'invoices'], ['procurement', 'orders'], ['procurement', 'receipts'], ['finance', 'bills'], ['finance', 'receipts'], ['inventory', 'transfers'], ['transactions', 'home'], ['masters', 'home']])
    assert.ok(MODULES.find(x => x.id === m)?.pages.some(x => x.id === p), `#/${m}/${p}`)
})

test('Quick Actions: Sell, Buy, Stock, Money and Reports first, most used first, each screen once', () => {
  const e = (key: string, group: string, part?: string) => ({ key, label: key, group, part, route: { module: 'sales' as const, page: key } })
  const r = quickGroups([
    e('tx:enquiry', 'Sales'), e('tx:quotation', 'Sales'), e('tx:delivery-invoice', 'Sales'), e('tx:sales-order', 'Sales'),
    e('tx:purchase-bill', 'Purchase'), e('tx:purchase-order', 'Purchase'), e('tx:transfer', 'Inventory'), e('tx:stock-count', 'Inventory'),
    e('tx:receipt', 'Finance'), e('tx:payment', 'Finance'), e('tx:journal', 'Finance'), e('tx:vat', 'Finance'), e('tx:claim', 'HR & Payroll'), e('tx:leave', 'HR & Payroll'),
    e('master:items', 'Masters', 'Inventory'), e('master:customers', 'Masters', 'Accounts'), e('page:reports:mis', 'Reports & Dashboards'), e('page:settings:users', 'Setup'),
  ])
  assert.deepEqual(r.groups, ['Sell', 'Buy', 'Stock', 'Money', 'Reports', 'HR & Payroll', 'Lists', 'Setup'])
  const of = (g: string) => r.entries.filter(x => x.group === g).map(x => x.key)
  assert.deepEqual(of('Sell'), ['tx:delivery-invoice', 'tx:sales-order', 'tx:quotation', 'tx:receipt', 'tx:enquiry'])
  assert.deepEqual(of('Buy'), ['tx:purchase-order', 'tx:purchase-bill', 'tx:payment'])
  assert.deepEqual(of('Stock'), ['tx:transfer', 'tx:stock-count', 'master:items'])
  assert.deepEqual(of('Money'), ['tx:journal', 'tx:claim', 'tx:vat'])
  assert.equal(r.entries.length, 18, 'every screen once: none dropped, none twice')
  assert.equal(new Set(r.entries.map(x => x.key)).size, 18)
})

test('the jargon screens each have a plain line in the menu', () => {
  const tx = (id: string) => TRANSACTIONS.find(x => x.id === id)?.blurb ?? ''
  for (const id of ['goods-receipt', 'landed-cost', 'pdc']) assert.ok(tx(id).length > 10, id)
  for (const id of ['units', 'accounts']) assert.ok((MASTERS.find(x => x.id === id)?.blurb ?? '').length > 10, id)
  const lib = readFileSync(new URL('../src/reports/reportBuilder.ts', import.meta.url), 'utf8')
  for (const p of ['monthly-ageing', 'payables-ageing', 'ledger']) assert.match(lib, new RegExp(`what: '[^']{10,}', target: \\{ page: \\['finance', '${p}'\\]`), p)
})
