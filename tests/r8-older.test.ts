/* Round 8, older screens (usability review: 7 of 10, Page not found 4; goal 9). Each check also keeps what was there before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MODULES } from '../src/lib/store'
import { MASTERS } from '../src/lib/masters'
import { routeAlias } from '../src/lib/routeAlias'
import { editDistance, isWrongAddress, screenWords, suggestScreens, type ScreenRef } from '../src/lib/notFound'
import { setLang, t, tf, tCount, tTotalRows } from '../src/lib/i18n'
import { OLDER_AR, OLDER_COUNT_AR } from '../src/lib/i18n-older'
import { QUOTE_ACTION_TABS, QUOTE_TAB_KEY, actionTab, rememberedTab } from '../src/lib/startTab'
import { pendingHint, zeroPriceLines } from '../src/lib/docFacts'
import { quoteSalesman } from '../src/lib/salesmanShown'
import { monthLabel } from '../src/lib/util'
import { counterpartWords, supplierRatingLine } from '../src/lib/partyWords'
import { sectionIndex } from '../src/lib/sectionIndex'
import { PERM_AREAS, permGroups, permTally, roleUserCount } from '../src/lib/roleSummary'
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

// ---------- 3. Enquiries and Quotations lists ----------
test('3: an empty list shows one picture, not the table picture and the empty state together', () => {
  const dt = src('src/components/DataTable.tsx')
  assert.match(dt, /const hasArt = \(empty: ReactNode\) => isValidElement\(empty\) && empty\.type === EmptyState/)
  assert.match(dt, /className=\{cx\('empty-cell', hasArt\(empty\) && 'has-art'\)\}/)
  assert.match(src('src/r8-older.css'), /\.dt \.empty-cell\.has-art::before \{ content: none; \}/)
  assert.match(src('src/App.tsx'), /import '\.\/r8-older\.css'/)
})

test('3: Quotations open on the tab that needs action, and keep the tab last picked', () => {
  const counts = (c: Record<string, number>) => (tb: string) => c[tb] ?? 0
  assert.equal(actionTab(QUOTE_ACTION_TABS, counts({ Accepted: 3, All: 3 }), 'All'), 'All')
  assert.equal(actionTab(QUOTE_ACTION_TABS, counts({ Sent: 1, Accepted: 3, All: 4 }), 'All'), 'Sent')
  assert.equal(actionTab(QUOTE_ACTION_TABS, counts({ Draft: 2, Sent: 1, All: 3 }), 'All'), 'Draft')
  assert.equal(actionTab(QUOTE_ACTION_TABS, counts({ 'Awaiting approval': 1, Sent: 1, All: 2 }), 'All'), 'Awaiting approval')
  assert.ok(!(QUOTE_ACTION_TABS as readonly string[]).includes('Accepted'))
  // the remembered tab: only one of the list's tabs counts
  const store = new Map<string, string>()
  const g = globalThis as unknown as { sessionStorage?: unknown }
  const had = g.sessionStorage
  g.sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
  try {
    const tabs = ['Draft', 'Sent', 'All'] as const
    assert.equal(rememberedTab(QUOTE_TAB_KEY, tabs), null)
    store.set(QUOTE_TAB_KEY, 'Sent')
    assert.equal(rememberedTab(QUOTE_TAB_KEY, tabs), 'Sent')
    store.set(QUOTE_TAB_KEY, 'Gone')
    assert.equal(rememberedTab(QUOTE_TAB_KEY, tabs), null)
    assert.equal(rememberedTab(undefined, tabs), null)
  } finally { g.sessionStorage = had }
  const mod = src('src/pages/Modules.tsx')
  assert.match(mod, /useStartTab\(actionTab\(QUOTE_ACTION_TABS, qCount, QUOTE_START_TAB\), QT_TABS, qCount, QUOTE_TAB_KEY\)/)
  // the columns stay the same on every tab (judged on all quotations)
  assert.match(mod, /colRows=\{all/)
})

test('3: list counts read "1 record", "2 records", with Arabic count forms', () => {
  assert.equal(tCount(1, 'record', 'records'), '1 record')
  assert.equal(tCount(2, 'record', 'records'), '2 records')
  assert.equal(tCount(1, 'entry', 'entries'), '1 entry')
  assert.equal(tCount(1, 'person', 'people'), '1 person')
  assert.equal(tTotalRows(1), 'Total (1 row)')
  setLang('ar')
  try {
    for (const k of Object.keys(OLDER_COUNT_AR)) {
      const one = tCount(1, k, k + 's'), two = tCount(2, k, k + 's'), five = tCount(5, k, k + 's')
      assert.ok(!/[a-z]/.test(one + two + five), k)
      assert.notEqual(one, two)
    }
  } finally { setLang('en') }
  // the lists that read "1 leads", "1 documents" and the like now count with tCount
  const bad = /\{[\w.]+\.length\} (leads|activities|documents|requests|employees|entries|screens|rates|lists|bills|lines)\b/
  for (const f of ['Crm', 'HR', 'ServerHr', 'Approvals', 'Trade', 'Masters', 'Finance']) assert.doesNotMatch(src(`src/pages/${f}.tsx`), bad, f)
})

// ---------- 4. Sales invoices ----------
test('4: the open (eye) button stays on the card line at phone width', () => {
  const dt = src('src/components/DataTable.tsx')
  assert.match(dt, /acts\.length > 0 && 'has-key'/)
  assert.match(dt, /actsOf\(r\)\.length > 1 && 'row-acts-more'/)
  const css = src('src/r8-older.css')
  assert.match(css, /td\.card-more-cell \{ flex: 1 1 calc\(100% - 96px\)/)
  assert.match(css, /white-space: nowrap; margin-inline-start: auto/)
})

test('4: posting with a line at a price of 0 asks to confirm, and never blocks', () => {
  assert.deepEqual(zeroPriceLines([{ sku: 'A', qty: 1, amount: 10, disc: 100 }, { sku: 'B', qty: 1, amount: 10, disc: 10 }]), [{ no: 1, sku: 'A' }])
  assert.deepEqual(zeroPriceLines([{ sku: 'A', qty: 1, amount: 0 }, { sku: '', qty: 1, amount: 0 }, { sku: 'C', qty: 0, amount: 0 }]), [{ no: 1, sku: 'A' }])
  const docs = src('src/drawers/Docs.tsx')
  assert.match(docs, /const post = \(\) => \{ if \(zeroWarn\) \{ setZeroAsk\('post'\); return \} save2\(false\) \}/)
  assert.match(docs, /const postAndInvoice = \(\) => \{ if \(zeroInvWarn\) \{ setZeroAsk\('invoice'\); return \} save2\(true\) \}/)
  assert.match(docs, /onClick=\{postAndInvoice\} data-testid="so-save-invoice"/)
  assert.match(docs, /<Modal ask title="Post with a price of 0\?"/)
  assert.match(docs, /data-testid="zero-price-confirm">Post anyway</)
  assert.match(docs, /save2\(k === 'invoice'\)/)
  setLang('ar')
  try { for (const k of ['Post with a price of 0?', 'Check the price', 'Free items are allowed. Check the price if this is a mistake.', 'Post anyway']) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})

test('4: the Sales invoices subtitle reads in Arabic, in the demo and the server wording', () => {
  const demo = "Sales invoices: raised directly with New invoice (stock issued at once) or from a sales order's delivery. Values include 5% VAT (demo scope)."
  const server = "Sales invoices: raised directly with New invoice (the goods leave at once if you may deliver, else when Warehouse delivers them) or from a sales order's delivery. Values include 5% VAT."
  assert.ok(src('src/pages/Modules.tsx').includes(`sub={SERVER ? "${server}" : "${demo}"}`))
  setLang('ar')
  try { for (const k of [demo, server]) { assert.notEqual(t(k), k); assert.ok(!/[a-z]{3}/.test(t(k).replace(/VAT|New invoice/g, '')), t(k)) } } finally { setLang('en') }
})

// ---------- 5. Company Profile ----------
test('5: Company Profile has a small index of its sections', () => {
  assert.deepEqual(sectionIndex(['Company details', ' Company  logo ', '', null, 'Company details', 'Danger zone']).map(e => [e.label, e.at]),
    [['Company details', 0], ['Company logo', 1], ['Danger zone', 5]])
  assert.deepEqual(sectionIndex([]), [])
  const st = src('src/pages/Settings.tsx')
  assert.match(st, /<SectionIndex testid="company-index" \/>\s*\n\s*<div className="settings-grid">/)
  assert.match(src('src/components/SectionIndex.tsx'), /scrollIntoView/)
})

test('5: bank details and the demo VAT line read as examples; saved data and fields stay', () => {
  const st = src('src/pages/Settings.tsx')
  // the fields and what they save are unchanged
  for (const k of ["s('printBank')", "s('printNotes')", 'data-testid="company-print-bank"', 'data-testid="company-vat-note"']) assert.ok(st.includes(k), k)
  assert.match(st, /!f\.printBank\?\.trim\(\) && <p[^>]*data-testid="company-bank-example"/)
  assert.ok(!st.includes('% for illustration.'))
  assert.match(st, /tf\('Example only: this demo shows amounts in \{cc\} and VAT at \{pct\}%\. It is not a setting\./)
  assert.match(src('src/r8-older.css'), /\.ph-hint\.ph-hint::placeholder \{ opacity: \.55; \}/)
  setLang('ar')
  try { for (const k of ['On this page', 'The grey lines in the box are only an example. Type your own bank details.', 'Example only: this demo shows amounts in {cc} and VAT at {pct}%. It is not a setting. VAT returns, corporate tax and post-dated cheques are under Finance.']) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})

// ---------- 6. Users & Roles ----------
test('6: each role shows how many rights it has, groups fold, and a role no one has reads Not in use', () => {
  const ids = ['reports', 'inventory', 'procurement', 'sales', 'finance', 'crm', 'hr', 'settings', 'pos-x']
  const g = permGroups(ids)
  assert.deepEqual(g.map(x => x.id), ['selling', 'buying', 'money', 'setup', 'other'])
  assert.deepEqual(g[0]!.modules, ['sales', 'crm'])
  assert.deepEqual(g.at(-1)!.modules, ['pos-x'])
  // every grid module sits in exactly one group
  assert.equal(g.reduce((n, x) => n + x.modules.length, 0), ids.length)
  assert.deepEqual(permGroups(['sales']).map(x => x.id), ['selling'])
  const acts = ['view', 'create', 'post', 'export']
  assert.deepEqual(permTally({ sales: ['view', 'create'], crm: ['view'], finance: ['view'] }, ['sales', 'crm'], acts), { on: 3, of: 8 })
  assert.deepEqual(permTally({}, ids, acts), { on: 0, of: 36 })
  assert.equal(roleUserCount([{ roleId: 'sales' }, { roleId: 'sales' }, { roleId: 'hr' }], 'sales'), 2)
  assert.equal(roleUserCount([{ roleId: 'hr' }], 'auditor'), 0)
  assert.equal(tf('{name}: {on} of {of} permissions', { name: 'Sales', on: 14, of: 40 }), 'Sales: 14 of 40 permissions')
  const u = src('src/pages/Users.tsx')
  // display only: the boxes, their labels and the save path are as before
  assert.match(u, /aria-label=\{`\$\{role\.name\} \$\{a\} \$\{m\.label\}`\}/)
  assert.match(u, /onChange=\{\(\) => togglePerm\(role, m\.id, a\)\}/)
  assert.match(u, /data-testid="role-summary"/)
  assert.match(u, /aria-expanded=\{open\} onClick=\{\(\) => fold\(g\.id\)\}/)
  assert.match(u, /roleUserCount\(data\.users, r\.id\) === 0 && <span className="role-unused small"/)
  setLang('ar')
  try { for (const k of ['Not in use', 'Not in use: no user has this role yet.', '{name}: {on} of {of} permissions', ...PERM_AREAS.map(a => a.label)]) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})

// ---------- 7. Bill and quotation forms ----------
test("7: the bill form's hint is about the supplier's invoice, not a customer's LPO", () => {
  assert.doesNotMatch(pendingHint('bill'), /LPO|customer/)
  assert.match(pendingHint('bill'), /supplier's invoice/)
  // the other forms keep their hints
  assert.match(pendingHint('sell'), /customer's LPO/)
  assert.match(pendingHint('buy'), /supplier's quotation or invoice/)
  const books = src('src/drawers/Books.tsx')
  assert.match(books, /export function BillNew[\s\S]{0,300}usePendingFiles\('bill'\)/)
  assert.match(books, /label="Supplier invoice no\." required=\{server\} hint=\{tx\("The number printed on the supplier's own invoice"\)\}/)
  setLang('ar')
  try { for (const k of [pendingHint('bill'), "The number printed on the supplier's own invoice"]) { assert.notEqual(t(k), k); assert.doesNotMatch(t(k), /العميل/) } } finally { setLang('en') }
})

test('7: the quotation form says the salesman, Not tagged when there is none; the order form offers Not tagged', () => {
  assert.deepEqual(quoteSalesman(undefined, false), { key: 'Not tagged until you pick the customer.' })
  assert.deepEqual(quoteSalesman(undefined, true), { key: 'Not tagged: the customer has no salesman.' })
  assert.equal(tf(quoteSalesman('Ravi', true).key, quoteSalesman('Ravi', true).vars!), "Ravi, the customer's salesman")
  assert.match(src('src/drawers/Quotes.tsx'), /data-testid="qn-salesman"/)
  assert.match(src('src/drawers/Docs.tsx'), /testid="so-salesman"[^>]*><option value="">\{tx\('Not tagged'\)\}<\/option>/)
  setLang('ar')
  try { for (const k of ['Not tagged until you pick the customer.', 'Not tagged: the customer has no salesman.', "{name}, the customer's salesman"]) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})

// ---------- 8. Arabic Home ----------
test('8: Home charts work out their month and group names again when the language changes', () => {
  const hd = src('src/reports/home/HomeDash.tsx')
  assert.match(hd, /salesMarginMonths\(p\.scope, 6, only\), \[p\.scope, only, lang\]\)/)
  assert.match(hd, /donut \}\), \[p\.scope, p\.range, b\.dim, measure, p\.sel, p\.cfg\.top, donut, lang\]\)/)
  assert.match(hd, /inventoryBy\(p\.scope, by, p\.sel, p\.cfg\.top \?\? \(donut \? 6 : 8\)\), \[p\.scope, by, p\.sel, p\.cfg\.top, donut, lang\]\)/)
  assert.match(hd, /count: d\.count \}\)\), \[r, getLang\(\)\]\)/)
  // the months themselves read in Arabic
  setLang('ar')
  try { assert.equal(monthLabel('2026-07'), 'يوليو 26'); for (const k of ['Not set', 'Others', 'location below reorder', 'locations below reorder', 'Gross margin %']) assert.notEqual(t(k), k, k) } finally { setLang('en') }
})

test("8: the margin chart's first and last dot have room inside the panel; both panels line up", () => {
  const hd = src('src/reports/home/HomeDash.tsx')
  const side = Number(hd.match(/const M6_SIDE = (\d+)/)?.[1])
  // the dot grows to r 6 on hover, plus a pixel of edge
  assert.ok(side >= 7, String(side))
  assert.match(hd, /<BarChart data=\{data\} syncId=\{`m6-\$\{p\.cfg\.id\}`\} margin=\{\{ top: 18, right: M6_SIDE, bottom: 0, left: M6_SIDE \}\}/)
  assert.match(hd, /<LineChart data=\{data\} syncId=\{`m6-\$\{p\.cfg\.id\}`\} margin=\{\{ top: 14, right: M6_SIDE, bottom: 6, left: M6_SIDE \}\}/)
  assert.match(hd, /activeDot=\{\{ r: 6 \}\}/)
})

test('8: the supplier panel reads in Arabic: section counts, rating line and the Also a customer box', () => {
  const c = { onTime: 0.9, fill: 0.85, quality: null, priceVar: 0.031 }
  assert.equal(supplierRatingLine(c), 'On time 90% · filled 85% · price +3% against standard cost, over the last 12 months.')
  assert.equal(supplierRatingLine({ ...c, quality: 0.7, priceVar: -0.02 }), 'On time 90% · filled 85% · quality 70% · price -2% against standard cost, over the last 12 months.')
  assert.equal(counterpartWords('customers').also, 'Also a customer')
  assert.equal(counterpartWords('suppliers').also, 'Also a supplier')
  // the page lists invoices and orders in Transactions, whose heading and count are translated (one page per record, 25 Dec)
  const m = src('src/drawers/PartySections.tsx')
  assert.match(src('src/drawers/ProfileParts.tsx'), /<Section title=\{`\$\{tx\('Transactions'\)\} \(\$\{of\.rows\.length\}\)`\}/)
  assert.ok(!m.includes('`Also a ${otherLabel}?`'))
  setLang('ar')
  try {
    assert.ok(!/[a-z]{3}/.test(supplierRatingLine(c)), supplierRatingLine(c))
    for (const side of ['customers', 'suppliers'] as const) for (const k of Object.values(counterpartWords(side))) assert.notEqual(t(k), k, k)
    assert.equal(tf('Purchase orders ({n})', { n: 3 }).includes('أوامر الشراء'), true)
    assert.notEqual(t('No purchase orders in the last 12 months, so no rating yet.'), 'No purchase orders in the last 12 months, so no rating yet.')
  } finally { setLang('en') }
})

// ---------- 9. Phones, 390 px ----------
test('9: Quotations show as a compact card on a phone, like the other sales lists', () => {
  const mod = src('src/pages/Modules.tsx')
  const q = mod.slice(mod.indexOf('function Quotations()'), mod.indexOf('function ShareBar'))
  for (const [k, role] of [['no', 'title'], ['customer', 'party'], ['value', 'amount'], ['status', 'status']]) assert.match(q, new RegExp(`key: '${k}'[^}]*card: '${role}'`), k)
  // every column is still there (the rest goes under More on the card)
  for (const k of ['date', 'valid', 'owner', 'enquiry', 'so']) assert.match(q, new RegExp(`\\{ key: '${k}', label: `), k)
  assert.match(src('src/components/DataTable.tsx'), /const rowCards = !!onRowClick && !groupBy && !phoneStack && cols\.some\(c => c\.card\)/)
})

test('9: the sales order panel and list tabs stay inside a 390 px screen', () => {
  const css = src('src/r8-older.css')
  const phone = css.slice(css.indexOf('/* 9. Phones'))
  assert.match(phone, /@media \(max-width: 600px\)/)
  assert.match(phone, /\.toolbar \.seg\[role="tablist"\] \{ max-width: 100%; flex-wrap: wrap; \}/)
  assert.match(phone, /\[data-testid="so-release-box"\] input \{ min-width: 0 !important; flex: 1 1 100%; \}/)
  assert.match(phone, /\.drawer \.aside-row b \{ min-width: 0; overflow-wrap: anywhere; \}/)
  // the release box is the one the panel draws, with the fixed width this overrides
  assert.match(src('src/drawers/Docs.tsx'), /data-testid="so-release-box"/)
})
