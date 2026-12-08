import { test, expect, type Page } from '@playwright/test'

/* Type-to-search in every dropdown (browser-only build): a click opens the list with a search box on top; typing narrows
   it by any words in any order; a pick changes the form as the browser's own list did; Escape closes only the list. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })
const pop = (page: Page) => page.getByTestId('select-search')

test('dropdown search: the branch filter and a sales order picked by typing, words in any order, Escape keeps the order open', async ({ page }, info) => {
  await page.goto('/')
  await pop(page).waitFor({ state: 'detached' })
  await page.getByTestId('branch-select').click()
  await page.getByTestId('select-search-input').fill('shar')
  await expect(pop(page).getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('branch-select')).toHaveValue('BR-SHJ')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  const dlg = page.getByRole('dialog')
  const cust = dlg.locator('select').first()
  await cust.click()
  await page.getByTestId('select-search-input').fill('works majaz')
  await expect(pop(page).getByRole('option', { name: 'Al Majaz Electrical Works' })).toBeVisible()
  await shot(page, `select-search-${info.project.name}`)
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  await expect(dlg).toBeVisible()
  await cust.click()
  await page.getByTestId('select-search-input').fill('majaz')
  await pop(page).getByRole('option', { name: 'Al Majaz Electrical Works' }).click()
  await expect(cust.locator('option:checked')).toHaveText('Al Majaz Electrical Works')
  await dlg.locator('select').nth(1).click()
  await page.getByTestId('select-search-input').fill('dubai main')
  await page.keyboard.press('Enter')
  await expect(dlg.locator('select').nth(1)).toHaveValue('WH-DXB-MAIN')
  await page.getByTestId('line-add-item').click()
  await page.getByTestId('select-search-input').fill('led-12')
  await pop(page).getByRole('option', { name: /^LED-12 ·/ }).click()
  await page.getByTestId('qty-LED-12').fill('2')
  await page.getByRole('button', { name: 'Confirm sales order' }).click()
  await expect(page.getByTestId('so-deliver')).toBeVisible()
})
