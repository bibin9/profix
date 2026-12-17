import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('industry-pick'), async () => { await page.getByTestId('industry-continue').click() })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})

test('masters: New item and New customer from the screen open full screen; from a dropdown a small popup', async ({ page }, info) => {
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const full = page.locator('.drawer.drawer-full')
  await expect(full).toBeVisible()
  const vw = page.viewportSize()!.width
  expect((await full.boundingBox())!.width).toBeGreaterThan(vw - 4)
  await expect(full.getByTestId('item-units')).toBeVisible()
  await shot(page, `300-item-full-screen-${info.project.name}`)
  await page.keyboard.press('Escape')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  // BRD BR-07: the order picks customers set up in Masters; there is no "+ New customer" and Alt+C opens nothing
  await expect(page.getByTestId('so-customer').locator('option', { hasText: '+ New customer' })).toHaveCount(0)
  await page.getByTestId('so-customer').focus()
  await page.keyboard.press('Alt+c')
  await expect(page.locator('.drawer.drawer-quick')).toHaveCount(0)
  await shot(page, `301-customer-no-new-on-order-${info.project.name}`)
  // Alt+C on the item dropdown opens the whole New item form at once as a popup; Required fields only and More details keep what was typed
  await page.getByTestId('line-add-item').focus()
  await page.keyboard.press('Alt+c')
  await expect(page.locator('.drawer.drawer-quick-big')).toBeVisible()
  await page.locator('.drawer-quick').getByLabel('SKU').fill('QK-01')
  await page.getByTestId('quick-less').click()
  await expect(page.getByTestId('quick-item')).toBeVisible()
  await page.getByTestId('quick-more').click()
  await expect(page.locator('.drawer').last().getByLabel('SKU')).toHaveValue('QK-01')
  await expect(page.locator('.drawer').last().getByTestId('item-units')).toBeVisible()
})

test('Tally keys: F8 sales, F9 purchase, F6 receipt, F7 journal, Ctrl+A saves, Esc goes back; a role without rights is told so', async ({ page }, info) => {
  await page.goto('/#/home')
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.keyboard.press('F8')
  await expect(page.getByRole('dialog').last()).toContainText(/invoice/i)
  await shot(page, `302-f8-sales-${info.project.name}`)
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  await page.keyboard.press('F9')
  await expect(page.getByRole('dialog').last()).toContainText(/bill/i)
  await page.keyboard.press('Escape')
  await page.keyboard.press('F6')
  await expect(page.getByRole('dialog').last()).toContainText(/receipt|payment/i)
  await page.keyboard.press('Escape')
  await page.keyboard.press('F7')
  await expect(page.getByRole('dialog').last()).toContainText(/journal/i)
  await page.keyboard.press('Escape')
  // Ctrl+A accepts the open form
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await dr.getByPlaceholder('e.g. LED-24').fill('KEY-A-1')
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill('Saved with Ctrl+A')
  await page.keyboard.press('Control+a')
  await expect(page.locator('.toast').last()).toContainText('Item KEY-A-1 created')
  // the help panel lists the keys
  await page.keyboard.press('Escape')
  await page.getByTestId('help-btn').click()
  await expect(page.getByTestId('help-keys')).toContainText('F8')
  await shot(page, `303-help-keys-${info.project.name}`)
  await page.getByTestId('help-close').click()
  // the warehouse role may not post receipts
  await page.getByTestId('user-menu').click()
  await page.getByTestId('as-warehouse').click()
  await page.keyboard.press('F6')
  await expect(page.locator('.toast').last()).toContainText('may not')
  await expect(page.locator('.drawer')).toHaveCount(0)
})

test('full-screen vouchers with Tally keys: F8 opens the sales invoice full screen; Alt+C, scan + Enter, Ctrl+A, Alt+P, Esc; a customer view stays a side panel', async ({ page }, info) => {
  await page.goto('/#/home')
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.keyboard.press('F8')
  const v = page.locator('.drawer.drawer-full')
  await expect(v).toBeVisible()
  expect((await v.boundingBox())!.width).toBeGreaterThan(page.viewportSize()!.width - 4)
  // BRD BR-07: Alt+C on the customer list opens nothing; the customer is picked from the list
  await page.getByTestId('so-customer').focus()
  await page.keyboard.press('Alt+c')
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  const first = await page.getByTestId('so-customer').locator('option:not([value=""])').first().getAttribute('value')
  await page.getByTestId('so-customer').selectOption(first!)
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await expect(v.locator('.line-table')).toContainText('LED-12')
  await shot(page, `304-f8-full-screen-voucher-${info.project.name}`)
  // Ctrl+A posts it; the invoice opens as a side panel; Alt+P prints it; Esc closes it
  await page.keyboard.press('Control+a')
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d+ raised/)
  const view = page.locator('.drawer').last()
  await expect(view).not.toHaveClass(/drawer-full/)
  await page.keyboard.press('Alt+p')
  await expect(page.locator('iframe')).toHaveCount(1)
  // after the print, the keys work again on the screen (the print frame does not keep the focus)
  await page.waitForTimeout(400)
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  // F9, F6, F5 and F7 vouchers are full screen too
  for (const k of ['F9', 'F6', 'F5', 'F7']) { await page.keyboard.press(k); await expect(page.locator('.drawer.drawer-full'), k).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('.drawer'), `Esc after ${k}`).toHaveCount(0) }
  // looking at a customer is a side panel
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await expect(page.locator('.drawer').last()).not.toHaveClass(/drawer-full/)
  await shot(page, `305-customer-side-panel-${info.project.name}`)
})
