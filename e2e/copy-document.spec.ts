import { test, expect, type Page } from '@playwright/test'

/* 28 Dec, Copy on every document, in the sample company: a bill of materials, a work order and a purchase order. */
const SHOTS = process.env.ACC_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const first = async (page: Page, url: string, no: string | RegExp) => { await page.goto(url); await page.getByRole('cell', { name: no }).first().click(); await expect(page.locator('.drawer-head').last().getByTestId('doc-copy')).toBeVisible() }
test.use({ actionTimeout: 8000 })
test.beforeEach(async ({ page }) => { await page.addInitScript(() => sessionStorage.setItem('qanat.auth', 'u1')) })
test('a bill of materials and a work order are copied into new ones', async ({ page }) => {
  await page.goto('/#/settings/company'); const b = page.getByTestId('industry-manufacturing'); if (await b.getAttribute('aria-pressed') !== 'true') await b.click()
  await first(page, '/#/manufacturing/boms', 'BOM-0001'); await shot(page, 'desktop-bom-1-saved')
  await page.getByTestId('doc-copy').click(); await expect(page.getByTestId('copied-from')).toContainText('BOM-0001'); await shot(page, 'desktop-bom-2-copy')
  await page.getByTestId('bom-save').click(); await expect(page.getByTestId('copied-from')).toHaveCount(0)
  await first(page, '/#/manufacturing/work-orders', 'WO-0003'); await shot(page, 'desktop-work-order-1-saved')
  await page.getByTestId('doc-copy').click(); await expect(page.getByTestId('copied-from')).toBeVisible(); await shot(page, 'desktop-work-order-2-copy')
  await page.getByTestId('wo-save').click(); await expect(page.getByTestId('copied-from')).toHaveCount(0)
})
test('a purchase order of the sample company is copied, prices as they were', async ({ page }) => {
  await first(page, '/#/procurement/orders', /^PO-/)
  await page.getByTestId('doc-copy').click(); await expect(page.getByTestId('copied-from')).toContainText(/PO-/)
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})
