import { test } from 'node:test'
import { insideOf } from '../src/lib/oneHome'
import assert from 'node:assert/strict'
import { MODULES, SIMPLE_SECTIONS, defaultPrefs, menuSections } from '../src/lib/store'
import { TRANSACTIONS } from '../src/lib/transactions'
import { MASTERS } from '../src/lib/masters'
import { LIBRARY } from '../src/reports/reportBuilder'

test('every-module menus are the default (13 Dec), in the asked order; the four menus are still a choice', () => {
  assert.equal(defaultPrefs().menu, 'full')
  assert.deepEqual(menuSections(defaultPrefs()), defaultPrefs().sections)
  assert.deepEqual(defaultPrefs().sections.map(s => s.label), ['Masters', 'Transactions', 'Operations', 'Finance & Relationships', 'People', 'Insights', 'Setup'])
  assert.deepEqual(menuSections({ ...defaultPrefs(), menu: 'simple' }).map(s => s.label), ['Masters', 'Transactions', 'Reports', 'Settings'])
})

test('the four menus reach every screen of every module', () => {
  const inMenu = new Set(SIMPLE_SECTIONS.flatMap(s => s.modules))
  const reach = new Set<string>([
    ...TRANSACTIONS.map(x => `${x.module}:${x.page}`),
    ...MASTERS.map(x => `${x.module}:${x.page}`),
    ...LIBRARY.flatMap(a => a.reports).flatMap(r => 'page' in r.target ? [`${r.target.page[0]}:${r.target.page[1]}`] : []),
  ])
  // a statement that is a tab of Financial Statements is reached through it (13 Dec, one home per report)
  const viaHome = (k: string) => { const [m, p] = k.split(':'); const h = insideOf(m, p); return !!h && reach.has(`${h.module}:${h.page}`) }
  // server-only screens reached through a server-only transaction (these tests run as the offline demo, where the screen
  // is hidden): report step 2, Sales › Delivery Notes is the Delivery Note transaction's list on the server
  const serverOnly = new Set(['sales:delivery-notes'])
  const missing = MODULES.filter(m => !inMenu.has(m.id)).flatMap(m => m.pages.map(p => `${m.id}:${p.id}`)).filter(k => !reach.has(k) && !viaHome(k) && !serverOnly.has(k))
  assert.deepEqual(missing, [])
  // and every link points at a real screen
  const real = new Set(MODULES.flatMap(m => m.pages.map(p => `${m.id}:${p.id}`)))
  assert.deepEqual([...reach].filter(k => !real.has(k)), [])
})
