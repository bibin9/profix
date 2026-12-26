import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

test('quick actions panel lists every main screen, searches, starts records and keeps favourites', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Company Insights' })).toBeVisible()
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/qa-topbar-${info.project.name}.png`, clip: { x: 0, y: 0, width: page.viewportSize()!.width, height: 120 } })
  await page.getByTestId('quick-actions').click()
  const panel = page.getByRole('dialog', { name: 'Quick Actions' })
  await expect(panel).toBeVisible()
  await expect(page.getByTestId('quick-search')).toBeFocused()
  // grouped as Sell, Buy, Stock, Money and Reports first (report step 5), then the other areas, including the newer screens
  for (const g of ['Sell', 'Buy', 'Stock', 'Money', 'Reports', 'HR & Payroll', 'Lists', 'Setup']) await expect(panel.getByRole('region', { name: g, exact: true })).toBeVisible()
  await expect(page.getByTestId('quick-open-tx:letter-of-credit')).toBeVisible()
  await expect(page.getByTestId('quick-open-master:paper')).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Favourites' }).getByTestId('quick-open-tx:quotation')).toBeVisible()
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/qa-panel-${info.project.name}.png` })

  // a tab narrows to one area
  await page.getByTestId('quick-tab-Buy').click()
  await expect(panel.getByRole('region')).toHaveCount(1)
  await expect(page.getByTestId('quick-open-tx:purchase-order')).toBeVisible()

  // search, then Enter opens the first match
  await page.getByTestId('quick-search').fill('e-invoic')
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/qa-search-${info.project.name}.png` })
  await page.getByTestId('quick-search').press('Enter')
  await expect(panel).toBeHidden()
  await expect(page).toHaveURL(/einvoic/)

  // New starts a record straight away
  await page.getByTestId('quick-actions').click()
  await page.getByTestId('quick-new-tx:quotation').first().click()
  await expect(panel).toBeHidden()
  await expect(page.locator('.drawer')).toBeVisible()
  await page.keyboard.press('Escape')

  // stars persist across reloads; Alt+Q and Escape open and close
  await page.keyboard.press('Alt+KeyQ')
  await expect(panel).toBeVisible()
  await page.getByTestId('quick-star-tx:payroll').first().click()
  await expect(page.getByTestId('quick-star-tx:payroll').first()).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await page.reload()
  await page.getByTestId('quick-actions').click()
  await expect(panel.getByRole('region', { name: 'Favourites' }).getByTestId('quick-open-tx:payroll')).toBeVisible()
})
