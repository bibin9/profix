import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test, expect, type Locator, type Page } from '@playwright/test'

/* Developer fix brief of 26 Dec, PF8-001 to PF8-010 (PF8-008, the workflow panels, is zzzzzz-workflow-panel-focus.spec.ts):
   one action for each document on a customer and a supplier, one link to each screen on a module home and in a menu row, names
   that match what is on screen, real lists, no nameless sort button, readable stage hints, a pipeline the keyboard can scroll,
   a UAE TRN however it is typed, and a named Featured group. The normal Save workflow is used: no test-only switches. */
test.use({ storageState: { cookies: [], origins: [] } })
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who = 'layla') => {
  await page.context().clearCookies()
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: 'Profix-e2e-2026' } }); expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(250) }
const go = async (page: Page, to: string) => { await page.goto('about:blank'); await page.goto(`/#/${to}`); /* a report opens with the menus folded */ await expect(page.getByTestId('user-menu').or(page.getByTestId('full-view-exit')).filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 }); await settle(page) }
const prefs = (page: Page, v: object) => page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), v)
/** What axe finds for these rules, as "rule: element". */
const axe = async (page: Page, rules: string[], within = 'body') => {
  await page.evaluate(AXE)
  return page.evaluate(async ([rules, within]) => {
    const run = (window as unknown as { axe: { run: (on: string, o: object) => Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } }).axe
    return (await run.run(within as string, { runOnly: { type: 'rule', values: rules } })).violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.html.slice(0, 160)}`))
  }, [rules, within] as const)
}
const NAMES = ['label-content-name-mismatch', 'button-name', 'aria-prohibited-attr', 'listitem', 'list', 'aria-required-children', 'aria-required-parent']

for (const [who, customer, supplier] of [
  ['layla', ['Enquiry', 'Quotation', 'Sales order', 'Delivery note', 'New invoice', 'Receipt', 'Sales return'], ['New purchase order', 'Goods receipt', 'Bill', 'Payment', 'Purchase return']],
  ['aisha', ['Enquiry', 'Quotation', 'Sales order', 'New invoice'], []],
  ['arjun', ['Receipt', 'Sales return'], ['Bill', 'Payment']],
] as [string, string[], string[]][]) {
  test(`PF8-001: ${who} finds each document once on a customer and a supplier, wide and on a phone with More open`, async ({ page }) => {
    await signIn(page, who)
    for (const [list, wanted] of [['crm/customers', customer], ['crm/suppliers', supplier]] as const) for (const width of [1440, 390]) {
      if (!wanted.length) continue
      await page.setViewportSize({ width, height: 900 })
      await go(page, list)
      await page.locator('table.dt tbody tr.clickable, table.dt tbody tr[tabindex]').first().click()
      const panel = page.locator('aside.drawer').last()
      await expect(panel.getByTestId('profile')).toBeVisible()
      await settle(page)
      for (const id of ['drawer-foot-more', 'foot-more']) { const more = panel.getByTestId(id); if (await more.count() && await more.isVisible() && await more.getAttribute('aria-expanded') !== 'true') await more.click() }
      if (width === 390) await expect(panel.locator('[data-testid$="foot-more"][aria-expanded="true"]'), 'More is open').not.toHaveCount(0)
      const said = await panel.locator('button').evaluateAll(l => l.filter(e => e.getClientRects().length > 0).map(e => e.textContent!.trim()))
      for (const w of wanted) expect(said.filter(x => x === w), `${who} ${list} ${width}: ${w}`).toHaveLength(1)
      const other = [...customer, ...supplier, 'Receive payment', 'Pay supplier'].filter(x => !wanted.includes(x))
      expect(said.filter(x => other.includes(x)), `${who} ${list} ${width}`).toEqual([])
      await shot(page, `pf8-001-${who}-${list.split('/')[1]}-${width}`)
    }
  })
}

test('PF8-001: a document started from a customer or supplier has that very party in it', async ({ page }) => {
  await signIn(page)
  for (const [list, start] of [['crm/customers', 'New invoice'], ['crm/customers', 'Quotation'], ['crm/suppliers', 'New purchase order'], ['crm/suppliers', 'Bill']] as const) {
    await go(page, list)
    await page.locator('table.dt tbody tr.clickable, table.dt tbody tr[tabindex]').nth(1).click()
    const panel = page.locator('aside.drawer').last(), name = (await panel.locator('h2').first().innerText()).split('\n')[0]!.replace(/^(M\/s|Mr|Mrs|Ms|Miss|Dr|Eng)\.? /, '').trim()
    await panel.getByRole('button', { name: start, exact: true }).click()
    const form = page.locator('aside.drawer').last()
    await expect.poll(() => form.locator('select').evaluateAll(l => (l as HTMLSelectElement[]).map(s => s.selectedOptions[0]?.textContent ?? '').join(' | '))).toContain(name)
  }
})

/** Where each button of a set goes. */
const targets = async (page: Page, home: string, sel: string) => {
  const out: [string, string][] = [], n = await page.locator(sel).count()
  for (let i = 0; i < n; i++) {
    const b = page.locator(sel).nth(i), label = (await b.locator('b').count() ? await b.locator('b').first().innerText() : await b.innerText()).trim()
    await b.click(); await page.waitForTimeout(40)
    out.push([label, await page.evaluate(() => location.hash)])
    await page.evaluate(h => { location.hash = h }, `#/${home}/home`); await expect(page.getByTestId(`ws-${home}`)).toBeVisible()
  }
  return out
}
for (const m of ['inventory', 'procurement', 'sales', 'finance', 'hr', 'projects']) {
  test(`PF8-002: ${m} home links each screen once, and still reaches every one`, async ({ page }) => {
    await signIn(page); await go(page, `${m}/home`)
    const links = [...await targets(page, m, '.ws-short'), ...await targets(page, m, '.ws-linkcard:not(:has(button[data-testid^="ws-new-"])) .link')]
    const screens = links.filter(([, to]) => !to.startsWith('#/reports/builder')).map(([, to]) => to.split('?')[0])
    expect(screens.filter((x, i) => screens.indexOf(x) !== i), JSON.stringify(links)).toEqual([])
    const names = links.map(([l]) => l)
    expect(names.filter((x, i) => names.indexOf(x) !== i)).toEqual([])
    // every screen of the module's own page list is on the home (a statement through Financial Statements, a register through its page)
    if (m === 'finance') { for (const s of ['Trial Balance', 'Balance Sheet', 'Budget vs Actual', 'Profit & Loss by Cost Centre']) expect(names).not.toContain(s); expect(names).toContain('Financial Statements') }
    if (m === 'inventory') for (const s of ['Items', 'Transfers', 'Opening Stock', 'Item Variants', 'Quality Inspections']) expect(names).toContain(s)
    // Open as report is kept, beside the tile
    if (m === 'sales') { await page.getByTestId('ws-report-invoices').click(); await expect(page).toHaveURL(/reports\/builder/) }
    await go(page, `${m}/home`); await shot(page, `pf8-002-home-${m}`)
  })
}

test('PF8-002: a row of the Masters and module menus is one button for its list, with Create beside it', async ({ page }) => {
  await signIn(page); await go(page, 'reports/home')
  await page.getByTestId('topnav-masters').click(); await page.getByTestId('mnav-finance').click()
  const row = page.getByTestId('mnav-pair-customers')
  await expect(row.getByRole('button')).toHaveCount(2)
  await expect(row.getByTestId('mnav-list-customers')).toHaveText('List')
  // the keyboard goes from the list straight to Create, and the counts on the right are not a third stop
  await page.getByTestId('mnav-item-customers').focus(); await page.keyboard.press('Tab')
  await expect(page.getByTestId('mnav-create-customers')).toBeFocused()
  await expect(page.locator('.tn-aside button')).toHaveCount(0)
  await expect(page.getByTestId('maside-customers')).toContainText(/\d/)
  await shot(page, 'pf8-002-menu-masters')
  await page.getByTestId('mnav-item-customers').focus(); await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/crm\/customers/)
  // the area of the screen you are on is open already
  await page.getByTestId('topnav-masters').click(); await expect(page.getByTestId('mnav-finance')).toHaveAttribute('aria-expanded', 'true')
  await page.getByTestId('mnav-create-customers').click()
  await expect(page.locator('aside.drawer').last()).toContainText('New customer')
  await go(page, 'reports/home')
  // no screen twice in a menu; a module's heading (.tn-mod) opens its home, which has no other entry
  for (const tab of await page.locator('.tn-btn').evaluateAll(l => l.map(e => (e as HTMLElement).dataset.testid!))) {
    await page.getByTestId(tab).click()
    const names = await page.locator('.tn-menu .tn-pane button:not(.tn-mod), .tn-menu .tn-aside button').evaluateAll(l => l.map(e => e.getAttribute('aria-label') ?? e.querySelector('.tn-item-name')?.textContent ?? e.querySelector('span')?.textContent ?? e.textContent))
    expect(names.filter((x, i) => names.indexOf(x) !== i), tab).toEqual([])
    await page.keyboard.press('Escape')
  }
  // Sales: the list, without a Create they may not use
  await signIn(page, 'aisha'); await go(page, 'reports/home')
  await page.getByTestId('topnav-masters').click()
  for (const head of await page.locator('.tn-rail .msub-head').all()) { await head.click(); for (const p of await page.locator('.msub-pair').all()) expect(await p.getByRole('button').count()).toBeLessThanOrEqual(2) }
})

const SCREENS = ['reports/home', 'reports/overview', 'reports/insights', 'reports/low-stock', 'inventory/items', 'crm/customers', 'reports/profitability', 'reports/sales-reports', 'reports/category-brand', 'sales/price-lists', 'sales/customer-groups', 'reports/report-hub']
for (const [look, p] of [['light', {}], ['dark', { dark: true }], ['arabic', { lang: 'ar' }]] as const) {
  test(`PF8-003, 004, 005, 010: names match what is on screen and lists are lists, ${look}, as Owner and HR`, async ({ page }) => {
    test.setTimeout(120_000)
    for (const [who, list] of [['layla', SCREENS], ['mariam', ['reports/home', 'reports/overview', 'reports/report-hub']]] as const) {
      await signIn(page, who); await go(page, 'reports/home'); await prefs(page, p)
      for (const s of list) { await go(page, s); expect(await axe(page, NAMES), `${who} ${s}`).toEqual([]) }
    }
    await prefs(page, { lang: 'en', dark: false })
  })
}

test('PF8-003: a Home figure is named by its own words, and Choose columns by Columns', async ({ page }) => {
  await signIn(page); await go(page, 'reports/home')
  const cards = page.locator('[data-testid^="home-kpi-"]')
  expect(await cards.count()).toBeGreaterThan(3)
  for (const c of await cards.all()) for (const part of ['.hk-label', '.hk-basis', '.hk-sub']) await expect(c).toHaveAccessibleName(new RegExp((await c.locator(part).innerText()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i'))
  await go(page, 'inventory/items')
  const columns = page.getByTestId('list-columns').locator('summary')
  await expect(columns).toHaveAccessibleName(/^Columns/); await expect(columns).toHaveAccessibleDescription('Choose columns')
})

test('PF8-004: the report list is a radio group over a real list, and the arrows still move the choice', async ({ page }) => {
  await signIn(page)
  for (const [s, id] of [['reports/sales-reports', 'sr-list'], ['reports/category-brand', 'cr-list']] as const) {
    await go(page, s)
    await page.getByTestId(`${id}-open`).click()
    const list = page.locator('ul.sr-list').first()
    expect(await list.getAttribute('role'), id).toBeNull()
    await expect(page.locator('div[role=radiogroup]:has(> ul.sr-list)').first()).toHaveAttribute('aria-label', /\S/)
    const on = page.locator('.sr-list input:checked'), was = await on.getAttribute('data-testid')
    await on.focus(); await page.keyboard.press('ArrowDown')
    await expect.poll(() => on.getAttribute('data-testid')).not.toBe(was)
    await expect(list).toBeVisible()
    await shot(page, `pf8-004-${id}`)
  }
})

test('PF8-005: a column of row buttons has no sort button; the others sort and say which way', async ({ page }) => {
  await signIn(page)
  const g = { name: `Kiosks ${Date.now()}` }, r = await page.request.post('/api/customer-groups', { data: g }); expect(r.status(), await r.text()).toBe(200)
  await go(page, 'sales/price-lists')
  await expect(page.getByTestId(`cg-count-${g.name}`)).toBeVisible()
  const tables = page.locator('table.dt:has(thead .th-btn)')
  for (const table of await tables.all()) {
    const sorts = table.locator('thead .th-btn')
    for (const b of await sorts.all()) await expect(b).toHaveAccessibleName(/\S/)
    await sorts.first().click()
    const th = table.locator('thead th[aria-sort]'), one = await th.getAttribute('aria-sort')
    await sorts.first().click()
    await expect(th).not.toHaveAttribute('aria-sort', one!)
  }
  await page.getByTestId(`cg-count-${g.name}`).scrollIntoViewIfNeeded(); await shot(page, 'pf8-005-price-lists')
})

test('PF8-006: the hint in an empty stage reads at 4.5:1 or better in every theme, light and dark', async ({ page }) => {
  await signIn(page); await go(page, 'crm/pipeline')
  await expect(page.locator('.col-empty small').first()).toBeVisible()
  for (const look of ['teal', 'qanat', 'gold', 'blue', 'forest', 'daylight', 'midnight', 'classic', 'plum']) for (const dark of [false, true]) {
    await prefs(page, { look, dark }); await go(page, 'crm/pipeline')
    expect(await axe(page, ['color-contrast'], '.board'), `${look} ${dark ? 'dark' : 'light'}`).toEqual([])
    if (look === 'daylight') await shot(page, `pf8-006-${dark ? 'dark' : 'light'}`)
  }
  await prefs(page, { look: 'daylight', dark: false })
})

test('PF8-007: on a phone the keyboard reaches the empty pipeline and scrolls it; a deal card keeps its own stop', async ({ page }) => {
  await signIn(page); await page.setViewportSize({ width: 390, height: 844 }); await go(page, 'crm/pipeline')
  const board: Locator = page.getByTestId('pipe-board')
  await expect(board).toHaveAttribute('tabindex', '0'); await expect(board).toHaveAccessibleName('Pipeline stages')
  expect(await axe(page, ['scrollable-region-focusable', ...NAMES], 'main')).toEqual([])
  await page.getByTestId('pipe-view-list').focus()
  for (let i = 0; i < 12 && !await board.evaluate(e => e === document.activeElement); i++) await page.keyboard.press('Tab')
  await expect(board).toBeFocused()
  expect(await board.evaluate(e => getComputedStyle(e).outlineStyle)).not.toBe('none')
  await shot(page, 'pf8-007-phone-focus')
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
  await expect.poll(() => board.evaluate(e => e.scrollLeft)).toBeGreaterThan(20)
  // Arabic scrolls the other way
  await prefs(page, { lang: 'ar' }); await go(page, 'crm/pipeline')
  await expect(board).toHaveAccessibleName('مراحل المبيعات'); await board.focus()
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
  await expect.poll(() => board.evaluate(e => Math.abs(e.scrollLeft))).toBeGreaterThan(20)
  await shot(page, 'pf8-007-phone-arabic')
  await prefs(page, { lang: 'en' }); await page.setViewportSize({ width: 1920, height: 1000 }); await go(page, 'crm/pipeline')
  // nothing to scroll: no extra stop
  expect(await board.evaluate(e => (e.scrollWidth > e.clientWidth + 1) === (e.tabIndex === 0))).toBe(true)
})

test('PF8-009: a TRN starting with 2, or of the wrong length, is refused on the form and by the API, and nothing is saved', async ({ page }) => {
  await signIn(page)
  const total = async (k: string) => { const r = await (await page.request.get(`/api/${k}?limit=1000`)).json(); return (r.rows ?? r).length as number }
  for (const [k, list, add] of [['customers', 'crm/customers', 'New customer'], ['suppliers', 'crm/suppliers', 'New supplier']] as const) {
    const before = await total(k)
    for (const trn of ['200234567890123', '10023456789012', '1002345678901234']) { const r = await page.request.post(`/api/${k}`, { data: { name: `Bad TRN ${trn}`, trn } }); expect(r.status()).toBe(400); expect(await r.text()).toContain('15 digits') }
    await go(page, list); await page.getByRole('button', { name: add }).first().click()
    const form = page.locator('aside.drawer').last()
    await form.getByTestId('party-trn').fill('200234567890123')
    await expect(form).toContainText('15 digits starting with 1')
    await form.getByTestId('party-trn').scrollIntoViewIfNeeded(); await shot(page, `pf8-009-${k}`)
    expect(await total(k)).toBe(before)
  }
})

test('PF8-010: Featured is a named group, and is left out for a role that may open neither report', async ({ page }) => {
  await signIn(page); await go(page, 'reports/report-hub')
  await expect(page.getByRole('group', { name: 'Featured' }).getByRole('button')).toHaveCount(2)
  await shot(page, 'pf8-010-owner')
  await signIn(page, 'mariam'); await go(page, 'reports/report-hub')
  await expect(page.locator('.hub-featured')).toHaveCount(0)
  expect(await axe(page, ['aria-prohibited-attr'])).toEqual([])
  await shot(page, 'pf8-010-hr')
})
