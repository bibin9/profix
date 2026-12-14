/* Round 8, older screens (usability review: 7 of 10, Page not found 4; goal 9). Each check also keeps what was there before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MODULES } from '../src/lib/store'
import { MASTERS } from '../src/lib/masters'
import { routeAlias } from '../src/lib/routeAlias'
import { editDistance, isWrongAddress, screenWords, suggestScreens, type ScreenRef } from '../src/lib/notFound'
import { setLang, t } from '../src/lib/i18n'
import { OLDER_AR } from '../src/lib/i18n-older'

const src = (p: string) => readFileSync(p, 'utf8')
// every screen of the app, as the not-found page lists them for a user who may open everything
const SCREENS: ScreenRef[] = MODULES.flatMap(m => m.pages.map(p => {
  const mx = m.id === 'masters' ? MASTERS.find(x => x.id === p.id) : undefined
  const module = mx?.module ?? m.id, page = mx?.page ?? p.id
  return { module, page, label: p.label, area: m.label, text: [p.label, p.id, m.label, module].join(' ') }
}))
const first = (typed: string) => { const s = suggestScreens(typed, SCREENS)[0]; return s && `${s.module}/${s.page}` }

test('1: a wrong address suggests the screens it most likely meant', () => {
  assert.equal(first('#/item'), 'inventory/items')
  assert.equal(first('#/sales/invoce'), 'sales/invoices')
  assert.equal(first('#/finance/bils'), 'finance/bills')
  assert.equal(first('#/quotation'), 'sales/quotations')
  assert.equal(first('#/payrol'), 'hr/payroll')
  assert.equal(first('VAT'), 'finance/vat')
  assert.equal(first('#/stock'), 'inventory/stock')
  assert.equal(first('#/sales/quote'), 'sales/quotations')
  assert.equal(first('#/users'), 'settings/users')
  // a wrong page under a module suggests that module's screens
  const sales = suggestScreens('#/sales/no-such-page', SCREENS)
  assert.ok(sales.length > 0 && sales.every(s => s.module === 'sales'))
  // nothing close: nothing suggested, and at most the number asked for
  assert.deepEqual(suggestScreens('#/zzqx', SCREENS), [])
  assert.deepEqual(suggestScreens('', SCREENS), [])
  assert.equal(suggestScreens('#/stock', SCREENS, 3).length, 3)
  // each screen once
  const keys = suggestScreens('#/customer', SCREENS, 10).map(s => `${s.module}/${s.page}`)
  assert.equal(new Set(keys).size, keys.length)
})

test('1: the matching words drop plurals and treat typos as near misses', () => {
  assert.deepEqual(screenWords('#/sales/Invoices'), ['sale', 'invoice'])
  assert.deepEqual(screenWords('Categories & Brands'), ['category', 'brand'])
  assert.equal(editDistance('invoce', 'invoice'), 1)
  assert.equal(editDistance('same', 'same'), 0)
})

test('1: an address that is no screen shows Page not found; an empty one, #/home and the aliases keep working', () => {
  const isModule = (m: string) => MODULES.some(x => x.id === m)
  const isAlias = (m: string) => !!routeAlias(m)
  assert.equal(isWrongAddress('#/item', isModule, isAlias), true)
  assert.equal(isWrongAddress('#/xyz/abc', isModule, isAlias), true)
  assert.equal(isWrongAddress('#/items/extra', isModule, isAlias), true)
  for (const ok of ['', '#', '#/', '#/home', '#/admin', '#/admin/x', '#/items', '#/sales', '#/sales/no-such-page', '#/reports/home']) assert.equal(isWrongAddress(ok, isModule, isAlias), false, ok)
  const app = src('src/App.tsx')
  assert.match(app, /else if \(wrongAddress\) page = <NotFoundPage \/>/)
  // the module pages still fall back to Page not found as before
  assert.match(src('src/pages/Modules.tsx'), /default: return <NotFoundPage \/>/)
})

test('1: the not-found screen keeps Home, Back and the search, adds the likely screens, in English and Arabic', () => {
  const nf = src('src/components/NotFound.tsx')
  for (const id of ['not-found-home', 'not-found-back', 'not-found-filter', 'not-found-match', 'not-found-pages']) assert.match(nf, new RegExp(`data-testid="${id}"`))
  assert.match(nf, /<GlobalSearch \/>/)
  // Back is always offered now, not only when the tab has a screen before
  assert.doesNotMatch(nf, /\{prev && <button/)
  setLang('ar')
  try {
    for (const k of ['Find a screen by its name', 'e.g. items, invoices, VAT', 'Screens that match', 'Did you mean one of these?', 'No screen is close to this address. Type a name above.', 'Back', 'Go to Home', 'Back to the last page', 'No screen matches'])
      assert.notEqual(t(k), k, k)
  } finally { setLang('en') }
  assert.match(src('src/r8-older.css'), /@media \(max-width: 600px\)[^}]*\.not-found/)
  assert.ok(Object.keys(OLDER_AR).length > 0)
})
