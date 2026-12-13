import { test, expect, type Page } from '@playwright/test'

/* Back on every screen (10 Dec request: "back button is missing on many screens", server build).
   Every screen but Home has a Back at the start of its top line. It returns to the screen the user came from; on the
   first screen of the tab it goes one level up. Every side panel has a Back too: over another panel it returns to that
   panel, else it returns to the screen, asking first when something typed is unsaved. Phones show it as well. */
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
const go = async (page: Page, hash: string) => { await page.evaluate(h => { location.hash = h }, hash); await expect(page).toHaveURL(new RegExp(hash.replace(/[/#]/g, m => '\\' + m) + '$')) }
const back = (page: Page) => page.getByTestId('page-back')

test('Back returns along the screens opened, keeps the browser back in step, and is not on Home', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.getByTestId('breadcrumbs')).toBeVisible()
  await expect(back(page)).toHaveCount(0)
  await go(page, '#/sales/invoices')
  await expect(back(page)).toBeVisible()
  await expect(back(page)).toHaveAttribute('data-to', 'Home')
  await go(page, '#/inventory/transfers')
  await go(page, '#/crm/customers')
  await expect(back(page)).toHaveAttribute('data-to', 'Transfers')
  await shot(page, 'back-01-customers-back-to-transfers')
  await back(page).click()
  await expect(page).toHaveURL(/#\/inventory\/transfers$/)
  await expect(back(page)).toHaveAttribute('data-to', 'Invoices')
  // the browser's own back goes on from there, and Back follows it
  await page.goBack()
  await expect(page).toHaveURL(/#\/sales\/invoices$/)
  await expect(back(page)).toHaveAttribute('data-to', 'Home')
  await back(page).click()
  await expect(page).toHaveURL(/#\/reports(\/home)?$/)
  await expect(back(page)).toHaveCount(0)
  // an old address that leads on to another screen is skipped: Back does not land on it and get sent forward again
  await page.evaluate(() => { location.hash = '#/masters/items' })
  await expect(page).toHaveURL(/#\/inventory\/items$/)
  await expect(back(page)).toHaveAttribute('data-to', 'Home')
  await back(page).click()
  await expect(page).toHaveURL(/#\/reports(\/home)?$/)
})

test('first screen of the tab: Back goes one level up (entry list to its Transactions area, master to Masters, module screen to its home)', async ({ page }) => {
  await signIn(page, 'arjun')
  const fresh = async (hash: string) => {
    // a link opened in a new tab: nothing before it
    await page.evaluate(() => sessionStorage.removeItem('qanat.backTrail'))
    await page.goto('/' + hash); await page.reload()
    await expect(back(page)).toBeVisible()
  }
  await fresh('#/finance/bills')
  await back(page).click()
  await expect(page).toHaveURL(/#\/transactions\/[a-z-]+$/)
  await fresh('#/crm/suppliers')
  await back(page).click()
  await expect(page).toHaveURL(/#\/masters$/)
  await fresh('#/finance/balances')
  await back(page).click()
  await expect(page).toHaveURL(/#\/finance$/)
  await back(page).click()
  await expect(page).toHaveURL(/#\/reports(\/home)?$/)
})

test('side panels: a record opened from a list, a full-screen entry form, and a "+ New" popup over it each have Back', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '#/finance/balances')
  await page.locator('main table tbody tr.clickable').first().click()
  const panel = page.locator('.drawer').last()
  await expect(panel.getByTestId('drawer-back')).toBeVisible()
  await shot(page, 'back-02-record-panel')
  await panel.getByTestId('drawer-back').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page).toHaveURL(/#\/finance\/balances$/)
  // full-screen new invoice: Back over an untouched form closes it
  await go(page, '#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.locator('.drawer-full').getByTestId('drawer-back')).toBeVisible()
  await shot(page, 'back-03-new-invoice')
  // a "+ New" popup over it: Back returns to the invoice, which is still open (BR-07: the customer picker is pick-only,
  // so the warehouse "+ New" is the popup used here)
  await expect(page.getByTestId('so-customer').locator('option[value="__new__"]')).toHaveCount(0)
  await page.getByTestId('so-wh').selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  await shot(page, 'back-04-new-warehouse-popup')
  await pop.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.locator('.drawer-full')).toHaveCount(1)
  // with something typed, Back asks before throwing it away
  // keep the store the form opened with: picking a customer can bring their usual store (UX review 11 Dec, problem 11)
  const shipFrom95 = await page.getByTestId('so-wh').inputValue()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  if (shipFrom95) await page.getByTestId('so-wh').selectOption(shipFrom95)
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.locator('.drawer-full').getByTestId('drawer-back').click()
  await expect(page.getByTestId('discard-keep')).toBeVisible()
  await page.getByTestId('discard-keep').click()
  await expect(page.locator('.drawer-full')).toHaveCount(1)
  await page.locator('.drawer-full').getByTestId('drawer-back').click()
  await page.getByTestId('discard-yes').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page).toHaveURL(/#\/sales\/invoices$/)
})

test('every role: Back shows on screens they open and on screens they may not open', async ({ page }) => {
  for (const [who, own, other] of [['aisha', '#/sales/quotations', '#/finance/journal'], ['yousuf', '#/inventory/transfers', '#/hr/payroll'], ['mariam', '#/hr/employees', '#/procurement/orders']] as const) {
    await signIn(page, who)
    await go(page, own)
    await expect(back(page)).toBeVisible()
    await go(page, other)
    await expect(back(page)).toBeVisible()
    await shot(page, `back-05-${who}-other-screen`)
    await back(page).click()
    await expect(page).toHaveURL(new RegExp(own.replace(/[/#]/g, m => '\\' + m) + '$'))
  }
})

test('phone: Back shows above the screen and in panels', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'yousuf')
  await expect(back(page)).toHaveCount(0)
  await go(page, '#/inventory/stock')
  await expect(back(page)).toBeVisible()
  const box = await back(page).boundingBox()
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBeTruthy()
  await shot(page, 'back-06-phone')
  await back(page).click()
  await expect(page).toHaveURL(/#\/reports(\/home)?$/)
  await ctx.close()
})
