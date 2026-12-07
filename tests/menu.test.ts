import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODULES, SIMPLE_SECTIONS, defaultPrefs, menuSections } from '../src/lib/store'
import { TRANSACTIONS } from '../src/lib/transactions'
import { MASTERS } from '../src/lib/masters'
import { LIBRARY } from '../src/reports/builder'

test('simple menu is the default: Masters, Transactions, Reports, Settings', () => {
  assert.equal(defaultPrefs().menu, 'simple')
  assert.deepEqual(menuSections(defaultPrefs()).map(s => s.label), ['Masters', 'Transactions', 'Reports', 'Settings'])
  assert.deepEqual(menuSections({ ...defaultPrefs(), menu: 'full' }), defaultPrefs().sections)
})

test('the four menus reach every screen of every module', () => {
  const inMenu = new Set(SIMPLE_SECTIONS.flatMap(s => s.modules))
  const reach = new Set<string>([
    ...TRANSACTIONS.map(x => `${x.module}:${x.page}`),
    ...MASTERS.map(x => `${x.module}:${x.page}`),
    ...LIBRARY.flatMap(a => a.reports).flatMap(r => 'page' in r.target ? [`${r.target.page[0]}:${r.target.page[1]}`] : []),
  ])
  const missing = MODULES.filter(m => !inMenu.has(m.id)).flatMap(m => m.pages.map(p => `${m.id}:${p.id}`)).filter(k => !reach.has(k))
  assert.deepEqual(missing, [])
  // and every link points at a real screen
  const real = new Set(MODULES.flatMap(m => m.pages.map(p => `${m.id}:${p.id}`)))
  assert.deepEqual([...reach].filter(k => !real.has(k)), [])
})
