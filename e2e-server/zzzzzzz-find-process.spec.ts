import { test, expect, type Page } from '@playwright/test'

/* Find a process (top bar, like Superfix's "Find a feature"): type what you want to do and get the whole process with
   its steps, the screen to start it with + New, and the how-to of a screen, in one popup. Each role is offered only
   what it may open: other teams' steps say "Done by another team" and have no button. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dlg = (page: Page) => page.getByRole('dialog', { name: 'Find a process' })
const find = async (page: Page, q: string) => {
  if (!(await dlg(page).isVisible())) await page.getByTestId('find-process').click()
  await expect(dlg(page)).toBeVisible()
  if (await page.getByTestId('find-process-back').isVisible()) await page.getByTestId('find-process-back').click()
  await page.getByTestId('find-process-input').fill(q)
}
const results = (page: Page) => page.getByTestId('find-process-results')

test('owner: type a task, see the process steps, start the first step with + New without leaving the popup flow', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.getByTestId('find-process')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/fp-00-topbar-button.png`, clip: { x: 0, y: 0, width: 1440, height: 130 } })
  await page.getByTestId('find-process').click()
  await expect(dlg(page)).toBeVisible()
  await expect(page.getByTestId('find-process-input')).toBeFocused()
  // nothing typed: every process this role takes part in
  await expect(results(page).getByTestId('find-process-hit-flow:quote-to-cash')).toBeVisible()
  await shot(page, 'fp-01-owner-open')
  // words in any order, anywhere in the text
  await find(page, 'supplier pay')
  await expect(results(page).locator('.fp-row').first()).toContainText('Procure to pay')
  await shot(page, 'fp-02-owner-pay-supplier')
  await page.getByTestId('find-process-hit-flow:procure-to-pay').click()
  const flow = page.getByTestId('find-process-flow-procure-to-pay')
  await expect(flow).toBeVisible()
  // the owner may do every step: each has Open, none says another team
  await expect(flow.getByText('Done by another team')).toHaveCount(0)
  await expect(page.getByTestId('find-process-step-open-1')).toBeVisible()
  await shot(page, 'fp-03-owner-procure-to-pay-steps')
  // Escape goes back to the results, then closes
  await page.keyboard.press('Escape')
  await expect(results(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg(page)).toBeHidden()
  // ? opens it from anywhere outside a field; a screen result opens the screen
  await page.locator('body').click({ position: { x: 5, y: 300 } })
  await page.keyboard.press('Shift+Slash')
  await expect(dlg(page)).toBeVisible()
  await page.getByTestId('find-process-input').fill('quotation')
  await expect(results(page).getByTestId('find-process-new-tx:quotation')).toBeVisible()
  await page.getByTestId('find-process-new-tx:quotation').click()
  await expect(dlg(page)).toBeHidden()
  await expect(page.locator('.drawer')).toBeVisible()
  await shot(page, 'fp-04-owner-new-quotation-from-search')
  await page.keyboard.press('Escape')
})

test('owner: everyday words find the process: GRN, salary, PDC, stock take, month end, return', async ({ page }) => {
  await signIn(page, 'layla')
  const expectFirst = async (q: string, title: RegExp) => { await find(page, q); await expect(results(page).locator('.fp-row').first()).toContainText(title) }
  await expectFirst('grn', /Procure to pay|receive/i)
  await expectFirst('salary', /payroll/i)
  await expectFirst('pdc', /cheque/i)
  await expectFirst('stock take', /Count the shelves/i)
  await expectFirst('month end', /Month end/i)
  await expectFirst('customer return', /returns goods/i)
  await find(page, 'xyzzy nothing')
  await expect(page.getByTestId('find-process-empty')).toBeVisible()
  await shot(page, 'fp-05-nothing-found')
  // a How to result shows the clicks and opens the screen
  await find(page, 'bank rule')
  const how = results(page).locator('.fp-row', { hasText: 'How to' }).first()
  await expect(how).toBeVisible()
  await how.locator('.fp-main').click()
  await expect(page.getByTestId('find-process-howto')).toBeVisible()
  await shot(page, 'fp-06-owner-howto')
  await page.getByTestId('find-process-open-screen').click()
  await expect(dlg(page)).toBeHidden()
  await expect(page).toHaveURL(/finance\/bank-rules/)
})

test('sales: sees selling processes and starts one with + New; payroll is not offered', async ({ page }) => {
  await signIn(page, 'aisha')
  await find(page, 'quote to cash')
  await page.getByTestId('find-process-hit-flow:quote-to-cash').click()
  const flow = page.getByTestId('find-process-flow-quote-to-cash')
  await expect(flow).toBeVisible()
  await expect(page.getByTestId('find-process-step-new-1')).toBeVisible()
  await shot(page, 'fp-07-sales-quote-to-cash')
  // the payroll process is not offered to Sales at all
  await find(page, 'payroll')
  await expect(results(page).getByTestId('find-process-hit-flow:payroll')).toHaveCount(0)
  await shot(page, 'fp-08-sales-no-payroll')
})

test('finance: month end process with Open on its own screens', async ({ page }) => {
  await signIn(page, 'arjun')
  await find(page, 'month end')
  await page.getByTestId('find-process-hit-flow:month-end').click()
  await expect(page.getByTestId('find-process-flow-month-end')).toBeVisible()
  await expect(page.getByTestId('find-process-step-open-1')).toBeVisible()
  await shot(page, 'fp-09-finance-month-end')
  await page.getByTestId('find-process-step-open-1').click()
  await expect(dlg(page)).toBeHidden()
})

test('warehouse: stock processes; no + New on screens the role may not create on', async ({ page }) => {
  await signIn(page, 'yousuf')
  await find(page, 'move stock')
  await expect(results(page).locator('.fp-row').first()).toContainText(/Move stock/i)
  await shot(page, 'fp-10-warehouse-move-stock')
  // procure to pay: the bill and the payment are Finance's, so they show who does them and no button
  await find(page, 'procure to pay')
  await page.getByTestId('find-process-hit-flow:procure-to-pay').click()
  const flow = page.getByTestId('find-process-flow-procure-to-pay')
  await expect(flow.getByText('Done by another team').first()).toBeVisible()
  await expect(page.getByTestId('find-process-step-open-5')).toHaveCount(0)
  await shot(page, 'fp-10b-warehouse-other-team-steps')
  await find(page, 'invoice')
  await expect(results(page).locator('[data-testid^="find-process-new-tx:delivery-invoice"]')).toHaveCount(0)
  await shot(page, 'fp-11-warehouse-invoice-no-new')
})

test('HR: payroll and leave processes', async ({ page }) => {
  await signIn(page, 'mariam')
  await find(page, 'salary')
  await expect(results(page).getByTestId('find-process-hit-flow:payroll')).toBeVisible()
  await page.getByTestId('find-process-hit-flow:payroll').click()
  await expect(page.getByTestId('find-process-flow-payroll')).toBeVisible()
  await shot(page, 'fp-12-hr-payroll')
})

test('phone: the popup fits a 390 wide screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await page.getByTestId('find-process').click()
  await page.getByTestId('find-process-input').fill('invoice')
  await expect(results(page).locator('.fp-row').first()).toBeVisible()
  const box = await dlg(page).boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  await shot(page, 'fp-13-phone')
})
