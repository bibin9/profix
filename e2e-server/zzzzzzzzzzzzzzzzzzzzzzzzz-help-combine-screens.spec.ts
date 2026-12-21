import { test, expect, type Page } from '@playwright/test'

/* In-app help (14 Dec): every screen the "combine pending documents" flows touch explains them in its Help panel, for
   each role that can open the screen, and links to the workflow. The help that was there before is still there. */
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
// screen route, a step added today, a step that was there before, the workflow it links to
const SCREENS: [string, string, string, string][] = [
  ['sales/quotations', 'Customer orders several quotations at once: one sales order', 'Make a quotation', 'combine-selling'],
  ['sales/orders', 'One truck, several orders: one delivery note', 'Deliver', 'combine-selling'],
  ['sales/invoices', 'Invoice several orders or delivery notes together', 'Raise a sales invoice directly', 'combine-selling'],
  ['procurement/orders', 'The supplier delivers or bills several orders at once', 'Order from a supplier', 'combine-buying'],
  ['procurement/receipts', 'One delivery for several purchase orders', 'Receive goods', 'combine-buying'],
  ['finance/bills', 'One supplier invoice for several orders or goods receipts', 'Record a bill', 'combine-buying'],
  ['finance/supplier-payments', 'Pay several bills with one cheque or transfer', 'Pay a supplier', 'combine-buying'],
  ['finance/receipts', 'Check how one receipt was spread', 'Record a receipt', 'combine-selling'],
]
const ROLES: [string, string, string[]][] = [
  ['layla', 'owner', SCREENS.map(s => s[0])],
  ['aisha', 'sales', ['sales/quotations', 'sales/orders', 'sales/invoices']],
  ['arjun', 'finance', ['sales/orders', 'finance/bills', 'finance/supplier-payments', 'finance/receipts']],
  ['yousuf', 'warehouse', ['sales/orders', 'procurement/receipts']],
]
for (const [who, role, routes] of ROLES) {
  test(`help panels as ${role}`, async ({ page }) => {
    await signIn(page, who)
    for (const r of routes) {
      const [, added, before, flow] = SCREENS.find(s => s[0] === r)!
      await page.goto(`/#/${r}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('help-btn').click()
      const panel = page.getByTestId('help-panel')
      await expect(panel.getByText(added, { exact: true })).toBeVisible()
      await expect(panel.getByText(before, { exact: true }).first()).toBeVisible()
      await expect(panel.getByTestId(`help-flow-${flow}`)).toBeVisible()
      await panel.getByText(added, { exact: true }).scrollIntoViewIfNeeded()
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/h-${role}-${r.replace('/', '-')}.png` })
      await page.getByTestId('help-close').click()
    }
  })
}
test('the manual lists the new steps on each screen and in Quote to cash', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/help'); await page.reload(); await expect(page.getByTestId('help-page')).toBeVisible()
  await page.getByTestId('help-search').fill('pending orders together')
  await expect(page.getByTestId('manual-flow-quote-to-cash')).toBeVisible()
  await expect(page.getByTestId('manual-flow-combine-selling')).toBeVisible()
  await page.getByTestId('help-search').fill('Pending documents')
  await expect(page.getByText('Documents of one customer or supplier still waiting for their next step', { exact: false }).first()).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/h-manual-glossary.png` })
})
