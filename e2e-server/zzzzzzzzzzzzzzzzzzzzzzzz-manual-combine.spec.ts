/* User manual (14 Dec): the two "combine pending documents" workflows show in Help & User Manual for the roles that have
   their screens (Owner, Finance and Warehouse both; Sales the selling one; HR neither), and the Sales Orders help links to it. */
import { test, expect, type Page } from '@playwright/test'
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
for (const [who, role] of [['layla', 'owner'], ['aisha', 'sales'], ['arjun', 'finance'], ['yousuf', 'warehouse'], ['mariam', 'hr']] as const) {
  test(`manual as ${role}`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/reports/help'); await page.reload()
    await expect(page.getByTestId('help-page')).toBeVisible()
    await page.getByTestId('help-search').fill('combine')
    const sell = page.getByTestId('manual-flow-combine-selling'), buy = page.getByTestId('manual-flow-combine-buying')
    const exp = { owner: [1, 1], sales: [1, 0], finance: [1, 1], warehouse: [1, 1], hr: [0, 0] }[role]
    // same rule as every other workflow in the manual: shown when the role has at least one of its screens
    await expect(sell).toHaveCount(exp[0]); await expect(buy).toHaveCount(exp[1])
    if (exp[0]) await sell.scrollIntoViewIfNeeded(); await page.waitForTimeout(300)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/m-${role}-manual-combine.png` })
  })
}
test('screen help on Sales Orders points to the new workflow', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('help-btn').click()
  await expect(page.getByTestId('help-flow-combine-selling')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/m-sales-orders-screen-help.png` })
  await page.getByTestId('help-flow-combine-selling').click()
  await expect(page.getByTestId('manual-flow-combine-selling')).toBeVisible()
  await page.waitForTimeout(400)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/m-manual-opened-at-workflow.png` })
})
