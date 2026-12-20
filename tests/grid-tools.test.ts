/* Grid, report and display tools of 20 Dec (from the ServiceDesk screens the user shared). The behaviour on real screens,
   in every role, on desktop and on phone sizes, is in e2e-server/…grid-tools.spec.ts. These checks keep the parts that
   are easy to lose: every status tab of the main lists carries its count, and every new label has its Arabic. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AR, setLang, t } from '../src/lib/i18n'
import { GRID_AR } from '../src/lib/i18n-grid'

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('every status-tab list on the shared list page passes a count for its tabs', () => {
  const s = src('pages/Modules.tsx')
  const tabs = s.match(/tabs=\{\{[^\n]*\}\}/g) ?? []
  assert.ok(tabs.length >= 8, `found ${tabs.length} tabbed lists`)
  for (const x of tabs) assert.match(x, /count:/, x.slice(0, 80))
})

test('the list toolbar keeps every tool it had, and adds Refresh, full screen and Sort by', () => {
  const s = src('pages/Modules.tsx')
  for (const kept of ['g.searchBox', 'g.dateBox', 'list-clear-filters', 'list-count', 'list-select', '<DensityToggle />', 'lc.chooser', 'g.pager'])
    assert.ok(s.includes(kept), `still there: ${kept}`)
  for (const added of ['<RefreshButton />', '<FullViewButton />', '<SortPicker']) assert.ok(s.includes(added), `added: ${added}`)
})

test('a tab keeps its status as its spoken name; the count is beside it, not in it', () => {
  const s = src('pages/Modules.tsx')
  assert.match(s, /className="tab-count" aria-hidden="true"/)
})

test('every new label reads in Arabic', () => {
  setLang('ar')
  try {
    for (const k of Object.keys(GRID_AR)) { assert.ok(AR[k], k); assert.notEqual(t(k), k, k) }
  } finally { setLang('en') }
})

test('Reset display only puts the look back: data, reports and the menu groups are left alone', () => {
  const s = src('Shell.tsx')
  const line = s.split('\n').find(l => l.includes('data-testid="display-reset"') || l.includes("textSize: undefined } })")) ?? ''
  assert.ok(line.includes('textSize: undefined'))
  assert.ok(!/sections:|hidden:|pinned:|quickCreate:|currentUser:|branch:/.test(line), 'leaves menus, user and branch')
})
