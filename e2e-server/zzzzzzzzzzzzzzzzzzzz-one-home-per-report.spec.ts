import { test, expect, type Page } from '@playwright/test'

/*
 * One home per report (13 Dec request): Trial Balance, Profit & Loss, Balance Sheet, Cash Flow, P&L by Cost Centre and
 * Budget vs Actual are listed only in Financial Statements, and their old addresses open it at their tab. In the four menus,
 * VAT Return is under Transactions only and Statements of Account under Reports only. In the every-module menus (the user's
 * pick: "module menus own their screens") each module menu lists its own entry screens with a line each, reports are under
 * Reports only, and Transactions keeps All Transactions, Approvals and Start new. No screen is in two menus, for any role.
 * Nothing here saves data. Screenshots go to SHOTS_DIR when set.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const menu = (page: Page) => page.locator('.tn-menu')
const STATEMENTS: [string, string][] = [['trial-balance', 'Trial Balance'], ['pnl', 'Profit & Loss'], ['balance-sheet', 'Balance Sheet'], ['cash-flow', 'Cash Flow'],
  ['cost-centres', 'Profit & Loss by Cost Centre'], ['budgets', 'Budget vs Actual']]
const onTab = async (page: Page, id: string) => {
  await expect(page).toHaveURL(/#\/finance\/financial-statements/)
  await expect(page.getByTestId('financial-statements')).toHaveAttribute('data-tab', id)
  await expect(page.getByTestId(`fs-tab-${id}`)).toHaveAttribute('aria-selected', 'true')
}
/** Every-module menus on or off, from Edit menu (any role may switch its own menu). */
async function setFull(page: Page, on: boolean) {
  await expect(page.locator('nav.topnav')).toBeVisible()
  const isOn = await page.locator('nav.topnav.tn-full').count() > 0
  if (isOn === on) return
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('menu-mode').click()
  await page.getByTestId('menu-edit').click()
  await expect(page.locator('nav.topnav.tn-full')).toHaveCount(on ? 1 : 0)
}
/** The screens each top menu lists, by name (every rail area opened, every More unfolded). */
async function menuEntries(page: Page): Promise<Map<string, Set<string>>> {
  const where = new Map<string, Set<string>>()
  const tops = await page.locator('nav.topnav .tn-items > .tn-group > button.tn-btn').evaluateAll(b => b.map(x => x.getAttribute('data-testid')!))
  for (const top of tops) {
    await page.keyboard.press('Escape')
    await page.getByTestId(top).click()
    await expect(menu(page)).toBeVisible()
    const read = async () => {
      for (let i = 0; i < 6; i++) { const m = menu(page).locator('.menu-more:has-text("More")').first(); if (await m.count()) await m.click(); else break }
      const names = await menu(page).locator('.tn-page.msub-item:not(.tn-new), .tn-page:not(.msub-head):not(.menu-more):not(.tn-new):not(.tn-all)').evaluateAll(bs => bs.map(b => ((b.querySelector('.tn-item-name')?.textContent) ?? b.textContent ?? '').trim()))
      for (const n of names) if (n) { const s = where.get(n) ?? new Set<string>(); s.add(top); where.set(n, s) }
    }
    await read()
    for (const r of await menu(page).locator('.tn-railbtn, .msub-head').evaluateAll(b => b.map(x => x.getAttribute('data-testid')))) {
      if (!r) continue
      await menu(page).getByTestId(r).click()
      await read()
    }
  }
  await page.keyboard.press('Escape')
  return where
}
const twice = (m: Map<string, Set<string>>) => [...m].filter(([, s]) => s.size > 1).map(([n, s]) => `${n}: ${[...s].join(', ')}`)

test('Finance: the statements are only in Financial Statements, and each old address opens its tab', async ({ page }) => {
  await signIn(page, 'arjun')
  // Reports › Finance and VAT: Financial Statements and Statements of Account; VAT Return is under Transactions only
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  const pane = page.getByTestId('rpane-finance')
  await expect(pane.getByTestId('pnav-finance-financial-statements')).toBeVisible()
  await expect(pane.getByTestId('pnav-finance-statements')).toBeVisible()
  await expect(pane.getByTestId('pnav-finance-vat')).toHaveCount(0)
  for (const [id] of STATEMENTS) await expect(menu(page).getByTestId(`pnav-finance-${id}`)).toHaveCount(0)
  // every entry of the Reports menu has its line now, as in Masters and Transactions
  for (const b of await pane.locator('[data-testid^="pnav-"]').all()) await expect(b.locator('.tn-blurb')).not.toBeEmpty()
  await shot(page, 'oh-01-finance-reports-menu')
  await page.keyboard.press('Escape')
  await setFull(page, false) // the Transactions areas are in the four menus
  await page.getByTestId('topnav-transactions').click()
  await page.getByTestId('tnav-finance').click()
  await expect(page.getByTestId('tnav-item-vat')).toBeVisible()
  await expect(page.getByTestId('tnav-item-statements')).toHaveCount(0)
  await shot(page, 'oh-02-finance-transactions-menu')
  await page.keyboard.press('Escape')
  // old addresses and bookmarks open Financial Statements at the statement's tab
  for (const [id] of STATEMENTS) {
    await page.goto(`/#/finance/${id}`)
    await onTab(page, id)
    await expect(page.getByTestId('fs-tabs')).toBeVisible()
  }
  await shot(page, 'oh-03-old-budgets-address-opens-its-tab')
})

test('All finance reports and the Report Library: Financial Statements once, found by the statements\' names', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/finance')
  await expect(page.getByTestId('report-group')).toBeVisible()
  const more = page.getByTestId('rg-more'); if (await more.count()) await more.click()
  await expect(page.getByTestId('rg-open-Financial Statements')).toHaveCount(1)
  for (const n of ['Trial Balance', 'Profit and Loss Statement', 'Balance Sheet', 'Cash Flow', 'Budget Variance Report', 'Profit and Loss by Cost Centre']) await expect(page.getByTestId(`rg-open-${n}`)).toHaveCount(0)
  await shot(page, 'oh-04-all-finance-reports')
  await page.getByTestId('rg-search').fill('trial balance')
  await expect(page.locator('[data-testid^="rg-open-"]')).toHaveCount(1)
  await expect(page.getByTestId('rg-open-Financial Statements')).toBeVisible()
  await shot(page, 'oh-05-search-trial-balance-finds-statements')
  await page.getByTestId('rg-open-Financial Statements').click()
  await expect(page).toHaveURL(/#\/finance\/financial-statements/)
  // the Library: one card that names the statements
  await page.goto('/#/reports/report-hub')
  await page.getByTestId('hub-cat-finance').click()
  await expect(page.getByTestId('hub-also-lib-accounts-financial-statements').first()).toContainText('Trial Balance')
  await expect(page.getByTestId('hub-also-lib-accounts-financial-statements').first()).toContainText('Balance Sheet')
  await expect(page.getByTestId('hub-lib-accounts-trial-balance')).toHaveCount(0)
  await expect(page.getByTestId('hub-lib-accounts-balance-sheet')).toHaveCount(0)
  await page.getByTestId('hub-lib-accounts-financial-statements').first().scrollIntoViewIfNeeded()
  await shot(page, 'oh-06-library-one-card')
})

test('Owner: the Profit & Loss tile on Home opens its tab, and Back returns to Home', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/home')
  await page.getByTestId('home-go-pnl').click()
  await onTab(page, 'pnl')
  await shot(page, 'oh-07-home-tile-opens-pnl-tab')
  await page.getByTestId('page-back').click()
  await expect(page).toHaveURL(/#\/reports\/home/)
})

test('Sales: an old statement address still says No access, as before', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/finance/pnl')
  await expect(page.getByText('No access').first()).toBeVisible()
  await shot(page, 'oh-08-sales-no-access')
})

for (const who of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) {
  test(`${who}: no screen is in two menus, in the four menus and in every-module menus`, async ({ page }) => {
    test.setTimeout(180_000)
    await signIn(page, who)
    await page.goto('/#/reports/home')
    await setFull(page, false)
    expect(twice(await menuEntries(page)), 'four menus').toEqual([])
    await setFull(page, true)
    const full = await menuEntries(page)
    expect(twice(full), 'every-module menus').toEqual([])
    // a module menu lists the screens with a line each, and no statement
    const tops = await page.locator('nav.topnav .tn-items > .tn-group > button.tn-btn').evaluateAll(b => b.map(x => x.getAttribute('data-testid')!))
    const mod = tops.find(x => x === 'topnav-money') ?? tops.find(x => x === 'topnav-operations') ?? tops.find(x => x === 'topnav-people')
    if (mod) {
      await page.getByTestId(mod).click()
      for (let i = 0; i < 6; i++) { const m = menu(page).locator('.menu-more:has-text("More")').first(); if (await m.count()) await m.click(); else break }
      const items = menu(page).locator('.tn-pane .tn-page.msub-item')
      expect(await items.count()).toBeGreaterThan(0)
      for (const b of await items.all()) await expect(b.locator('.tn-blurb'), await b.innerText()).not.toBeEmpty()
      for (const [, label] of STATEMENTS) await expect(menu(page).getByRole('button', { name: label, exact: true })).toHaveCount(0)
      await shot(page, `oh-10-${who}-every-module-${mod.slice(8)}`)
      await page.keyboard.press('Escape')
    }
    // Transactions keeps what no module menu has: All Transactions, Approvals and Start new, without areas
    await page.getByTestId('topnav-transactions').click()
    await expect(page.getByTestId('tnav-home')).toBeVisible()
    await expect(menu(page).locator('[data-testid^="tgroup-"], [data-testid^="tnav-item-"]')).toHaveCount(0)
    await expect(page.getByTestId('tn-idle')).toContainText('Start new')
    await shot(page, `oh-11-${who}-every-module-transactions`)
    await page.keyboard.press('Escape')
    await setFull(page, false)
  })
}

test('Finance, every-module menus: reports are under Reports only, and each still opens from there', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/home')
  await setFull(page, true)
  await page.getByTestId('topnav-money').click()
  for (let i = 0; i < 6; i++) { const m = menu(page).locator('.menu-more:has-text("More")').first(); if (await m.count()) await m.click(); else break }
  for (const n of ['General Ledger', 'Financial Statements', 'Monthly Ageing', 'Payables Ageing', 'Statements of Account', 'CRM Reports']) await expect(menu(page).getByRole('button', { name: n, exact: true })).toHaveCount(0)
  for (const n of ['Purchase Bills', 'Customer Receipts', 'VAT Return (VAT 201)', 'Journal Entries']) await expect(menu(page).getByRole('button', { name: n, exact: true })).toBeVisible()
  await shot(page, 'oh-12-finance-module-menu-work-screens')
  await page.keyboard.press('Escape')
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  await page.getByTestId('rpane-finance').getByTestId('pnav-finance-ledger').click()
  await expect(page).toHaveURL(/#\/finance\/ledger/)
  await page.goto('/#/reports/finance')
  const more = page.getByTestId('rg-more'); if (await more.count()) await more.click()
  await page.getByTestId('rg-open-Payables Ageing').click()
  await expect(page).toHaveURL(/#\/finance\/payables-ageing/)
  await shot(page, 'oh-13-payables-ageing-from-reports')
  await setFull(page, false)
})

test('Phone, every-module menus: the slide-out Transactions has no areas, and Finance has no statements', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/home')
  await setFull(page, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId('mtab-menu').click()
  const sheet = page.locator('.mob-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet.locator('[data-testid^="tnav-item-"]')).toHaveCount(0)
  for (const [, label] of STATEMENTS) await expect(sheet.getByRole('button', { name: label, exact: true })).toHaveCount(0)
  await shot(page, 'oh-14-phone-every-module-menu')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/#/reports/home')
  await setFull(page, false)
})

test('Owner, every-module menus: the bar reads Masters, Transactions, Operations, Finance & Relationships, HR & Payroll, Reports, Settings', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/home')
  await setFull(page, true)
  const ids = await page.locator('nav.topnav .tn-items > .tn-group > button.tn-btn').evaluateAll(b => b.map(x => x.getAttribute('data-testid')))
  expect(ids).toEqual(['topnav-masters', 'topnav-transactions', 'topnav-operations', 'topnav-money', 'topnav-people', 'topnav-insights', 'topnav-setup'])
  await shot(page, 'oh-15-every-module-order')
  await setFull(page, false)
  const four = await page.locator('nav.topnav .tn-items > .tn-group > button.tn-btn').evaluateAll(b => b.map(x => x.getAttribute('data-testid')))
  expect(four).toEqual(['topnav-masters', 'topnav-transactions', 'topnav-insights', 'topnav-setup'])
})

test('Reports menu laid out like Masters and Transactions: Start here atop the rail, areas with counts, In this area on the right', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByTestId('topnav-insights').click()
  const rail = menu(page).locator('.tn-rail')
  for (const p of ['mis', 'profitability', 'my-dashboards']) await expect(rail.getByTestId(`rstart-${p}`)).toBeVisible()
  await expect(rail.getByTestId('rarea-finance').locator('.tn-rail-n')).toHaveText(/\d+/)
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('rpane-finance').locator('.tn-pane-head')).toContainText('Finance and VAT')
  await expect(page.getByTestId('rmore-finance')).toBeVisible()
  await expect(page.getByTestId('tn-aside').getByTestId('rgroup-finance')).toContainText('All finance reports')
  await shot(page, 'oh-16-reports-menu-finance')
  await page.getByTestId('tn-aside').getByTestId('rgroup-finance').click()
  await expect(page).toHaveURL(/#\/reports\/finance$/)
})


test('Module menus laid out like Masters: List and + Create beside each document, In this area with counts, Create only for a role that may add one', async ({ page }) => {
  // Sales may raise invoices: Operations › Sales has List and + Create beside Invoices, and Create opens the form with the menu closed
  await signIn(page, 'aisha')
  await page.getByTestId('topnav-operations').click()
  await page.getByTestId('pnav-mod-sales').click()
  await expect(page.getByTestId('pnav-list-sales-invoices')).toBeVisible()
  await expect(page.getByTestId('tn-aside')).toContainText('In this area')
  await expect(page.getByTestId('paside-delivery-invoice')).toContainText(/\d+/)
  await shot(page, 'oh-17-operations-sales-like-masters')
  await page.getByTestId('pnav-create-sales-invoices').click()
  await expect(page.locator('.tn-menu')).toHaveCount(0)
  await expect(page.locator('.drawer').last()).toBeVisible()
  await shot(page, 'oh-18-create-invoice-from-menu')
  await page.keyboard.press('Escape')
  // List opens the list itself
  await page.getByTestId('topnav-operations').click()
  await page.getByTestId('pnav-mod-sales').click()
  await page.getByTestId('pnav-list-sales-quotations').click()
  await expect(page).toHaveURL(/#\/sales\/quotations/)
})

test('HR: HR & Payroll keeps the three columns with its one area in the rail, and a screen with nothing to create has List only', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.getByTestId('topnav-people').click()
  await expect(menu(page).locator('.tn-rail').getByTestId('pnav-mod-hr')).toBeVisible()
  await expect(page.getByTestId('pnav-list-hr-payroll')).toBeVisible()
  await expect(page.getByTestId('pnav-create-hr-payroll')).toHaveCount(0)
  await expect(page.getByTestId('tn-aside')).toContainText('In this area')
  await shot(page, 'oh-19-hr-like-masters')
})

test('Every-module menus: a module report (Stock by Location) lights Reports and names it in the trail, where it is listed', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/inventory/stock')
  await expect(page.getByTestId('crumb-reports')).toBeVisible()
  await expect(page.getByTestId('topnav-insights')).toHaveClass(/active/)
  await expect(page.getByTestId('topnav-operations')).not.toHaveClass(/active/)
  await shot(page, 'oh-20-stock-report-trail')
  // an entry screen still names its own menu
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('breadcrumbs')).toContainText('Sell, Buy & Stock')
  await expect(page.getByTestId('topnav-operations')).toHaveClass(/active/)
})

test('Edit menu keeps the Reports areas: an eye on each report and area, a hidden report greyed while editing and gone after Done, and shown again', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-insights').click()
  await expect(menu(page).locator('[data-testid^="rarea-"]').first()).toBeVisible()
  await expect(page.getByTestId('eye-reports-mis')).toBeVisible()
  await page.getByTestId('rarea-finance').click()
  await page.getByTestId('eye-finance-ledger').click()
  await expect(page.getByTestId('pnav-finance-ledger').locator('..')).toHaveClass(/menu-off/)
  await shot(page, 'oh-21-edit-menu-reports-areas')
  // screens in no area (Home, Approvals, Help) keep their eyes under Other report screens
  await page.getByTestId('rarea-other').click()
  await expect(page.getByTestId('eye-reports-approvals')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-insights').click()
  await expect(page.getByTestId('rarea-other')).toHaveCount(0)
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('pnav-finance-ledger')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  await page.getByTestId('eye-finance-ledger').click()
  await page.keyboard.press('Escape')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('pnav-finance-ledger')).toBeVisible()
})

test('Phone, Edit menu: Reports keeps its areas in the slide-out menu, with an eye on each report, and a hidden report is gone after Done', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.getByTestId('mtab-menu').click()
  const sheet = page.locator('.mob-sheet')
  // Reports and its Finance area open in place; after Done the side menu folds Reports again, so open both when closed
  const openFinance = async () => {
    if (await sheet.getByTestId('nav-reports').getAttribute('aria-expanded') !== 'true') await sheet.getByTestId('nav-reports').click()
    if (await sheet.getByTestId('rarea-finance').getAttribute('aria-expanded') !== 'true') await sheet.getByTestId('rarea-finance').click()
  }
  await sheet.getByTestId('menu-edit').click()
  await openFinance()
  await sheet.getByTestId('eye-finance-ledger').click()
  await expect(sheet.getByTestId('pnav-finance-ledger').locator('..')).toHaveClass(/menu-off/)
  await expect(sheet.getByTestId('rarea-other')).toBeVisible()
  await shot(page, 'oh-22-phone-edit-menu-reports-areas')
  await sheet.getByTestId('menu-edit').click()
  await openFinance()
  await expect(sheet.getByTestId('rarea-other')).toHaveCount(0)
  await expect(sheet.getByTestId('pnav-finance-statements')).toBeVisible()
  await expect(sheet.getByTestId('pnav-finance-ledger')).toHaveCount(0)
  // show it again
  await sheet.getByTestId('menu-edit').click()
  await openFinance()
  await sheet.getByTestId('eye-finance-ledger').click()
  await sheet.getByTestId('menu-edit').click()
  await openFinance()
  await expect(sheet.getByTestId('pnav-finance-ledger')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

for (const [who, sees] of [['layla', true], ['arjun', true], ['aisha', true], ['yousuf', true], ['mariam', false]] as const) {
  test(`${who}: Category & Brand Reports is under Reports › Stock${sees ? '' : ' only for roles that may see sales, stock or finance'}`, async ({ page }) => {
    await signIn(page, who)
    await page.getByTestId('topnav-insights').click()
    const stock = page.getByTestId('rarea-stock')
    if (!sees) { if (await stock.count()) { await stock.click(); await expect(page.getByTestId('pnav-reports-category-brand')).toHaveCount(0) } return }
    await stock.click()
    await expect(page.getByTestId('rpane-stock').getByTestId('pnav-reports-category-brand')).toBeVisible()
    await shot(page, `oh-23-${who}-stock-category-brand`)
    await page.getByTestId('pnav-reports-category-brand').click()
    await expect(page).toHaveURL(/#\/reports\/category-brand/)
    // it is in one area only
    await page.getByTestId('topnav-insights').click()
    for (const a of await menu(page).locator('[data-testid^="rarea-"]').all()) {
      const id = (await a.getAttribute('data-testid'))!.slice(6)
      await a.click()
      await expect(menu(page).getByTestId('pnav-reports-category-brand')).toHaveCount(id === 'stock' ? 1 : 0)
    }
  })
}
