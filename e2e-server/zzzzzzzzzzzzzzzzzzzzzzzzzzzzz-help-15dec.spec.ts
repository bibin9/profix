import { test, expect, type Page } from '@playwright/test'

/* In-app help (15 Dec): each screen changed today explains the change in its Help panel, for each role that can open the
   screen, and the help that was there before is still there. The manual finds the new steps and glossary words. */
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
// screen route, a step added today, a step that was there before
const SCREENS: [string, string, string][] = [
  ['procurement/receipts', 'Read the goods receipts list', 'Receive goods'],
  ['finance/bills', 'A bill that covers several purchase orders', 'Record a bill'],
  ['procurement/orders', 'See how much of each line is billed (Billed column)', 'Order from a supplier'],
  ['sales/orders', 'Read an order: To deliver and Margin %', 'Deliver'],
  ['sales/invoices', 'An invoice made from several orders', 'Raise a sales invoice directly'],
  ['sales/quotations', 'Quote in cartons and packets (mixed units)', 'Make a quotation'],
  ['sales/enquiries', 'Record what the customer asked in cartons', 'Turn an enquiry into a quote'],
  ['inventory/transfers', 'Read the transfers list', 'Send stock'],
  ['procurement/returns', 'Read the returns list', 'Return goods'],
]
const ROLES: [string, string, string[]][] = [
  ['layla', 'owner', SCREENS.map(s => s[0])],
  ['aisha', 'sales', ['sales/orders', 'sales/invoices', 'sales/quotations', 'sales/enquiries']],
  ['arjun', 'finance', ['finance/bills', 'sales/orders', 'sales/invoices']],
  ['yousuf', 'warehouse', ['procurement/receipts', 'inventory/transfers', 'procurement/orders']],
]
for (const [who, role, routes] of ROLES) {
  test(`today's help panels as ${role}`, async ({ page }) => {
    await signIn(page, who)
    for (const r of routes) {
      const [, added, before] = SCREENS.find(s => s[0] === r)!
      await page.goto(`/#/${r}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('help-btn').click()
      const panel = page.getByTestId('help-panel')
      await expect(panel.getByText(added, { exact: true })).toBeVisible()
      await expect(panel.getByText(before, { exact: true }).first()).toBeVisible()
      await panel.getByText(added, { exact: true }).scrollIntoViewIfNeeded()
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/h15-${role}-${r.replace('/', '-')}.png` })
      await page.getByTestId('help-close').click()
    }
  })
}
test('the manual finds today\'s steps in the workflows and the new glossary words', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/help'); await page.reload(); await expect(page.getByTestId('help-page')).toBeVisible()
  await page.getByTestId('help-search').fill('Record supplier bill')
  await expect(page.getByTestId('manual-flow-procure-to-pay')).toBeVisible()
  await expect(page.getByTestId('manual-flow-combine-buying')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/h15-manual-record-supplier-bill.png` })
  await page.getByTestId('help-search').fill('Mixed units')
  await expect(page.getByTestId('manual-flow-quote-to-cash')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/h15-manual-mixed-units.png` })
  for (const [term, meaning] of [['To deliver', 'what was ordered, less what has already gone out'], ['No cost', 'It is never shown as 100%'], ['Line margin', 'Owner, Finance and Branch Manager only']]) {
    await page.getByTestId('help-search').fill(term)
    await expect(page.getByText(meaning, { exact: false }).first()).toBeVisible()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/h15-glossary-${term.toLowerCase().replace(/ /g, '-')}.png` })
  }
})
test('HR sees none of the buying and selling help in the manual', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/reports/help'); await page.reload(); await expect(page.getByTestId('help-page')).toBeVisible()
  await expect(page.getByTestId('manual-flow-procure-to-pay')).toHaveCount(0)
  await expect(page.getByTestId('manual-flow-quote-to-cash')).toHaveCount(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/h15-hr-manual.png` })
})
