import { test, expect, type Page } from '@playwright/test'

/* In-app help (15 Dec, later): the lists that no longer show item lines explain the Lines count and how to find a document
   by item, for each role that opens them. The help that was there before is still there. */
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const SCREENS: [string, string, string][] = [
  ['inventory/transfers', 'Read the Lines and Received columns', 'Send stock'],
  ['procurement/requests', 'Read the material requests list', 'Ask for items'],
  ['inventory/damage', 'Read the write-off list', 'Record damage'],
  ['inventory/pick-lists', 'Read the orders ready to pick', ''],
  ['sales/packages', 'Read the To pack queue', 'Pack a delivery'],
]
for (const [who, role, routes] of [['layla', 'owner', SCREENS.map(s => s[0])], ['yousuf', 'warehouse', ['inventory/transfers', 'inventory/damage', 'inventory/pick-lists']]] as [string, string, string[]][]) {
  test(`item-lines help panels as ${role}`, async ({ page }) => {
    await signIn(page, who)
    for (const r of routes) {
      const [, added, before] = SCREENS.find(s => s[0] === r)!
      await page.goto(`/#/${r}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('help-btn').click()
      const panel = page.getByTestId('help-panel')
      await expect(panel.getByText(added, { exact: true })).toBeVisible()
      if (before) await expect(panel.getByText(before, { exact: true }).first()).toBeVisible()
      await panel.getByText(added, { exact: true }).scrollIntoViewIfNeeded()
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/hl-${role}-${r.replace('/', '-')}.png` })
      await page.getByTestId('help-close').click()
    }
  })
}
test('the manual\'s transfer workflow mentions the Lines and Received columns', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/reports/help'); await page.reload(); await expect(page.getByTestId('help-page')).toBeVisible()
  await page.getByTestId('help-search').fill('Received when it arrived')
  await expect(page.getByTestId('manual-flow-transfer')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hl-manual-transfer.png` })
})
