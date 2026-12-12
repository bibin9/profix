/* Round 5 polish (12 Dec ninth-pass findings): the Arabic "New purchase order" button, the raw "group" option in Low
   Stock's Group by, a chart that kept its old width after the window was resized, and the blank page after a new version
   went live. Each check also keeps what was there before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { setLang, t } from '../src/lib/i18n'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { defaultFilters } from '../src/lib/store'
import { REPORTS, reportById } from '../src/reports/defs'
import type { Filters } from '../src/lib/types'
import { RELOAD_KEY, isStaleChunkError, mayReloadOnce, installStaleBuildReload } from '../src/lib/staleBuild'
import { AppErrorBoundary } from '../src/components/AppErrorBoundary'

Object.assign(globalThis, { React })
const inAr = <T>(f: () => T): T => { setLang('ar'); try { return f() } finally { setLang('en') } }

test('the New purchase order button reads in Arabic, and stays the same in English', () => {
  assert.equal(t('New purchase order'), 'New purchase order')
  inAr(() => assert.equal(t('New purchase order'), 'أمر شراء جديد'))
  inAr(() => assert.equal(t('New sales order'), 'أمر بيع جديد', 'the sales order button keeps its Arabic'))
})

const data = seedData()
const idx = buildIndex(data)
const f: Filters = { ...defaultFilters(), branch: 'all', warehouse: 'all' }

test('every Group by option of every report has a column label, so none shows a raw key', () => {
  for (const r of REPORTS) {
    const out = r.build({ idx, f, open: () => {} })
    for (const g of out.groupable) assert.ok(out.cols.some(c => c.key === g && c.label), `${r.id}: Group by "${g}" has a labelled column`)
  }
})

test('Low Stock offers "Stock group" in Group by, hidden as a column until chosen, and keeps its other columns', () => {
  const out = reportById('low-stock')!.build({ idx, f, open: () => {} })
  const col = out.cols.find(c => c.key === 'group')
  assert.equal(col?.label, 'Stock group')
  assert.equal(col?.defaultHidden, true, 'not shown until the user picks it')
  for (const k of ['sku', 'name', 'category', 'brand', 'branch', 'warehouse']) assert.ok(out.cols.some(c => c.key === k), `still has ${k}`)
  assert.deepEqual(out.groupable, ['branch', 'warehouse', 'category', 'brand', 'group'])
})

const css = readFileSync('src/styles.css', 'utf8')
test('chart cards may shrink with the window on every screen size, not only on phones', () => {
  const rule = '.report-top > *, .fc, .card:has(.recharts-responsive-container) { min-width: 0; }'
  const at = css.indexOf(rule)
  assert.ok(at > 0, 'the rule is there')
  assert.ok(at < css.indexOf('@media'), 'it sits before any screen-size block, so it holds on desktop too')
  assert.ok(css.includes('.report-top > *, .profile-grid > *'), 'the phone rule is kept')
})

test('a screen file that failed to load after an update is recognised, and other errors are not', () => {
  assert.ok(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Docs-abc.js')))
  assert.ok(isStaleChunkError(new TypeError('Importing a module script failed.')))
  assert.ok(isStaleChunkError(new Error('error loading dynamically imported module')))
  assert.ok(isStaleChunkError('Unable to preload CSS for /assets/x.css'))
  assert.equal(isStaleChunkError(new Error('Cannot read properties of undefined')), false)
  assert.equal(isStaleChunkError(null), false)
})

test('the page reloads by itself at most once a minute, so a real fault shows the message instead of looping', () => {
  const m = new Map<string, string>()
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } }
  assert.equal(mayReloadOnce(store, 1_000_000), true)
  assert.equal(m.get(RELOAD_KEY), '1000000')
  assert.equal(mayReloadOnce(store, 1_030_000), false, 'not again within a minute')
  assert.equal(mayReloadOnce(store, 1_070_000), true, 'again after a minute')
  assert.equal(mayReloadOnce(undefined), false, 'no storage, no reload')
  const broken = { getItem: () => { throw new Error('blocked') }, setItem: () => {} }
  assert.equal(mayReloadOnce(broken), false)
})

test('Vite\'s failed-preload signal is listened for', () => {
  const seen: string[] = []
  installStaleBuildReload({ addEventListener: (type: string) => { seen.push(type) } } as unknown as Window)
  assert.deepEqual(seen, ['vite:preloadError'])
  const main = readFileSync('src/main.tsx', 'utf8')
  assert.ok(main.includes('installStaleBuildReload()'))
  assert.ok(main.includes('<AppErrorBoundary><App /></AppErrorBoundary>'), 'the whole app is inside the boundary')
})

test('a screen that fails to draw shows a message with Reload instead of a blank page', () => {
  const ok = new AppErrorBoundary({ children: 'fine' })
  assert.equal(ok.render(), 'fine', 'nothing changes while all is well')
  const b = new AppErrorBoundary({ children: 'x' })
  b.state = { error: new Error('boom'), reloading: false }
  const el = b.render() as React.ReactElement<{ 'data-testid': string }>
  assert.equal(el.props['data-testid'], 'app-error')
  const text = JSON.stringify(el)
  assert.ok(text.includes('This screen could not be shown') && text.includes('Reload'))
  const s = new AppErrorBoundary({ children: 'x' })
  s.state = { error: new TypeError('Failed to fetch dynamically imported module'), reloading: false }
  assert.ok(JSON.stringify(s.render()).includes('A new version is available'))
  assert.deepEqual(AppErrorBoundary.getDerivedStateFromError(new Error('e')), { error: new Error('e') })
})
