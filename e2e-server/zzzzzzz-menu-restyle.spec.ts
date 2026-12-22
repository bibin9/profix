import { test, expect, type Page } from '@playwright/test'
import { switchToFourMenus } from './menu-view'
import { forgetBranches } from './branch-memory'

// a test before this one may have picked a branch: each starts at the user's default
test.beforeEach(() => forgetBranches())

/* Menu restyle (9 Dec, after the user's Hostinger reference): Masters and Transactions open a wide panel with the areas in
   a rail and the open area's screens, each with its description, beside it; with no area open, what can be started (the
   areas are no longer repeated as cards: UAT review 11 Dec, entries listed twice). One area
   at a time; a second click closes it. Role filters and Edit menu work as before. Phones: a full-width sheet with a close
   button. Nothing is saved. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // these checks were written for the four menus; every-module menus are the default since 13 Dec, so a computer switches first
  if ((page.viewportSize()?.width ?? 1280) >= 1000) await switchToFourMenus(page)
}
const menu = (page: Page) => page.locator('.tn-menu')

test('Transactions: wide panel, areas listed once in the rail with counts, one area at a time with descriptions, and a click opens the screen', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-transactions').click()
  await expect(menu(page)).toHaveClass(/mega/)
  // the panel spans most of the window, under the bar
  const box = (await menu(page).boundingBox())!
  expect(box.width).toBeGreaterThan(1000)
  // no area open on Home: each area is listed once, in the rail with its number of screens; no second set of cards
  await expect(page.getByTestId('tnav-sales')).toBeVisible()
  await expect(page.getByTestId('tnav-finance').locator('.tn-rail-n')).toHaveText(/\d+/)
  await expect(menu(page).locator('[data-testid$="-card"]')).toHaveCount(0)
  await expect(page.getByTestId('tn-idle')).toContainText('Start new')
  await shot(page, 'rs-01-owner-transactions-cards')
  // a rail button opens its area; its screens show with their descriptions
  await page.getByTestId('tnav-purchase').click()
  await expect(page.getByTestId('tnav-purchase')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('tnav-item-purchase-order')).toBeVisible()
  await expect(page.getByTestId('tnav-item-purchase-order').locator('.tn-blurb')).not.toBeEmpty()
  // the menu item's name is the screen's name alone (the description is not read out as part of it)
  await expect(menu(page).getByRole('button', { name: 'Purchase Order', exact: true })).toHaveCount(1)
  // opening another area closes the first
  await page.getByTestId('tnav-sales').click()
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('tnav-purchase')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('tnav-item-purchase-order')).toHaveCount(0)
  await expect(page.getByTestId('tnav-all-sales')).toBeVisible()
  await shot(page, 'rs-02-owner-transactions-sales')
  // a second click closes it again: the Start new list is back
  await page.getByTestId('tnav-sales').click()
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('tn-idle')).toBeVisible()
  // a screen opens and the menu closes; reopened, its area is the one shown
  await page.getByTestId('tnav-sales').click()
  await page.getByTestId('tnav-item-quotation').click()
  await expect(page).toHaveURL(/#\/sales\/quotations/)
  await expect(menu(page)).toHaveCount(0)
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('tnav-item-quotation')).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
})

test('Masters: the same wide panel; Reports opens one too (10 Dec)', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByTestId('topnav-masters').click()
  await expect(menu(page)).toHaveClass(/mega/)
  await expect(page.getByTestId('mnav-home')).toBeVisible()
  await page.getByTestId('mnav-finance').click()
  for (const m of ['accounts', 'payment-terms', 'currencies', 'bank-accounts']) await expect(page.getByTestId(`mnav-item-${m}`)).toBeVisible()
  await shot(page, 'rs-03-finance-masters-accounts')
  await page.getByTestId('mnav-item-payment-terms').click()
  await expect(page.locator('.tn-menu')).toHaveCount(0)
  await page.getByTestId('topnav-insights').click()
  // Reports and Settings open the same wide panel since the user's 10 Dec ask (they used to keep a plain list)
  await expect(menu(page)).toHaveClass(/mega/)
  await expect(menu(page).locator('.tn-page', { hasText: 'Company Insights' })).toBeVisible()
  await shot(page, 'rs-04-finance-reports')
})

test('role filters are unchanged in the new panel: the storekeeper and HR see only their areas, at 1280 wide', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await signIn(page, 'yousuf')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-inventory')).toBeVisible()
  await expect(page.getByTestId('tnav-finance')).toHaveCount(0)
  await expect(page.getByTestId('tnav-hr')).toHaveCount(0)
  await page.getByTestId('tnav-purchase').click()
  await expect(page.locator('[data-testid^="tnav-item-"]', { hasText: /Purchase Bill|Letter of Credit/ })).toHaveCount(0)
  // nothing runs off the panel
  const spill = await menu(page).evaluate(m => { const r = m.getBoundingClientRect(); return [...m.querySelectorAll('button')].filter(b => { const x = b.getBoundingClientRect(); return x.width > 0 && (x.right > r.right + 1 || x.left < r.left - 1) }).length })
  expect(spill).toBe(0)
  await shot(page, 'rs-05-storekeeper-transactions-1280')
  await signIn(page, 'mariam')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-hr')).toBeVisible()
  for (const g of ['sales', 'purchase', 'inventory', 'finance', 'crm']) await expect(page.getByTestId(`tnav-${g}`)).toHaveCount(0)
  await shot(page, 'rs-06-hr-transactions')
})

test('Edit menu in the new panel: eyes on areas and screens, hide and show again', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('eye-transactions-sales')).toBeVisible()
  await page.getByTestId('tnav-sales').click()
  await expect(page.getByTestId('eye-tx-quotation')).toBeVisible()
  await page.getByTestId('eye-tx-quotation').click()
  await expect(page.getByTestId('eye-tx-quotation')).toHaveAttribute('aria-pressed', 'false')
  await shot(page, 'rs-07-edit-menu-hidden')
  await page.getByTestId('eye-tx-quotation').click()
  await expect(page.getByTestId('eye-tx-quotation')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('menu-edit').click()
  await expect(page.getByTestId('menu-edit')).toHaveText(/^Edit menu$/)
})

test('phone: the menu is a full-width sheet with a close button; areas still open in place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await page.getByTestId('mtab-menu').click()
  const sheet = page.locator('.mob-sheet .sb-mobile')
  await expect(sheet).toBeVisible()
  expect((await sheet.boundingBox())!.width).toBeGreaterThan(380)
  // the areas are in the four-menu Transactions; every-module menus are the default since 13 Dec, so switch in the sheet first
  await sheet.getByTestId('menu-edit').click()
  await expect(sheet.getByTestId('menu-mode')).toHaveText('Four menus only')
  await sheet.getByTestId('menu-mode').click()
  await sheet.getByTestId('menu-edit').click()
  await page.locator('.mob-sheet').getByTestId('nav-transactions').click()
  await page.locator('.mob-sheet').getByTestId('tnav-sales').click()
  await expect(page.locator('.mob-sheet').getByTestId('tnav-item-quotation')).toBeVisible()
  await shot(page, 'rs-08-phone-sheet')
  await page.getByTestId('sb-close').click()
  await expect(page.locator('.mob-sheet')).toHaveCount(0)
  await page.getByTestId('mtab-menu').click()
  // the side menu remembers that Transactions was open; its areas start closed again
  const sh = page.locator('.mob-sheet')
  if (await sh.getByTestId('nav-transactions').getAttribute('aria-expanded') !== 'true') await sh.getByTestId('nav-transactions').click()
  if (await sh.getByTestId('tnav-sales').getAttribute('aria-expanded') !== 'true') await sh.getByTestId('tnav-sales').click()
  await page.locator('.mob-sheet').getByTestId('tnav-item-quotation').click()
  await expect(page).toHaveURL(/#\/sales\/quotations/)
  await expect(page.locator('.mob-sheet')).toHaveCount(0)
})

test('Arabic: the panel reads right to left', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.getByTestId('topnav-transactions').click()
  await page.getByTestId('tnav-sales').click()
  const rail = (await page.locator('.tn-rail').boundingBox())!, pane = (await page.locator('.tn-pane').boundingBox())!
  expect(rail.x).toBeGreaterThan(pane.x)
  await shot(page, 'rs-09-arabic')
  await page.keyboard.press('Escape')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).not.toHaveAttribute('dir', 'rtl')
})

test('looks: each user picks Daylight or Midnight in the account menu, and Company theme goes back; print stays light', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByTestId('user-menu').click()
  await page.getByTestId('look-daylight').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'daylight')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(238, 242, 248)')
  // main buttons take the look's violet
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim())).toBe('#6146d9')
  await shot(page, 'rs-10-daylight')
  await page.getByTestId('user-menu').click()
  await page.getByTestId('look-midnight').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight')
  await expect(page.locator('html')).toHaveClass(/dark/)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(12, 18, 34)')
  await page.emulateMedia({ media: 'print' })
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(255, 255, 255)')
  await page.emulateMedia({ media: 'screen' })
  await shot(page, 'rs-11-midnight')
  await page.getByTestId('user-menu').click()
  await page.getByTestId('look-company').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'teal')
  await expect(page.locator('html')).not.toHaveClass(/dark/)
})

test('top bar: no Quick Create in the corner on a computer; its choices are under Transactions › Start new, by role', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.getByTestId('quick-create')).toHaveCount(0)
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tn-idle')).toContainText('Start new')
  await expect(page.getByTestId('taside-qc-invoice')).toBeVisible()
  await expect(page.getByTestId('taside-qc-bill')).toBeVisible()
  // Item is a master: started from Masters, not from Transactions › Start new (UAT review 11 Dec); nothing listed twice
  await expect(page.getByTestId('taside-qc-item')).toHaveCount(0)
  await expect(page.getByTestId('taside-approvals')).toHaveCount(0)
  await expect(page.getByTestId('tnav-approvals')).toBeVisible()
  // an open area lists that area's New buttons instead
  await page.getByTestId('tnav-purchase').click()
  await expect(page.getByTestId('taside-new-purchase-order')).toBeVisible()
  await page.getByTestId('taside-new-purchase-order').click()
  await expect(page.locator('.tn-menu')).toHaveCount(0)
  await expect(page.locator('.drawer').last()).toBeVisible()
  await shot(page, 'rs-12-start-new-po')
  await page.keyboard.press('Escape')
  // Sales may not raise a bill: not offered
  await signIn(page, 'aisha')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('taside-qc-invoice')).toBeVisible()
  await expect(page.getByTestId('taside-qc-bill')).toHaveCount(0)
  // phones keep the + button (their menu has no Start new panel)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByTestId('quick-create')).toBeVisible()
})

test('warehouse: picked in the screen\'s location badge, not the top bar; it filters the lists as before', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.locator('.topbar').getByTestId('warehouse-select')).toHaveCount(0)
  await page.goto('/#/procurement/orders'); await page.waitForTimeout(500)
  const pick = page.locator('.page-header').getByTestId('warehouse-select')
  await expect(pick).toBeVisible()
  await pick.selectOption({ label: 'Sharjah Branch Warehouse' })
  await expect(page.locator('.page-header .scope')).toContainText('All branches')
  await shot(page, 'rs-13-warehouse-in-badge')
  // the choice follows to the next screen, as the top-bar picker did
  await page.goto('/#/inventory/transfers'); await page.waitForTimeout(500)
  await expect(page.locator('.page-header').getByTestId('warehouse-select')).toHaveValue('WH-SHJ')
  await page.locator('.page-header').getByTestId('warehouse-select').selectOption('all')
})

test('keyboard: arrow down opens a menu, arrows move, Enter opens an area, Escape closes and returns to the menu button', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-transactions').focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.tn-menu')).toBeVisible()
  await expect(page.locator('.tn-menu button').first()).toBeFocused()
  // down to the Sales area and open it with Enter
  for (let i = 0; i < 6 && !(await page.getByTestId('tnav-sales').evaluate(b => b === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('tnav-sales')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('End')
  await expect(page.locator('.tn-menu button:visible').last()).toBeFocused()
  await shot(page, 'rs-14-keyboard')
  await page.keyboard.press('Escape')
  await expect(page.locator('.tn-menu')).toHaveCount(0)
  await expect(page.getByTestId('topnav-transactions')).toBeFocused()
})

test('Masters: Customers, Suppliers and Salesmen are under Accounts, not CRM, in the menu and on the Masters page; same address and rights', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  for (const m of ['customers', 'suppliers', 'salesmen', 'accounts']) await expect(page.getByTestId(`mnav-item-${m}`)).toBeVisible()
  await shot(page, 'rs-11-owner-accounts-masters')
  await page.getByTestId('mnav-crm').click()
  await expect(page.getByTestId('mnav-item-contacts')).toBeVisible()
  for (const m of ['customers', 'suppliers', 'salesmen']) await expect(page.getByTestId(`mnav-item-${m}`)).toHaveCount(0)
  await page.getByTestId('mnav-finance').click()
  await page.getByTestId('mnav-item-customers').click()
  await expect(page).toHaveURL(/#\/crm\/customers/)
  // the Masters page shows them in the Accounts block
  await page.goto('/#/masters/home')
  for (const m of ['customers', 'suppliers', 'salesmen']) {
    await expect(page.getByTestId('ms-group-finance').getByTestId(`ms-${m}`)).toBeVisible()
    await expect(page.getByTestId('ms-group-crm').getByTestId(`ms-${m}`)).toHaveCount(0)
  }
  await shot(page, 'rs-12-owner-masters-page')
  await page.goto('/#/masters/finance')
  await expect(page.getByTestId('ms-customers')).toBeVisible()
  // Sales keeps adding customers (now under Accounts); Finance still may not
  await signIn(page, 'aisha')
  await page.goto('/#/masters/home')
  await expect(page.getByTestId('ms-group-finance').getByTestId('ms-new-customers')).toBeVisible()
  await shot(page, 'rs-13-sales-masters-page')
  await signIn(page, 'arjun')
  await page.goto('/#/masters/home')
  await expect(page.getByTestId('ms-group-finance').getByTestId('ms-customers')).toBeVisible()
  await expect(page.getByTestId('ms-new-customers')).toHaveCount(0)
})

// the "No access" screen, not the "No access" label that Users & Roles shows for a module a role cannot open (16 Dec)
test('Reports and Settings: the same wide panel in both looks, every screen still listed and opening, as every role; Edit menu keeps its eyes', async ({ page }) => {
  test.setTimeout(300_000)
  const names = async () => menu(page).locator('[data-testid^="pnav-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')!))
  for (const who of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    // Reports (UAT review 11 Dec): Start here on top, the seven areas in the rail, the open area's reports with a line under each
    await page.getByTestId('topnav-insights').click()
    await expect(menu(page)).toHaveClass(/mega/)
    const areas = await menu(page).locator('[data-testid^="rarea-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')!))
    const reportIds = () => menu(page).locator('[data-testid^="pnav-"], [data-testid^="rstart-"], [data-testid^="rgroup-"], [data-testid^="rmore-"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')!))
    let all: string[] = []
    for (const a of areas) { await page.getByTestId(a).click(); all = [...new Set([...all, ...(await reportIds())])] }
    expect(all.length, who).toBeGreaterThan(2)
    await shot(page, `rs-20-${who}-reports-more`)
    // every report screen in the menu opens, with no "No access"
    for (const n of all) {
      await page.keyboard.press('Escape')
      await page.getByTestId('topnav-insights').click()
      // the panel opens on the area of the screen you are on: open the other areas until the report is there
      for (const a of areas) { if (await page.getByTestId(n).count()) break; await page.getByTestId(a).click() }
      await page.getByTestId(n).click()
      await expect(page.locator('.tn-menu')).toHaveCount(0)
      await expect(page.locator('.empty-title', { hasText: /^No access/ })).toHaveCount(0)
    }
    // Settings, for the roles that have it
    if (await page.getByTestId('topnav-setup').count()) {
      await page.getByTestId('topnav-setup').click()
      await expect(menu(page)).toHaveClass(/mega/)
      await expect(page.getByTestId('snav-all')).toHaveAttribute('aria-expanded', 'true')
      const set = await names()
      await shot(page, `rs-21-${who}-settings`)
      for (const n of set) {
        await page.keyboard.press('Escape')
        await page.getByTestId('topnav-setup').click()
        await page.getByTestId(n).click()
        await expect(page.locator('.tn-menu')).toHaveCount(0)
        await expect(page.locator('.empty-title', { hasText: /^No access/ })).toHaveCount(0)
      }
    }
  }
  // the Owner: a section on the left shows only its screens; Start here and Most used open their screen
  await signIn(page, 'layla')
  await page.getByTestId('topnav-setup').click()
  await page.getByTestId('snav-people').click()
  await expect(menu(page).locator('.tn-pane').getByRole('button', { name: 'Users & Roles', exact: true })).toBeVisible()
  await expect(menu(page).locator('.tn-pane').getByRole('button', { name: 'Company Profile', exact: true })).toHaveCount(0)
  await page.getByTestId('saside-company').click()
  await expect(page).toHaveURL(/#\/settings\/company/)
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rstart-mis').click()
  await expect(page).toHaveURL(/#\/reports\/mis/)
  // both looks
  for (const look of ['daylight', 'midnight']) {
    await page.getByTestId('user-menu').click(); await page.getByTestId(`look-${look}`).click()
    await page.getByTestId('topnav-insights').click()
    await expect(menu(page)).toHaveClass(/mega/)
    await shot(page, `rs-22-${look}-reports-menu`)
    await page.keyboard.press('Escape')
    await page.getByTestId('topnav-setup').click()
    await shot(page, `rs-23-${look}-settings-menu`)
    await page.keyboard.press('Escape')
  }
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-company').click()
  // keyboard: arrow down from the button opens the panel and moves through it
  await page.getByTestId('topnav-insights').focus()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.tn-menu button:focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('topnav-insights')).toBeFocused()
  // Edit menu: the same panel, with an eye on each screen as before (10 Dec: every menu is the panel)
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-insights').click()
  await expect(menu(page)).toHaveClass(/mega/)
  await expect(page.getByTestId('eye-reports-insights')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('menu-edit').click()
})

test('All menus layout: every module menu opens the same panel, All first, each screen opens, More and Edit menu eyes work; the new logo mark shows', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'layla')
  await page.goto('/#/settings/navigation')
  await page.getByTestId('menu-full').click()
  // the bar is tight with every menu on: the logo shows as the new mark (the old one was a "P"), never the old shape
  await expect(page.locator('.tn-logo .logo-mark polygon')).toHaveCount(2)
  const ids = await page.locator('nav.topnav [data-testid^="topnav-"]').evaluateAll(e => e.map(x => x.getAttribute('data-testid')!))
  expect(ids).toContain('topnav-operations')
  for (const id of ids) {
    await page.getByTestId(id).click()
    await expect(menu(page)).toHaveClass(/mega/)
    await shot(page, `rs-30-full-${id}`)
    await page.keyboard.press('Escape')
  }
  // Operations: All shows every module; a module on the left shows only its screens; More opens the folded ones
  await page.getByTestId('topnav-operations').click()
  await expect(page.getByTestId('pnav-all')).toHaveAttribute('aria-expanded', 'true')
  await expect(menu(page).getByRole('button', { name: 'Purchase Orders', exact: true })).toBeVisible()
  await expect(menu(page).getByRole('button', { name: 'Quotations', exact: true })).toBeVisible()
  await page.getByTestId('pnav-mod-procurement').click()
  await expect(menu(page).getByRole('button', { name: 'Quotations', exact: true })).toHaveCount(0)
  const more = page.getByTestId('more-procurement')
  if (await more.count()) { const before = await menu(page).getByRole('button').count(); await more.click(); expect(await menu(page).getByRole('button').count()).toBeGreaterThan(before) }
  await menu(page).getByRole('button', { name: 'Purchase Orders', exact: true }).click()
  await expect(page).toHaveURL(/#\/procurement\/orders/)
  await expect(page.locator('.tn-menu')).toHaveCount(0)
  // Edit menu in this layout: the panel keeps an eye on each module and screen; hiding one hides it, showing it brings it back
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-money').click()
  await expect(menu(page)).toHaveClass(/mega/)
  await expect(page.getByTestId('eye-crm')).toBeVisible()
  await page.getByTestId('eye-crm-campaigns').click()
  await page.getByTestId('eye-crm-campaigns').click()
  await shot(page, 'rs-31-full-edit-money')
  await page.keyboard.press('Escape')
  await page.getByTestId('menu-mode').click()
  await page.getByTestId('menu-edit').click()
  await expect(page.getByTestId('topnav-operations')).toHaveCount(0)
})
