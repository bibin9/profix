import { test, expect, type Page } from '@playwright/test'

/* Menu restyle (9 Dec, after the user's Hostinger reference): Masters and Transactions open a wide panel with the areas in
   a rail and the open area's screens, each with its description, beside it; with no area open, a card per area. One area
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
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const menu = (page: Page) => page.locator('.tn-menu')

test('Transactions: wide panel, area cards, one area at a time with descriptions, and a click opens the screen', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-transactions').click()
  await expect(menu(page)).toHaveClass(/mega/)
  // the panel spans most of the window, under the bar
  const box = (await menu(page).boundingBox())!
  expect(box.width).toBeGreaterThan(1000)
  // no area open on Home: a card per area
  await expect(page.getByTestId('tgroup-sales-card')).toBeVisible()
  await expect(page.getByTestId('tgroup-finance-card')).toContainText(/\d+ screens/)
  await shot(page, 'rs-01-owner-transactions-cards')
  // a card opens its area; its screens show with their descriptions
  await page.getByTestId('tgroup-purchase-card').click()
  await expect(page.getByTestId('tnav-purchase')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('tnav-item-purchase-order')).toBeVisible()
  await expect(page.getByTestId('tnav-item-purchase-order').locator('.tn-blurb')).not.toBeEmpty()
  // the menu item's name is the screen's name alone (the description is not read out as part of it)
  await expect(menu(page).getByRole('menuitem', { name: 'Purchase Order', exact: true })).toHaveCount(1)
  // opening another area closes the first
  await page.getByTestId('tnav-sales').click()
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('tnav-purchase')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('tnav-item-purchase-order')).toHaveCount(0)
  await expect(page.getByTestId('tnav-all-sales')).toBeVisible()
  await shot(page, 'rs-02-owner-transactions-sales')
  // a second click closes it again: the cards are back
  await page.getByTestId('tnav-sales').click()
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('tgroup-sales-card')).toBeVisible()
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

test('Masters: the same wide panel; Reports and Settings keep their list', async ({ page }) => {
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
  await expect(menu(page)).not.toHaveClass(/mega/)
  await expect(menu(page).locator('.tn-page', { hasText: 'Company Insights' })).toBeVisible()
  await shot(page, 'rs-04-finance-reports')
})

test('role filters are unchanged in the new panel: the storekeeper and HR see only their areas, at 1280 wide', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await signIn(page, 'yousuf')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tgroup-inventory-card')).toBeVisible()
  await expect(page.getByTestId('tgroup-finance-card')).toHaveCount(0)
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
