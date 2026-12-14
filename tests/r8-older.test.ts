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
import { closesMenu, menuBarStep, menuItemStep } from '../src/lib/menuKeys'
import { TRANSACTIONS } from '../src/lib/transactions'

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

test('2: a top menu closes on a pick, a new screen, Escape, a press outside and the keyboard leaving it', () => {
  assert.equal(closesMenu({ kind: 'pick' }), true)
  assert.equal(closesMenu({ kind: 'route', changed: true }), true)
  assert.equal(closesMenu({ kind: 'route', changed: false }), false)
  assert.equal(closesMenu({ kind: 'key', key: 'Escape' }), true)
  assert.equal(closesMenu({ kind: 'key', key: 'ArrowDown' }), false)
  assert.equal(closesMenu({ kind: 'pointer', inside: false }), true)
  assert.equal(closesMenu({ kind: 'pointer', inside: true }), false)
  // the header's Settings button opens and closes the same menu itself
  assert.equal(closesMenu({ kind: 'pointer', inside: false, opener: true }), false)
  assert.equal(closesMenu({ kind: 'focus', inside: false }), true)
  assert.equal(closesMenu({ kind: 'focus', inside: true }), false)
  const shell = src('src/Shell.tsx')
  // a press outside is caught before the page can stop it, for touch as for a mouse
  assert.match(shell, /addEventListener\('pointerdown', h, true\)/)
  assert.match(shell, /nav\?\.addEventListener\('focusout', f\)/)
  // picking an item still closes it (go), and a new screen closes it
  assert.match(shell, /const go = \(r: Parameters<typeof navigate>\[0\]\) => \{ setOpen\(null\); navigate\(r\) \}/)
  assert.match(shell, /closesMenu\(\{ kind: 'route', changed: true \}\)/)
})

test('2: arrows walk a menu, Left and Right move to the menu beside it (mirrored in Arabic)', () => {
  assert.equal(menuItemStep('ArrowDown', -1, 4), 0)
  assert.equal(menuItemStep('ArrowDown', 3, 4), 0)
  assert.equal(menuItemStep('ArrowUp', 0, 4), 3)
  assert.equal(menuItemStep('ArrowUp', -1, 4), 3)
  assert.equal(menuItemStep('Home', 2, 4), 0)
  assert.equal(menuItemStep('End', 0, 4), 3)
  assert.equal(menuItemStep('Enter', 0, 4), null)
  assert.equal(menuItemStep('ArrowDown', 0, 0), null)
  assert.equal(menuBarStep('ArrowRight', 0, 3), 1)
  assert.equal(menuBarStep('ArrowRight', 2, 3), 0)
  assert.equal(menuBarStep('ArrowLeft', 0, 3), 2)
  assert.equal(menuBarStep('ArrowLeft', 0, 3, true), 1)
  assert.equal(menuBarStep('ArrowRight', 1, 3, true), 0)
  assert.equal(menuBarStep('ArrowDown', 1, 3), null)
})

test('2: every Masters and Transactions entry has a one-line description', () => {
  for (const m of MASTERS) assert.ok(m.blurb.trim().length > 0, m.id)
  for (const x of TRANSACTIONS) assert.ok(x.blurb.trim().length > 0, x.id)
  const shell = src('src/Shell.tsx')
  // shown under each entry in the wide menu, and as the hover text in the narrow side menu
  assert.match(shell, /<small className="tn-blurb" aria-hidden>\{t\(m\.blurb\)\}<\/small>/)
  assert.match(shell, /title=\{variant === 'sb' \? t\(m\.blurb\) : undefined\}/)
  assert.match(shell, /title=\{variant === 'sb' \? t\(x\.blurb\) : undefined\}/)
  assert.match(shell, /title=\{t\('Every master list on one page, by area\.'\)\}/)
  setLang('ar')
  try { for (const k of ['Every master list on one page, by area.', 'Every entry screen on one page, by area.', 'Documents waiting for your approval.']) assert.notEqual(t(k), k) } finally { setLang('en') }
})
