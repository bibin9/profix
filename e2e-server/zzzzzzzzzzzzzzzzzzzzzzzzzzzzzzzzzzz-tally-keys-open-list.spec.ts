import { test, expect, type Page } from '@playwright/test'

/* 20 Dec, server build (UAT): Tally keys with a dropdown's search list open, as every role. Before, the open list took
   Alt+C, F5 to F9 and Ctrl+A and nothing happened (F5 reloaded the page). */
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
const drawers = (page: Page) => page.locator('.drawer')

test('Owner: Alt+C from the open customer list on a sales invoice opens New customer; F9 from an open list opens the bill', async ({ page }) => {
  await signIn(page, 'layla')
  await page.keyboard.press('F8')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  await page.getByTestId('so-customer').click()
  await expect(page.getByTestId('select-search-input')).toBeVisible()
  await shot(page, 'tks-01-owner-customer-list-open')
  await page.keyboard.press('Alt+c')
  await expect(page.locator('.drawer-quick')).toHaveCount(1)
  await shot(page, 'tks-02-owner-alt-c-new-customer')
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await page.getByTestId('so-customer').click()
  await page.keyboard.press('F9')
  await expect(drawers(page).last()).toContainText(/bill/i)
  await shot(page, 'tks-03-owner-f9-from-list')
})

test('Finance: Alt+C from an open account list on a journal opens New account; from the bank list on a payment, New bank account', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.keyboard.press('F7')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  const acc = page.getByLabel('Account line 1')
  await acc.click()
  await expect(page.getByTestId('select-search-input')).toBeVisible()
  await page.keyboard.press('Alt+c')
  await expect(drawers(page)).toHaveCount(2)
  await shot(page, 'tks-04-finance-journal-alt-c-new-account')
  await page.keyboard.press('Escape')
  await expect(drawers(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  if (await page.locator('.modal-wrap').count()) await page.keyboard.press('Escape')
  await expect(drawers(page)).toHaveCount(0)
  await page.keyboard.press('F5')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  await page.getByTestId('pay-bank').click()
  await page.keyboard.press('Alt+c')
  await expect(drawers(page)).toHaveCount(2)
  await shot(page, 'tks-05-finance-payment-alt-c-new-bank')
})

test('Sales: Alt+C from the open customer list; F9 from an open list says the role may not', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.keyboard.press('F8')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  await page.getByTestId('so-customer').click()
  await page.keyboard.press('Alt+c')
  await expect(page.locator('.drawer-quick')).toHaveCount(1)
  await shot(page, 'tks-06-sales-alt-c-new-customer')
  await page.keyboard.press('Escape')
  // F9 is not for Sales: from an open list it says so instead of doing nothing
  await page.getByTestId('so-customer').click()
  await page.keyboard.press('F9')
  await expect(page.locator('.toast').last()).toContainText('may not')
  await shot(page, 'tks-07-sales-f9-may-not')
})

test('Warehouse: F6 from an open list says the role may not; Alt+C on a list it may not add to does nothing', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.locator('main').getByRole('button', { name: /^(\+ )?New\b/ }).first().click()
  const from = page.getByTestId('transfer-from')
  await from.click()
  await page.keyboard.press('F6')
  await expect(page.locator('.toast').last()).toContainText('may not')
  await shot(page, 'tks-08-warehouse-f6-may-not')
  const hasNew = await from.locator('option', { hasText: /^\+ New/ }).count()
  const before = await drawers(page).count()
  await from.click()
  await page.keyboard.press('Alt+c')
  await expect(drawers(page)).toHaveCount(hasNew ? before + 1 : before)
  await shot(page, 'tks-09-warehouse-alt-c-warehouse-list')
})

test('HR: F8 from the home page says the role may not', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.keyboard.press('F8')
  await expect(page.locator('.toast').last()).toContainText('may not')
  await shot(page, 'tks-10-hr-f8-may-not')
})
