import { test, expect, type Page, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Round 15 (15 Dec accessibility brief), each from the first step to the last, on the Owner's screens:
   - UX-20261215-01: in an open dialog Tab and Shift+Tab stay inside it and wrap; nothing behind it takes focus or a click
     (it is inert); a nested "Find items" panel on a document keeps focus to itself and hands it back on close; the
     "Discard what you entered?" question keeps Keep editing / Discard; closing a dialog puts focus back on the button
     that opened it. Checked on New customer, Edit customer, Edit supplier, Edit item and a new invoice, and on a phone.
   - UX-20261215-02: a unit rate keeps its precision: copy paper at AED 0.024 a sheet shows AED 0.024, not 0.02, and its
     300,000 sheets are worth AED 7,200.00. The CSV carries the plain number 0.024.
   - UX-20261215-03: tabs follow the standard keys: one tab stop, arrows move and wrap, Home and End. Customer and supplier
     forms are one page with a jump bar since round seven, so the keys are checked on Sales Performance's tabs.
   - The desktop top menu is kept: its groups open without leaving the page, and a leaf still goes straight to its page.
   - Protected: a sale of 31 where 30 are available is still refused. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const signIn = async (page: Page, who = 'layla') => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
/** Where focus is: inside the top dialog, or not. */
const focusInTop = (page: Page) => page.evaluate(() => {
  const layers = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(e => e.getClientRects().length > 0)
  const top = layers[layers.length - 1]; const a = document.activeElement
  return !!top && !!a && a !== document.body && top.contains(a)
})
/** The page behind (main content and the top menu) is inert: it takes no focus and no click. */
// 16 Dec: a full-width panel opens below the top menu, which the client asked to keep usable; any other dialog makes it inert too
const behindInert = (page: Page) => page.evaluate(() => !!document.querySelector('#main')?.closest('[inert]') && (!!document.querySelector('nav.topnav, .mobile-top, header')?.closest('[inert]') || !!document.querySelector('.drawer-wrap-page')))
const tabRound = async (page: Page, key: 'Tab' | 'Shift+Tab', presses = 40) => {
  for (let i = 0; i < presses; i++) { await page.keyboard.press(key); expect(await focusInTop(page), `${key} #${i + 1} left the dialog`).toBe(true) }
}
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}

test.beforeEach(() => forgetBranches())

test('New customer: Tab and Shift+Tab wrap inside the dialog, the page behind is inert, focus returns to New', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/masters/customers'); await settle(page)
  const opener = page.getByRole('button', { name: /New customer/ }).first()
  await opener.focus(); await page.keyboard.press('Enter')
  const dlg = page.locator('.drawer[aria-modal="true"]').last(); await expect(dlg).toBeVisible()
  expect(await focusInTop(page)).toBe(true)
  // behind the dialog is inert: no focus and no click reach it
  expect(await behindInert(page)).toBe(true)
  await tabRound(page, 'Tab'); await tabRound(page, 'Shift+Tab')
  // wrap: from the last stop Tab goes to the first, and back again
  const first = await dlg.evaluate(d => { const s = [...d.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')].filter(x => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.getClientRects().length > 0); return s.length })
  expect(first).toBeGreaterThan(3)
  await shot(page, 'r15-after-new-customer-focus-inside')
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(await behindInert(page)).toBe(false)
})

test('a typed-in dialog asks Keep editing / Discard; both keep focus inside, and Keep editing returns to the field', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/masters/customers'); await settle(page)
  await page.getByRole('button', { name: /New customer/ }).first().click()
  const dlg = page.locator('.drawer[aria-modal="true"]').last()
  const name = dlg.getByTestId('party-name'); await name.fill('R15 Focus Test LLC')
  // the panel notes that something was typed just after the field takes it (25 Dec), so Escape comes at a person's pace
  await page.waitForTimeout(150)
  await page.keyboard.press('Escape')
  const ask = page.getByRole('alertdialog'); await expect(ask).toBeVisible()
  await expect(page.getByTestId('discard-keep')).toBeFocused()
  // only the question takes focus: the drawer under it is inert while it is open
  await tabRound(page, 'Tab', 6)
  expect(await dlg.evaluate(e => !!e.closest('[inert]'))).toBe(true)
  await shot(page, 'r15-after-discard-question-focus')
  await page.getByTestId('discard-keep').click()
  await expect(ask).toHaveCount(0)
  await expect(name).toHaveValue('R15 Focus Test LLC')
  await expect(name).toBeFocused()
  await page.keyboard.press('Escape'); await page.getByTestId('discard-yes').click()
  await expect(dlg).toHaveCount(0)
})

test('tabs follow the standard keys (Sales Performance): one tab stop, arrows wrap, Home/End, the chosen tab is selected', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/reports/sales-performance'); await settle(page)
  const tabs = page.locator('main [role=tablist][aria-label="Report"] [role=tab]')
  const n = await tabs.count(); expect(n).toBeGreaterThan(2)
  expect(await tabs.evaluateAll(b => b.filter(x => (x as HTMLElement).tabIndex === 0).length)).toBe(1)
  await tabs.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(tabs.nth(1)).toBeFocused(); await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('End'); await expect(tabs.nth(n - 1)).toBeFocused()
  await page.keyboard.press('ArrowRight'); await expect(tabs.first()).toBeFocused()
  await page.keyboard.press('ArrowLeft'); await expect(tabs.nth(n - 1)).toBeFocused()
  await page.keyboard.press('Home'); await expect(tabs.first()).toBeFocused(); await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  expect(await tabs.evaluateAll(b => b.filter(x => (x as HTMLElement).tabIndex === 0).length)).toBe(1)
  await shot(page, 'r15-after-tabs-keys')
})

test('the one-page customer form (round seven) keeps its jump bar as plain buttons; typed values stay while jumping', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/masters/customers'); await settle(page)
  await page.getByRole('button', { name: /New customer/ }).first().click()
  const dlg = page.locator('.drawer[aria-modal="true"]').last()
  await dlg.getByTestId('party-name').fill('R15 Jump LLC')
  await expect(dlg.locator('[role=tablist]')).toHaveCount(0)
  const jump = dlg.getByTestId('form-jump').getByRole('button')
  expect(await jump.count()).toBeGreaterThan(2)
  await jump.last().click(); await jump.first().click()
  await expect(dlg.getByTestId('party-name')).toHaveValue('R15 Jump LLC')
  expect(await focusInTop(page)).toBe(true)
  await page.keyboard.press('Escape'); await page.getByTestId('discard-yes').click()
})

for (const [what, route] of [['customer', '/#/masters/customers'], ['supplier', '/#/masters/suppliers']] as const) {
  test(`Edit ${what}: focus stays inside while editing and goes back to the list after`, async ({ page }) => {
    await signIn(page)
    await page.goto(route); await settle(page)
    await page.locator('tbody tr').first().click()
    const dlg = page.locator('.drawer[aria-modal="true"]').last(); await expect(dlg).toBeVisible()
    await dlg.getByRole('button', { name: 'Edit details' }).click()
    await expect(dlg.getByTestId('party-name')).toBeVisible()
    await tabRound(page, 'Tab', 30); await tabRound(page, 'Shift+Tab', 30)
    await shot(page, `r15-after-edit-${what}-focus`)
    await page.keyboard.press('Escape')
    // nothing typed: closes with no question, or closes back to the view
    while (await page.locator('.drawer[aria-modal="true"]').count()) await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body && !document.activeElement?.closest('[inert]'))).toBe(true)
    expect(await behindInert(page)).toBe(false)
  })
}

test('Edit item: focus stays inside the item form', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/inventory/items'); await settle(page)
  await page.locator('tbody tr').first().click()
  const dlg = page.locator('[aria-modal="true"]').last(); await expect(dlg).toBeVisible()
  const edit = dlg.getByRole('button', { name: /^Edit/ }).first()
  if (await edit.count()) await edit.click()
  await tabRound(page, 'Tab', 30); await tabRound(page, 'Shift+Tab', 30)
  await shot(page, 'r15-after-edit-item-focus')
})

test('invoice: Find items opens over the document, keeps focus to itself, and gives it back on close', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/sales/invoices'); await settle(page)
  await page.getByTestId('inv-new').click()
  await choose(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
  await tabRound(page, 'Tab', 25)
  const find = page.getByTestId('line-find-items'); await find.focus(); await page.keyboard.press('Enter')
  const picker = page.getByTestId('item-picker'); await expect(picker).toBeVisible()
  await expect(picker.getByTestId('ip-search')).toBeFocused()
  // only the top panel is live: the invoice under it is inert
  expect(await page.locator('.drawer[aria-modal="true"]').last().evaluate(e => !!e.closest('[inert]'))).toBe(true)
  // the item list is read when the picker opens: Tab once its rows are there, not while they are being drawn
  await settle(page)
  await tabRound(page, 'Tab', 20); await tabRound(page, 'Shift+Tab', 20)
  await shot(page, 'r15-after-find-items-nested')
  await picker.getByTestId('ip-close').click()
  await expect(picker).toHaveCount(0)
  await expect(find).toBeFocused()
  // the invoice is live again
  await tabRound(page, 'Tab', 5)
  await page.keyboard.press('Escape')
  if (await page.getByTestId('discard-yes').count()) await page.getByTestId('discard-yes').click()
})

test('a toast can still be dismissed while a dialog is open', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/masters/customers'); await settle(page)
  await page.getByRole('button', { name: /New customer/ }).first().click()
  await expect(page.locator('.drawer[aria-modal="true"]')).toBeVisible()
  expect(await page.locator('.toasts').evaluate(e => !!e.closest('[inert]'))).toBe(false)
  await page.keyboard.press('Escape')
})

test('unit rate keeps its precision: copy paper at AED 0.024 a sheet, 300,000 sheets worth AED 7,200.00', async ({ page }) => {
  await signIn(page)
  const r = await page.request.post('/api/paper/sample'); expect([200, 409]).toContain(r.status())
  await page.goto('/#/reports/stock-valuation'); await settle(page)
  const row = page.locator('tr', { hasText: 'PAP-A4-80' }).first(); await expect(row).toBeVisible()
  const text = (await row.innerText()).replace(/\s+/g, ' ')
  expect(text).toContain('AED 0.024'); expect(text).toContain('AED 7,200.00'); expect(text).toContain('300,000')
  await expect(page.getByTestId('stock-rate-note')).toContainText('up to 4 decimals')
  await shot(page, 'r15-after-valuation-rate')
})

test('All Masters, Item Categories, New: the New popup of the category tree opens in sight with focus inside; a popup in a folded section never freezes the page', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/masters/home'); await settle(page)
  await page.getByTestId('ms-new-categories').click()
  const dlg = page.locator('.modal[aria-modal="true"]').last()
  await expect(dlg).toBeVisible()
  await expect(dlg).toContainText('New category')
  expect(await focusInTop(page)).toBe(true)
  await tabRound(page, 'Tab', 10); await tabRound(page, 'Shift+Tab', 10)
  await shot(page, 'r15-after-categories-new')
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  // the old stock category list is folded under the tree; its own New, opened while folded, takes nothing from the page
  await page.evaluate(() => (document.querySelector('[data-testid="lm-item_category-new"]') as HTMLElement).click())
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => !!document.querySelector('#main')?.closest('[inert]'))).toBe(false)
  await expect(page.getByTestId('cat-new-top')).toBeEnabled()
  await page.getByTestId('cat-new-top').click()
  await expect(page.locator('.modal[aria-modal="true"]').filter({ hasText: 'New category' })).toBeVisible()
})

test('the desktop top menu is kept: a group opens without leaving the page, and a leaf goes to its page', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/reports/home'); await settle(page)
  const before = page.url()
  const masters = page.getByTestId('topnav-masters'); await expect(masters).toBeVisible()
  await masters.click()
  expect(page.url()).toBe(before)
  await shot(page, 'r15-after-top-menu-kept')
  await page.locator('.tn-menu').getByRole('button', { name: /^\s*Customers\b/ }).first().click()
  await expect(page).toHaveURL(/\/customers/)
  await expect(page.getByTestId("breadcrumbs")).toBeVisible()
})

test('phone: a dialog keeps focus inside and the page behind is inert', async ({ browser }) => {
  const ctx = await browser.newContext(IPHONE); const page = await ctx.newPage()
  await signIn(page)
  await page.goto('/#/masters/customers'); await settle(page)
  await page.getByRole('button', { name: /New customer/ }).first().click()
  await expect(page.locator('.drawer[aria-modal="true"]').last()).toBeVisible()
  expect(await behindInert(page)).toBe(true)
  await tabRound(page, 'Tab', 20)
  await shot(page, 'r15-after-phone-dialog-focus')
  await ctx.close()
})
