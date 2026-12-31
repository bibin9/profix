import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* Demo mode: a sale marked Cash on the new invoice shows on Sales › Cash Sales Collection until its money is in. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

test('Cash Sales Collection: a cash invoice is due today, shows as not collected, then on time once paid; counter sales paid on the day are there too', async ({ page }, info) => {
  await page.goto('/#/sales/cash-collection')
  await expect(page.getByRole('heading', { name: 'Cash Sales Collection', level: 1 })).toBeVisible()
  await expect(page.getByTestId('cc-allowed-days')).toHaveText('1 day')
  const before = await page.getByTestId('cc-rows').locator('tbody tr').count()
  expect(before).toBeGreaterThan(0) // seeded counter sales paid in cash on the day
  await expect(page.getByTestId('cc-rows')).toContainText('Collected on time')

  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('inv-sale-type')).toHaveValue('credit')
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByRole('dialog').locator('input[type=number]').first().fill('2')
  await page.getByTestId('inv-sale-type').selectOption('cash')
  await page.getByTestId('sale-pay-method').selectOption('') // 31 Dec: how it was paid is asked on the invoice; this sale is paid later
  await page.getByTestId('inv-save').click()
  await expect(page.getByRole('dialog').locator('h2').first()).toContainText('INV-')
  const no = ((await page.getByRole('dialog').locator('h2').first().textContent()) ?? '').match(/INV-\d+/)![0]
  await expect(page.getByTestId('inv-sale-type-view')).toContainText('Cash sale')
  await shot(page, `240-demo-cash-invoice-${info.project.name}`)
  for (let k = 0; k < 4 && await page.getByRole('dialog').count(); k++) await page.keyboard.press('Escape')

  await page.goto('/#/sales/cash-collection')
  await expect(page.getByTestId(`cc-status-${no}`)).toHaveText('Not collected yet')
  await shot(page, `241-demo-cash-collection-${info.project.name}`)
  // the owner changes the allowed days; the setting stays after a reload
  await page.getByTestId('cc-allowed-change').click()
  await page.getByTestId('cc-allowed-input').fill('3')
  await page.getByTestId('cc-allowed-save').click()
  await expect(page.getByTestId('cc-allowed-days')).toHaveText('3 days')
  await page.reload()
  await expect(page.getByTestId('cc-allowed-days')).toHaveText('3 days')
  // record the payment from the invoice: it turns Collected on time (paid the same day)
  await page.getByTestId(`cc-status-${no}`).click()
  await page.getByTestId('inv-receive').click() // the payment form opens from the one Receive payment button
  await page.getByRole('button', { name: 'Record payment' }).click()
  await expect(page.getByRole('button', { name: 'Record payment' })).toHaveCount(0) // paid: the step is done
  for (let k = 0; k < 4 && await page.getByRole('dialog').count(); k++) await page.keyboard.press('Escape')
  await expect(page.getByTestId(`cc-status-${no}`)).toHaveText('Collected on time')
})
