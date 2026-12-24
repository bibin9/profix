/* Grid, report and display tools of 20 Dec (from the ServiceDesk screens the user shared). The behaviour on real screens,
   in every role, on desktop and on phone sizes, is in e2e-server/…grid-tools.spec.ts. These checks keep the parts that
   are easy to lose: every status tab of the main lists carries its count, and every new label has its Arabic. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AR, setLang, t } from '../src/lib/i18n'
import { GRID_AR } from '../src/lib/i18n-grid'
import { SOURCES, kindOf as reportKind, kindsFor, withKind } from '../src/reports/reportBuilder'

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

/* Round 2: per-person settings and column order */
import { moveColumn, orderShown, showColumn, shownColumns } from '../src/lib/columns'
import { settingKey, pickDisplay } from '../src/lib/userSettings'

test('a choice saved before columns could move shows exactly as before', () => {
  const cols = ['no', 'date', 'customer', 'value', 'status'].map(key => ({ key }))
  const chosen = ['no', 'date', 'value', 'status']
  assert.deepEqual(orderShown(shownColumns(cols, new Set(), chosen), chosen), ['no', 'date', 'value', 'status'])
  assert.deepEqual(orderShown(shownColumns(cols, new Set(), null), null), ['no', 'date', 'customer', 'value', 'status'])
})

test('columns move up and down; the first column never moves and nothing goes above it', () => {
  const shown = ['no', 'date', 'customer', 'status']
  assert.deepEqual(moveColumn(shown, 'status', -1), ['no', 'date', 'status', 'customer'])
  assert.deepEqual(moveColumn(shown, 'date', -1), shown)
  assert.deepEqual(moveColumn(shown, 'no', 1), shown)
  assert.deepEqual(moveColumn(shown, 'status', 1), shown)
  const cols = ['no', 'date', 'customer', 'status'].map(key => ({ key }))
  const moved = ['no', 'status', 'customer', 'date']
  assert.deepEqual(orderShown(shownColumns(cols, new Set(), moved), moved), moved)
})

test('a column shown again goes back near its own place and keeps the others in their order', () => {
  const all = ['no', 'date', 'customer', 'value', 'status']
  assert.deepEqual(showColumn(all, ['no', 'date', 'status'], 'value'), ['no', 'date', 'value', 'status'])
  assert.deepEqual(showColumn(all, ['no', 'status', 'date'], 'customer'), ['no', 'status', 'date', 'customer'])
  assert.deepEqual(showColumn(all, ['no'], 'date'), ['no', 'date'])
})

test('setting names are ones the server takes, whatever a list is called', () => {
  const ok = /^[a-z][a-z0-9-]{0,30}(\.[a-z0-9-]{1,60})?$/
  for (const id of ['quotations', 'goods-receipts-grn-', 'Purchase Bills', 'supplier-quotes-rfq-', 'x'.repeat(90), 'مشتريات']) assert.match(settingKey('listcols', id), ok, id)
  assert.equal(settingKey('display'), 'display')
})

test('only display choices travel with the login: never the branch, the menus or the language', () => {
  const d = pickDisplay({ navLayout: 'sidebar', dark: true, textSize: 'large', branch: 'b1', sections: [], lang: 'ar', currentUser: 'u1', hidden: [] })
  assert.deepEqual(Object.keys(d).sort(), ['dark', 'navLayout', 'textSize'])
})

/* Round 3: a filter under each column heading */
import { matchCell, pickValues, kindOf } from '../src/lib/colFilter'

test('number filters: more than, less than, equal, from-to, and digits found in the figure', () => {
  const n = (v: number, f: string) => matchCell('number', v, v.toLocaleString('en-GB', { minimumFractionDigits: 2 }), f)
  assert.ok(n(1500, '>1000')); assert.ok(!n(900, '>1000'))
  assert.ok(n(50, '<=50')); assert.ok(!n(50.01, '<=50'))
  assert.ok(n(0, '=0')); assert.ok(n(12_345.5, '12,345.50') || n(12_345.5, '12345'))
  assert.ok(n(250, '100-500')); assert.ok(n(250, '500 to 100')); assert.ok(!n(99, '100-500'))
  assert.ok(n(-20, '<0')); assert.ok(n(1250, '125'), 'digits inside the figure')
  assert.ok(matchCell('number', 0.25, '25.0%', '>20', true), 'a percentage reads as shown')
})

test('word and date filters: every word, any order; part of a date as shown or typed', () => {
  assert.ok(matchCell('text', 'Al Majaz Electrical Works', 'Al Majaz Electrical Works', 'majaz works'))
  assert.ok(!matchCell('text', 'Al Majaz Electrical Works', 'Al Majaz Electrical Works', 'majaz trading'))
  assert.ok(matchCell('text', null, '', ''), 'an empty box lets every row through')
  assert.ok(matchCell('date', '2026-12-20', '20 Dec 2026', 'Dec'))
  assert.ok(matchCell('date', '2026-12-20', '20 Dec 2026', '2026-12'))
  assert.ok(!matchCell('date', '2026-11-20', '20 Nov 2026', 'Dec'))
})

test('a column with few values gets a pick list; many values, or numbers, keep a box', () => {
  assert.deepEqual(pickValues(['Sent', 'Draft', 'Sent', '', null, 'Accepted']), ['Accepted', 'Draft', 'Sent'])
  assert.equal(pickValues(['A']), null, 'one value is nothing to pick from')
  assert.equal(pickValues(Array.from({ length: 12 }, (_, i) => `C${i}`)), null)
  assert.equal(pickValues([1, 2, 3]), null)
  assert.equal(kindOf('aed'), 'number'); assert.equal(kindOf('date'), 'date'); assert.equal(kindOf(undefined), 'text')
})

test('the list page offers column filters and Mine, and Clear filters empties every filter', () => {
  const s = src('pages/Modules.tsx')
  assert.ok(s.includes('{g.colFilters.toggle}'))
  assert.match(s, /onClick=\{\(\) => \{ g\.setQ\(''\); g\.setPreset\('All dates'\); g\.colFilters\.clear\(\); setMineOn\(false\) \}\}/)
  assert.equal((s.match(/mine=\{r =>/g) ?? []).length, 3, 'Enquiries, Quotations and Purchase Orders')
})

test('reports keep Hide filters and add the side arrow and its tab, with Arabic for both', () => {
  const s = src('reports/ReportView.tsx')
  for (const kept of ['report-filters-hide', 'report-filters-toggle', 'rv-filters-off']) assert.ok(s.includes(kept), `still there: ${kept}`)
  for (const added of ['report-filters-slide"', 'report-filters-slide-open']) assert.ok(s.includes(added), `added: ${added}`)
  setLang('ar'); try { for (const k of ['Slide the filters away', 'Slide the filters back']) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})
test('the Report Builder opens step by step, keeps the drag-and-drop layout one click away, and slides its settings panel', () => {
  const s = readFileSync('src/reports/Builder.tsx', 'utf8')
  // the drag-and-drop layout and its zones are all still there (nothing removed)
  for (const kept of ['rb-design', 'rb-zone-columns', 'rb-zone-filters', 'rb-zone-sort', 'rb-levels', 'rb-footer', 'rb-pivot', 'rb-matrix-on', 'rb-chart-of', 'rb-source', 'rb-fields']) assert.ok(s.includes(kept), `kept: ${kept}`)
  // the steps are the default, and the choice is remembered
  assert.match(s, /localStorage\.getItem\(VIEW_KEY\) === 'design' \? 'design' : 'steps'/)
  assert.match(s, /useState<number\[\]>\(\[1\]\)/, 'only Step 1 starts open')
  for (const added of ['rb-steps', 'rb-view-steps', 'rb-view-design', 'rb-avail', 'rb-display', 'rb-cols-add', 'rb-cols-remove', 'rb-cols-up', 'rb-cols-down', 'rb-s-add-filter', 'rb-s-group', 'rb-s-shape-normal', 'rb-s-chart', 'rb-run', 'rb-cancel', 'testid="rb-side"', 'id="rb-result"']) assert.ok(s.includes(added), `added: ${added}`)
  const slide = readFileSync('src/components/Slide.tsx', 'utf8')
  for (const part of ['`${testid}-slide`', '`${testid}-open`']) assert.ok(slide.includes(part), `the shared arrow and tab: ${part}`)
  setLang('ar'); try {
    for (const k of ['Select columns to display', 'Available columns', 'Display columns', 'Filter options', 'Select column to group', 'Select summary type', 'Charts', 'Run report', 'Step by step', 'Drag and drop', 'Slide the settings panel away', 'Slide the settings panel back', 'Hold Ctrl (or Shift) and click to pick several. Double-click a column to move it across.']) assert.notEqual(t(k), k, k)
  } finally { setLang('en') }
})

test('the first page of the Report Builder: each kind of report opens ready to run, for every list it is offered for', () => {
  for (const s of SOURCES) {
    const base = { id: '', name: 'x', source: s.id, columns: s.defaults, conds: [], groupBy: '', chart: 'none' as const }
    assert.equal(reportKind(base), 'list', s.id)
    for (const k of kindsFor(s)) {
      const made = withKind(base, k)
      assert.equal(reportKind(made), k, `${s.id} as ${k}`)
      assert.deepEqual(made.columns, base.columns, `${s.id} as ${k} keeps its columns`)
      const known = (key?: string) => s.fields.some(f => f.key === key)
      if (k === 'summary') assert.ok(known(made.groupBy), `${s.id}: grouped by a real field`)
      if (k === 'matrix') { assert.ok(known(made.matrix!.rows) && known(made.matrix!.cols)); assert.notEqual(made.matrix!.rows, made.matrix!.cols, `${s.id}: two different fields`) }
      if (k === 'month') { assert.ok(s.dateField, `${s.id}: months need a date`); assert.ok(known(made.pivot!.measure)) }
      // the same kind again changes nothing, and going back to a list clears it
      assert.equal(withKind(made, k), made)
      assert.equal(reportKind(withKind(made, 'list')), 'list')
    }
    if (!s.dateField) assert.ok(!kindsFor(s).includes('month'), s.id)
  }
  // a report set up by hand keeps its own grouping when its kind is not changed
  const own = { id: 'r1', name: 'Mine', source: 'sales-invoices', columns: ['no'], conds: [], groupBy: 'branch', chart: 'pie' as const }
  assert.equal(withKind(own, 'summary').groupBy, 'branch')
})
