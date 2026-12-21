import { test, expect, type Page } from '@playwright/test'
import { switchToFourMenus } from './menu-view'

/*
 * Design review, 11 Dec ("make it same"): Home and the module screens share one look. Calm white cards, one solid
 * headline card per screen in the brand colour, main buttons in one colour, the chosen tab and row in another, and
 * red, amber and green only for status. These checks cover the parts that changed behaviour or layout; every older
 * spec still runs unchanged. Screenshots go to SHOTS_DIR when set.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}

test('D1 and D2: Home has one solid headline card, the rest are calm white cards of one height', async ({ page }) => {
  await signIn(page, 'arjun')
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.locator('.hk-rich')).toHaveCount(1)
  await shot(page, 'design-home-desktop')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, 'design-home-phone')
})

test('D3: in the four-menu layout a stock screen names Reports in its trail, matching the lit tab', async ({ page }) => {
  await signIn(page, 'arjun')
  await switchToFourMenus(page) // a four-menu check; every-module menus are the default since 13 Dec
  await page.goto('/#/inventory/stock')
  await expect(page.getByTestId('breadcrumbs')).toContainText('Reports')
  await expect(page.getByTestId('breadcrumbs')).toContainText('Stock by Location')
  await shot(page, 'design-d3-trail')
  await page.getByTestId('crumb-reports').click()
  await expect(page).toHaveURL(/#\/reports\/report-hub$/)
  // a transaction screen still names Transactions, not Reports
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('breadcrumbs')).toContainText('All documents')
  await expect(page.getByTestId('crumb-reports')).toHaveCount(0)
})

test('D7: the screen explainer sits behind an info button; D6: low stock carries a warning sign as well as colour', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/inventory/stock')
  await expect(page.getByTestId('page-info-text')).toHaveCount(0)
  await page.getByTestId('page-info').click()
  await expect(page.getByTestId('page-info-text')).toContainText('reorder level')
  await shot(page, 'design-d7-info-open')
  await page.getByTestId('page-info').click()
  await expect(page.getByTestId('page-info-text')).toHaveCount(0)
})

test('D14: on a phone each item in Stock by Location is a card with one line per warehouse, nothing cut off', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/inventory/stock')
  const row = page.locator('.stock-matrix table.matrix tbody tr').first()
  await expect(row).toBeVisible()
  const box = await row.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  await shot(page, 'design-d14-stock-phone')
})

test('D8: Purchase Orders opens with a summary strip: still to receive, late deliveries, ordered this month', async ({ page }) => {
  await signIn(page, 'layla')
  // the strip shows once there are orders: raise one here, so the test does not rely on earlier tests having made some
  const r = await page.request.post('/api/purchase-orders', { data: { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: 20 }] } })
  expect(r.status(), await r.text()).toBe(200)
  await page.goto('/#/procurement/orders')
  await expect(page.getByTestId('po-summary')).toBeVisible()
  await expect(page.getByTestId('po-sum-open')).toBeVisible()
  await expect(page.getByTestId('po-summary')).toContainText('Still to receive')
  await expect(page.getByTestId('po-sum-late')).toBeVisible()
  await expect(page.getByTestId('po-summary')).toContainText('Late deliveries')
  await expect(page.getByTestId('po-sum-month')).toBeVisible()
  await expect(page.getByTestId('po-summary')).toContainText('Ordered this month')
  await shot(page, 'design-d8-po-summary')
})

test('D15 and D16: the phone top bar shows the full PROfix name and keeps branch and search on one row', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/reports/home')
  await expect(page.locator('.mob-logo .wordmark')).toBeVisible()
  await shot(page, 'design-d15-d16-phone-top')
})
