import { test, expect, type Page } from '@playwright/test'

/*
 * BR-111 follow-up (21 Dec, the user's ask: "it should be one click away" and "put it in quick screen"): the Sales
 * Register heads Reports › Sales and customers, the Purchase Register heads Reports › Purchasing, and both are starred
 * in the Quick actions panel. Each role sees only the register it may open. Nothing here saves data.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.includes('prefs')) localStorage.removeItem(k) })
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const SALES = 'pnav-sales-register', BUY = 'pnav-procurement-register'

test('owner: each register is the first entry of its Reports area and opens in one click', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-sales').click()
  const sales = page.getByTestId('rpane-sales')
  await expect(sales.locator('[data-testid^="pnav-"]').first()).toHaveAttribute('data-testid', SALES)
  await expect(sales.getByTestId(SALES)).toContainText('Sales Register')
  await shot(page, 'pin-01-owner-reports-sales-area')
  await sales.getByTestId(SALES).click()
  await expect(page).toHaveURL(/#\/sales\/register/)
  await expect(page.getByTestId('sales-reg-tabs')).toBeVisible()
  await shot(page, 'pin-02-owner-sales-register-opened')
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-purchasing').click()
  const buy = page.getByTestId('rpane-purchasing')
  await expect(buy.locator('[data-testid^="pnav-"]').first()).toHaveAttribute('data-testid', BUY)
  await expect(buy.getByTestId(BUY)).toContainText('Purchase Register')
  await shot(page, 'pin-03-owner-reports-purchasing-area')
  await buy.getByTestId(BUY).click()
  await expect(page).toHaveURL(/#\/procurement\/register/)
  await expect(page.getByTestId('purchase-reg-tabs')).toBeVisible()
})

test('owner: both registers are starred in Quick actions and open from there', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('quick-actions').click()
  await page.getByTestId('quick-tab-Favourites').click()
  const panel = page.getByTestId('quick-panel')
  await expect(panel.getByTestId('quick-open-page:sales:register')).toBeVisible()
  await expect(panel.getByTestId('quick-open-page:procurement:register')).toBeVisible()
  // the five favourites there before are still there
  for (const k of ['tx:delivery-invoice', 'tx:quotation', 'tx:receipt', 'tx:purchase-order', 'master:items']) await expect(panel.getByTestId(`quick-open-${k}`)).toBeVisible()
  await shot(page, 'pin-04-owner-quick-actions-favourites')
  await panel.getByTestId('quick-open-page:procurement:register').click()
  await expect(page).toHaveURL(/#\/procurement\/register/)
  await page.getByTestId('quick-actions').click()
  await page.getByTestId('quick-search').fill('register')
  await expect(page.getByTestId('quick-panel').getByTestId('quick-open-page:sales:register').first()).toBeVisible()
  await shot(page, 'pin-05-owner-quick-actions-search-register')
})

for (const [who, sales, buy] of [['arjun', true, true], ['aisha', true, false], ['yousuf', true, true], ['mariam', false, false]] as const) {
  test(`${who}: the menu and Quick actions show only the registers this role may open`, async ({ page }) => {
    await signIn(page, who)
    await page.getByTestId('topnav-insights').click()
    if (sales) { await page.getByTestId('rarea-sales').click(); await expect(page.getByTestId('rpane-sales').getByTestId(SALES)).toBeVisible() }
    else await expect(page.getByTestId(SALES)).toHaveCount(0)
    await shot(page, `pin-${who}-reports-menu`)
    if (buy) { await page.getByTestId('rarea-purchasing').click(); await expect(page.getByTestId('rpane-purchasing').getByTestId(BUY)).toBeVisible() }
    else await expect(page.getByTestId(BUY)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.getByTestId('quick-actions').click()
    await page.getByTestId('quick-tab-Favourites').click()
    const panel = page.getByTestId('quick-panel')
    await expect(panel.getByTestId('quick-open-page:sales:register')).toHaveCount(sales ? 1 : 0)
    await expect(panel.getByTestId('quick-open-page:procurement:register')).toHaveCount(buy ? 1 : 0)
    await shot(page, `pin-${who}-quick-actions`)
  })
}
