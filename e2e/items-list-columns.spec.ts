import { test, expect, type Page } from '@playwright/test'

/* Items list review 20 Dec: the stock total in several units ("4,324 PCS · 421 ROLL · 3,054 LEN · 445 BOX") sat on one
   line, so each On hand column was as wide as that sentence (about 315px). The columns after it were pushed off the
   screen and the last one showed cut under the row buttons. Each unit now sits on its own line in the total. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})
const as = async (page: Page, role: string) => { await page.goto('/#/reports'); await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + role).click() }
const width = async (page: Page, label: string) => (await page.locator('table.dt thead tr').first().getByRole('columnheader', { name: label, exact: false }).first().boundingBox())!.width

for (const role of ['owner', 'warehouse', 'sales', 'finance']) {
  test(`${role}: the On hand columns stay narrow and the total lists each unit on its own line`, async ({ page }) => {
    await as(page, role)
    await page.goto('/#/inventory/items')
    await expect(page.locator('table.dt tbody tr').first()).toBeVisible()
    expect(await width(page, 'On hand (scope)')).toBeLessThan(180)
    expect(await width(page, 'On hand (all)')).toBeLessThan(180)
    const parts = page.locator('table.dt tfoot td .qty-parts').first().locator('.qty-part')
    expect(await parts.count()).toBeGreaterThan(1)
    // each unit on its own line, right-aligned like the figures above it
    const [a, b] = [await parts.nth(0).boundingBox(), await parts.nth(1).boundingBox()]
    expect(b!.y).toBeGreaterThan(a!.y + a!.height - 2)
    expect(Math.abs((a!.x + a!.width) - (b!.x + b!.width))).toBeLessThan(2)
    // the copied text still reads on one line with the dot between units
    await expect(page.locator('table.dt tfoot td .qty-parts').first()).toContainText('PCS · ')
  })
}

test('a total in a single unit is plain text, as before', async ({ page }) => {
  await as(page, 'owner')
  await page.goto('/#/inventory/items')
  await page.getByPlaceholder('Filter this list…').first().fill('LED Panel')
  await expect(page.locator('table.dt tfoot td .qty-parts')).toHaveCount(0)
  await expect(page.locator('table.dt tfoot')).toContainText('PCS')
})
