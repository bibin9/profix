import { test, expect, type Page } from '@playwright/test'
import { showAllHome } from './home-open'
import { forgetBranches } from './branch-memory'

/*
 * Home as an interactive business dashboard (home redesign 10 Dec): the navy header with scope, period, refresh, quick
 * actions and Customize home; headline cards that say whether they are a period figure or a balance today; charts that
 * select and cross-filter, say when a selection does not apply, switch to a table and open their report; a personal layout
 * saved on the server; each role sees only what it may. Screenshots go to HOME_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.HOME_DIR
const shot = async (page: Page, name: string, full = false) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: full }) }
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id && me.company.id !== 'marwa') { expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).ok()).toBe(true); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
  await expect(page.getByTestId('home-page')).toBeVisible()
}
// recharts draws an invisible layer over its marks for keyboard use: move the real mouse onto a point the mark itself owns
const hoverAt = async (page: Page, loc: ReturnType<Page['locator']>) => {
  const h = await loc.evaluate(el => {
    const p = (el.tagName === 'path' || el.tagName === 'rect' ? el : el.querySelector('path, rect')) ?? el
    const r = p.getBoundingClientRect(), hits: [number, number][] = []
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) { const x = r.x + r.width * i / 10, y = r.y + r.height * j / 10, t = document.elementFromPoint(x, y); if (t && (t === p || p.contains(t))) hits.push([x, y]) }
    return hits[Math.floor(hits.length / 2)] ?? [r.x + r.width / 2, r.y + r.height / 2]
  })
  await page.mouse.move(h[0] - 8, h[1]); await page.mouse.move(h[0], h[1], { steps: 4 })
}
const signOut = (page: Page) => page.context().clearCookies()
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post(url, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('setup: a few sales through orders and deliveries in two branches and three categories', async ({ page }) => {
  await signIn(page, 'layla')
  const sales: [string, string, { sku: string; qty: number }[]][] = [
    ['c1', 'WH-DXB-MAIN', [{ sku: 'LED-12', qty: 6 }, { sku: 'CBL-25', qty: 2 }]], ['c5', 'WH-DXB-MAIN', [{ sku: 'SWT-1G', qty: 20 }]],
    ['c4', 'WH-SHJ', [{ sku: 'CBL-25', qty: 1 }, { sku: 'SKT-13A', qty: 10 }]], ['c2', 'WH-DXB-MAIN', [{ sku: 'LED-18', qty: 4 }]],
  ]
  for (const [customerId, wh, lines] of sales) {
    const so = await post(page, '/api/sales-orders', { customerId, wh, lines })
    await post(page, `/api/sales-orders/${so.id}/confirm`, {})
    await post(page, `/api/sales-orders/${so.id}/invoice`, { deliver: true })
  }
  // a direct invoice whose goods leave on its own delivery note: its gross profit must come from that note's stock issue
  await post(page, '/api/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '3', unitPrice: '95.00' }], deliver: true })
})

test('Owner: a colourful header, labelled cards, a dominant trend and the old board kept; each card and chart opens its report', async ({ page }) => {
  await signIn(page, 'layla')
  // header: greeting, company, scope, period, last refresh, quick actions and Customize home
  await expect(page.getByTestId('home-org')).toHaveText(/Marwa Coast Trading/)
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible()
  await expect(page.getByTestId('home-period')).toHaveValue('30d')
  await expect(page.getByTestId('home-refreshed')).toContainText('Figures loaded')
  await expect(page.getByTestId('home-quick-delivery-invoice')).toBeVisible()
  await expect(page.getByTestId('home-customize')).toHaveText(/Customize home/)
  // the cards keep their order and say what kind of figure each is
  await expect(page.getByTestId('home-kpi-sales')).toContainText('Period · Last 30 days')
  await expect(page.getByTestId('home-kpi-ar')).toContainText('Balance today')
  await expect(page.getByTestId('home-kpi-sales')).toContainText('gross profit')
  // widgets the owner may see; the role dashboard is still part of Home (the charts load after the page)
  await expect(page.getByTestId('home-widgets')).toBeVisible({ timeout: 20_000 })
  await showAllHome(page)
  for (const w of ['hw-trend', 'hw-attention', 'hw-category', 'hw-branch', 'hw-ar-age', 'hw-customers', 'hw-products', 'hw-inventory', 'hw-stock-flow', 'home-dash']) await expect(page.getByTestId(w)).toBeVisible()
  // pie charts where a whole splits into parts: sales by category, money owed by age, stock value by category
  for (const w of ['hw-category', 'hw-ar-age', 'hw-inventory']) await expect(page.getByTestId(`${w}-donut`)).toBeVisible()
  // visible 3D: the header picture, and a card that leans toward the pointer
  await expect(page.getByTestId('home-scene')).toBeVisible()
  // the tests run with reduced motion: then nothing moves
  let kb = (await page.getByTestId('home-kpi-sales').boundingBox())!
  await page.mouse.move(kb.x + kb.width * 0.8, kb.y + kb.height * 0.3); await page.waitForTimeout(200)
  await expect(page.getByTestId('home-kpi-sales')).not.toHaveClass(/hk-tilting/)
  await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.reload(); await expect(page.getByTestId('home-kpis')).toBeVisible()
  kb = (await page.getByTestId('home-kpi-sales').boundingBox())!
  await page.mouse.move(kb.x + kb.width * 0.5, kb.y + kb.height * 0.5); await page.mouse.move(kb.x + kb.width * 0.8, kb.y + kb.height * 0.3, { steps: 3 })
  await expect(page.getByTestId('home-kpi-sales')).toHaveClass(/hk-tilting/)
  await shot(page, 'hd-13-3d-header-and-tilted-card')
  await page.mouse.move(5, 5)
  await expect(page.getByTestId('home-kpi-sales')).not.toHaveClass(/hk-tilting/)
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.reload(); await expect(page.getByTestId('home-kpis')).toBeVisible()
  await page.waitForTimeout(600)
  await shot(page, 'hd-01-owner-desktop', true)
  await shot(page, 'hd-01b-owner-desktop-fold')

  // the net sales card equals the Profitability report it opens, for the same period
  // a sale delivered on a delivery note has a posted cost, so it is never "not costed" (10 Dec fix). Only invoices whose
  // goods are still to go out are: in the full run, earlier tests leave some of those (combined regression, 10 Dec)
  await expect(page.getByTestId('home-kpi-sales')).toContainText('gross profit on costed sales AED')
  const since = new Date(Date.now() + 4 * 3600e3 - 30 * 86400e3).toISOString().slice(0, 10)
  const invs = await (await page.request.get('/api/sales-invoices')).json() as { date: string; delivered: boolean }[]
  const waiting = invs.filter(i => String(i.date).slice(0, 10) >= since && !i.delivered).length
  if (waiting) await expect(page.getByTestId('home-kpi-sales')).toContainText('not costed')
  else await expect(page.getByTestId('home-kpi-sales')).not.toContainText('not costed')
  const card = (await page.getByTestId('home-kpi-sales').locator('.hk-value').innerText()).trim()
  await page.getByTestId('home-kpi-sales').click()
  await expect(page).toHaveURL(/#\/reports\/profitability/)
  await expect(page.locator('.mis-metric', { hasText: 'Net sales' }).first()).toContainText(card)
  await shot(page, 'hd-02-card-opens-profitability')
  await page.goBack(); await expect(page.getByTestId('home-page')).toBeVisible()

  // the trend's Report button opens Profitability by period
  await page.getByTestId('hw-trend-open').click()
  await expect(page).toHaveURL(/#\/reports\/profitability/)
  await expect(page.getByRole('heading', { name: 'Profitability by period' })).toBeVisible()
})

test('selecting a category filters the compatible widgets, says where it cannot, and Clear selection resets; tooltips and tables agree', async ({ page }) => {
  await signIn(page, 'layla')
  // the branch is kept per user since 14 Dec (Codex audit): an earlier test may have left the Owner in one branch
  await page.getByTestId('branch-select').selectOption('all')
  await showAllHome(page)
  const cat = page.getByTestId('hw-category')
  await expect(cat.getByTestId('hw-category-donut')).toBeVisible()
  // the donut's centre shows the total; its legend shows each slice's value and share
  await expect(cat.locator('.hw-donut-center')).toContainText('Total')
  const legend = cat.locator('.hw-leg').first()
  const legName = (await legend.locator('.hw-leg-name').innerText()).trim()
  // hover a slice: a tooltip with the value, share and comparison
  await page.getByTestId('hw-category').scrollIntoViewIfNeeded()
  const slice = cat.locator('.recharts-pie-sector').first()
  await hoverAt(page, slice)
  const tip = cat.locator('.hd-tip')
  await expect(tip).toBeVisible()
  await expect(tip).toContainText('Share of total')
  await expect(tip).toContainText('Previous period')
  // keyboard: focus on a legend row shows the slice in the middle
  await legend.focus()
  await expect(cat.locator('.hw-donut-center')).toContainText(legName.slice(0, 8))
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('home-selection')).toContainText(`Category: ${legName}`)
  await hoverAt(page, slice)
  await shot(page, 'hd-03-donut-tooltip-and-selection')
  // compatible widgets are filtered and say so; balances that are not split by category say that instead
  await expect(page.getByTestId('hw-trend-filtered')).toContainText(legName)
  await expect(page.getByTestId('hw-branch-filtered')).toContainText(legName)
  await expect(page.getByTestId('hw-ar-age-not-filtered')).toContainText('not split by category')
  await expect(page.getByTestId('hw-inventory-filtered')).toBeVisible()
  await expect(page.getByTestId('home-kpi-note')).toBeVisible()
  await page.getByTestId('hw-branch').scrollIntoViewIfNeeded()
  await shot(page, 'hd-04-cross-filter')
  // the branch chart as a table: each branch's value equals the bar label and tooltip
  await page.getByTestId('hw-branch-table').click()
  const tbl = page.getByTestId('hw-branch-tbl')
  await expect(tbl).toBeVisible()
  const first = tbl.locator('tbody tr').first()
  const val = (await first.locator('td').first().innerText()).trim()
  await page.getByTestId('hw-branch-table').click()
  await hoverAt(page, page.getByTestId('hw-branch').locator('.recharts-bar-rectangle').first())
  await expect(page.getByTestId('hw-branch').locator('.hd-tip')).toContainText(val)
  // Clear selection
  await page.getByTestId('home-clear-selection').click()
  await expect(page.getByTestId('home-selection')).toHaveCount(0)
  await expect(page.getByTestId('hw-trend-filtered')).toHaveCount(0)
  // a month on the trend selects that month (keyboard alternative: the table's row buttons)
  await page.getByTestId('hw-trend-table').click()
  const row = page.getByTestId('hw-trend-tbl').locator('.hw-rowpick').last()
  await row.click()
  await expect(page.getByTestId('home-selection')).toContainText('Month')
  await expect(page.getByTestId('hw-ar-age-not-filtered')).toContainText('not split by month')
  // changing the branch in the top bar starts again without the selection (the global context wins)
  await page.getByTestId('branch-select').selectOption({ label: 'Sharjah' })
  await expect(page.getByTestId('home-selection')).toHaveCount(0)
  await expect(page.getByTestId('branch-select').locator('option:checked')).toHaveText('Sharjah')
  await expect(page.locator('.home-page .scope b')).toHaveCount(0) // the branch is named once, in the top bar
})

test('Customize home: hide, move, resize, change chart and colour with the keyboard, save to the server, cancel, restore default', async ({ page }) => {
  await signIn(page, 'arjun')
  // the widgets draw after the figures load: read the layout once they are there, not before (an empty list matched nothing)
  await expect(page.locator('[data-testid="home-widgets"] > section').first()).toBeVisible({ timeout: 20_000 })
  await showAllHome(page)
  const before = await page.locator('[data-testid="home-widgets"] > section').evaluateAll(es => es.map(e => e.getAttribute('data-testid')))
  await page.getByTestId('home-customize').click()
  await expect(page.getByTestId('home-customize-panel')).toBeVisible()
  await expect(page.getByTestId('home-editbar')).toBeVisible()
  // keyboard alternatives to dragging, on the widget itself
  await page.getByTestId('hw-attention-up').click()
  await page.getByTestId('hw-ar-age-size').selectOption('m')
  // in the panel: hide a widget, set the category chart to bars of gross profit in violet, add a channel widget
  await page.getByTestId('home-cfg-w-customers-show').uncheck()
  await page.getByTestId('home-cfg-w-category-open').click()
  await page.getByTestId('home-cfg-w-category-viz').selectOption('bar')
  await page.getByTestId('home-cfg-w-category-measure').selectOption('gp')
  await page.getByTestId('home-cfg-w-category-theme').selectOption('violet')
  await page.getByTestId('home-add-channel').click()
  await expect(page.getByTestId('hw-customers')).toHaveCount(0)
  await expect(page.getByTestId('hw-category')).toContainText('Gross profit by category')
  await shot(page, 'hd-05-customize-mode')
  // Cancel leaves the saved layout as it was
  await page.getByTestId('home-cancel').click()
  expect(await page.locator('[data-testid="home-widgets"] > section').evaluateAll(es => es.map(e => e.getAttribute('data-testid')))).toEqual(before)
  // the same changes again, saved
  await page.getByTestId('home-customize').click()
  await page.getByTestId('hw-attention-up').click()
  await page.getByTestId('home-cfg-w-customers-show').uncheck()
  await page.getByTestId('home-cfg-w-category-open').click()
  await page.getByTestId('home-cfg-w-category-viz').selectOption('bar')
  await page.getByTestId('home-save').click()
  await expect(page.getByTestId('home-editbar')).toHaveCount(0)
  // saved on the server: a new sign-in in a fresh browser gets it back
  await signOut(page)
  await signIn(page, 'arjun')
  // the home widgets draw after sign-in; read them once they are there (a busy run read an empty page)
  await expect(page.locator('[data-testid="home-widgets"] > section').first()).toBeVisible()
  const after = await page.locator('[data-testid="home-widgets"] > section').evaluateAll(es => es.map(e => e.getAttribute('data-testid')))
  expect(after[0]).toBe('hw-attention')
  expect(after).not.toContain('hw-customers')
  await expect(page.getByTestId('hw-category-donut')).toHaveCount(0)
  const saved = await (await page.request.get('/api/me/home-layout')).json() as { layout: { widgets: { id: string; hidden?: boolean }[] } }
  expect(saved.layout.widgets.find(w => w.id === 'customers')?.hidden).toBe(true)
  // the period is remembered too
  await page.getByTestId('home-period').selectOption('ytd')
  await expect(page.getByTestId('home-kpi-sales')).toContainText('Year to date')
  await page.reload(); await expect(page.getByTestId('home-period')).toHaveValue('ytd')
  // Restore default
  await page.getByTestId('home-customize').click()
  await page.getByTestId('home-restore').click()
  await expect(page.getByTestId('hw-customers')).toBeVisible()
  await expect(page.getByTestId('home-period')).toHaveValue('30d')
  expect((await (await page.request.get('/api/me/home-layout')).json()).layout).toBeNull()
})

test('every role sees only what it may: no sales value for the storekeeper, no money owed for Sales, people only for HR', async ({ page }) => {
  // Sales (Dubai and Abu Dhabi): sales charts, no receivables or stock value
  await signIn(page, 'aisha')
  await expect(page.getByTestId('hw-trend')).toBeVisible()
  for (const w of ['hw-ar-age', 'hw-inventory']) await expect(page.getByTestId(w)).toHaveCount(0)
  // a role that cannot see a widget's figures cannot add it either
  await page.getByTestId('home-customize').click()
  await expect(page.getByTestId('home-add-ar-age')).toHaveCount(0)
  await page.getByTestId('home-starter-finance').click()
  await expect(page.getByTestId('home-cfg-w-ar-age')).toContainText('Your role cannot see these figures')
  await expect(page.getByTestId('hw-ar-age')).toHaveCount(0)
  await page.getByTestId('home-cancel').click()
  // her branches only: the branch chart never shows Sharjah
  await showAllHome(page)
  await expect(page.getByTestId('hw-branch')).not.toContainText('Sharjah')
  await shot(page, 'hd-06-sales-desktop', true)
  await signOut(page)

  // Warehouse (Sharjah only): stock, no sales value
  await signIn(page, 'yousuf')
  for (const w of ['hw-trend', 'hw-category', 'hw-customers', 'hw-ar-age']) await expect(page.getByTestId(w)).toHaveCount(0)
  await expect(page.getByTestId('hw-inventory')).toBeVisible()
  await expect(page.getByTestId('hw-stock-flow')).toBeVisible()
  await expect(page.getByTestId('home-quick-transfer')).toBeVisible()
  await shot(page, 'hd-07-warehouse-desktop', true)
  await signOut(page)

  // HR: the attention list and the HR dashboard
  await signIn(page, 'mariam')
  await expect(page.getByTestId('hw-attention')).toBeVisible()
  for (const w of ['hw-trend', 'hw-inventory', 'hw-ar-age']) await expect(page.getByTestId(w)).toHaveCount(0)
  await shot(page, 'hd-08-hr-desktop', true)
})

test('phone: one column, readable, tap to select, no sideways scroll; dark mode and Arabic keep it readable', async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage(); page.on('pageerror', e => { throw e })
  await signIn(page, 'layla')
  await showAllHome(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const a = (await page.getByTestId('hw-category').boundingBox())!, b = (await page.getByTestId('hw-branch').boundingBox())!
  expect(Math.abs(a.width - b.width)).toBeLessThan(2) // stacked, full width each
  await expect(page.getByTestId('home-scene')).toBeHidden() // the picture is for wide screens; touch screens get no tilt
  await shot(page, 'hd-09-owner-phone', true)
  await page.getByTestId('hw-category').locator('.hw-leg').first().tap()
  await expect(page.getByTestId('home-selection')).toBeVisible()
  await shot(page, 'hd-10-phone-selected')
  await page.getByTestId('home-clear-selection').tap()
  await page.setViewportSize({ width: 1440, height: 900 })
  // dark mode
  await page.getByTestId('user-menu').click()
  await page.getByTestId('dark-toggle').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.waitForTimeout(400)
  await shot(page, 'hd-11-dark-desktop', true)
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click()
  // Arabic, right to left
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
  await page.waitForTimeout(400)
  await shot(page, 'hd-12-arabic-rtl', true)
  await page.getByTestId('lang-toggle').click()
  await ctx.close()
})

test('a calm Home: four figures and four charts first, the rest one click away and remembered; a saved layout shows everything', async ({ browser, baseURL }) => {
  const count = (page: Page) => page.evaluate(() => [document.querySelectorAll('.home-page .hk').length, document.querySelectorAll('.hd-grid > .hw').length])
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const ctx = await browser.newContext({ baseURL, viewport: { width, height } }), page = await ctx.newPage(); page.on('pageerror', e => { throw e })
    await signIn(page, 'layla')
    await expect(page.getByTestId('hw-attention')).toBeVisible({ timeout: 20_000 })
    expect(await count(page)).toEqual([4, 4])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await expect(page.getByTestId('home-fold-kpis')).toHaveText(/Show more figures \(4\)/)
    await expect(page.getByTestId('home-fold-widgets')).toHaveText(/Show more charts \(8\)/)
    await showAllHome(page)
    expect(await count(page)).toEqual([8, 12])
    await page.reload(); await expect(page.getByTestId('home-dash')).toBeVisible({ timeout: 20_000 })
    expect(await count(page)).toEqual([8, 12])
    await page.getByTestId('home-fold-kpis').click(); await page.getByTestId('home-fold-widgets').click()
    expect(await count(page)).toEqual([4, 4])
    // every quick start is still on Home: on the header, or in its More list (a phone keeps one on the header)
    // the list closes when the page scrolls, so the page is at rest at the top before it opens
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(400)
    await page.getByTestId('home-quick-more').click()
    for (const id of ['delivery-invoice', 'quotation', 'receipt', 'purchase-order', 'goods-receipt', 'transfer', 'sales-return', 'purchase-return', 'sales-order', 'payment'])
      await expect(page.locator(`[data-testid="home-quick-${id}"], [data-testid="home-quick-more-${id}"]`)).toHaveCount(1)
    await page.keyboard.press('Escape')
    if (width > 1000) {
      // a chart added in Customize home is in view once saved
      await page.getByTestId('home-customize').click()
      await page.getByTestId('home-add-channel').click()
      await page.getByTestId('home-save').click()
      await expect(page.getByTestId('home-editbar')).toHaveCount(0)
      await expect(page.getByTestId('hw-channel')).toBeVisible()
      await page.getByTestId('home-customize').click(); await page.getByTestId('home-restore').click()
      await expect(page.getByTestId('home-editbar')).toHaveCount(0)
    }
    await ctx.close()
  }
})
