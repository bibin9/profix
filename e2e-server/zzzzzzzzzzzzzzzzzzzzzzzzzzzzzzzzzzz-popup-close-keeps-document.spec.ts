import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* 20 Dec (client): "when I am closing the customer screen the transaction screen also closes". A "+ New …" popup over a
   document closes on its own, whichever way it is closed (its ×, Esc, Back, or Discard after typing in it): the document under it stays open with everything entered on it. The document's own × still closes it. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const NEW = '__new__'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const popup = (page: Page) => page.locator('.drawer.drawer-quick').last()
const docTitle = (page: Page) => page.locator('.drawer h2').first()
/** close the popup the given way; it is gone and the document is still there */
type How = 'x' | 'back' | 'esc'
const closePopup = async (page: Page, how: How) => {
  if (how === 'x') await popup(page).getByTestId('drawer-close').click()
  else if (how === 'esc') await page.keyboard.press('Escape')
  else await popup(page).getByTestId('drawer-back').click()
}
/** the invoice still holds what was entered before the popup opened */
const invoiceKept = async (page: Page) => {
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(docTitle(page)).toHaveText('New sales invoice')
  await expect(page.getByTestId('so-wh')).toHaveValue('WH-DXB-MAIN')
  await expect(page.locator('.drawer table').first()).toContainText('LED-12')
}
const openInvoice = async (page: Page) => {
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
}

for (const who of ['layla', 'aisha'] as const) {
  test(`${who === 'layla' ? 'Owner' : 'Sales'}: "+ New customer" popup closed by ×, Back or Esc leaves the invoice open with its entries`, async ({ page }) => {
    await signIn(page, who)
    await openInvoice(page)
    for (const how of ['x', 'back', 'esc'] as How[]) {
      await page.getByTestId('so-customer').selectOption(NEW)
      await expect(popup(page).locator('h2')).toHaveText('New customer')
      if (how === 'x') await shot(page, `pc-01-${who}-new-customer-popup-over-invoice`)
      await closePopup(page, how)
      await invoiceKept(page)
    }
    await shot(page, `pc-02-${who}-invoice-kept-after-closing-popup`)
    // typed in the popup, then ×: it asks first; Discard closes the popup only
    await page.getByTestId('so-customer').selectOption(NEW)
    await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill('Half typed customer')
    await popup(page).getByTestId('drawer-close').click()
    await expect(page.getByTestId('discard-yes')).toBeVisible()
    await shot(page, `pc-03-${who}-discard-asks-for-popup-only`)
    await page.getByTestId('discard-yes').click()
    await invoiceKept(page)
    // Keep editing leaves the popup and what was typed in it
    await page.getByTestId('so-customer').selectOption(NEW)
    await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill('Still typing')
    await popup(page).getByTestId('drawer-close').click()
    await page.getByTestId('discard-keep').click()
    await expect(popup(page).locator('.field', { hasText: 'Company name' }).locator('input')).toHaveValue('Still typing')
    await popup(page).getByTestId('drawer-close').click()
    await page.getByTestId('discard-yes').click()
    await invoiceKept(page)
    // the invoice's own × still closes it (asking first, as it has entries)
    await page.locator('.drawer').getByTestId('drawer-close').click()
    await page.getByTestId('discard-yes').click()
    await expect(page.locator('.drawer')).toHaveCount(0)
  })
}

test('Owner: every other "+ New" popup on the invoice (item, warehouse) and a popup on a popup (unit over item) close on their own', async ({ page }) => {
  await signIn(page, 'layla')
  await openInvoice(page)
  // item
  await page.getByTestId('line-add-item').selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New item')
  await closePopup(page, 'x')
  await invoiceKept(page)
  // warehouse: the warehouse picked before stays
  await page.getByTestId('so-wh').selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New warehouse')
  await closePopup(page, 'back')
  await invoiceKept(page)
  // a unit popup over the item popup: × goes back to the item popup, then × to the invoice
  await page.getByTestId('line-add-item').selectOption(NEW)
  await popup(page).getByTestId('item-uom').selectOption(NEW)
  await expect(page.locator('.drawer-quick')).toHaveCount(2)
  await shot(page, 'pc-04-owner-unit-popup-over-item-popup')
  await popup(page).getByTestId('drawer-close').click()
  await expect(page.locator('.drawer-quick')).toHaveCount(1)
  await expect(popup(page).locator('h2')).toHaveText('New item')
  await popup(page).getByTestId('drawer-close').click()
  const yes = page.getByTestId('discard-yes'); if (await yes.isVisible({ timeout: 500 }).catch(() => false)) await yes.click()
  await invoiceKept(page)
  await shot(page, 'pc-05-owner-invoice-kept-after-item-and-unit-popups')
})

test('Owner: "+ New supplier" popup on a purchase order closed by × leaves the order open', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New supplier')
  await shot(page, 'pc-06-owner-new-supplier-popup-over-po')
  await closePopup(page, 'x')
  await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(docTitle(page)).toHaveText('New purchase order')
  await shot(page, 'pc-07-owner-po-kept-after-closing-popup')
})
