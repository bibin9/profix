import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* Back orders in the demo (Superfix parts-planning logic on sales orders): an order bigger than the warehouse's stock is
   held in part and back-ordered for the rest; Inventory › Back Orders sources it in one step from a popup; the goods that
   arrive go to that order first. Each role sees only the steps it can take. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})
const as = async (page: Page, role: string) => { await page.goto('/#/reports'); await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + role).click() }
const dialog = (page: Page) => page.getByRole('dialog').last()
const addLine = async (page: Page, sku: string) => { await addItem(dialog(page), sku) }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
/** A confirmed order for LED-12 (Sharjah has 6, Dubai Main 84); returns its number. */
const order = async (page: Page, qty: number, wh = 'WH-SHJ', customer = 'c1') => {
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption(customer)
  await page.getByTestId('so-wh').selectOption(wh)
  await addLine(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill(String(qty))
  await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-invoice')).toBeVisible()
  const no = (await dialog(page).locator('h2').first().innerText()).split(/\s/)[0]!
  await page.keyboard.press('Escape')
  return no
}

test('back orders: an order bigger than the stock waits; the warehouse asks Dubai, purchasing buys, and the goods go to the right order', async ({ page }, info) => {
  const big = info.project.name === '1440x900'
  await as(page, 'owner')
  const a = await order(page, 10)
  const b = await order(page, 5)
  // the order shows what is held and what waits
  await page.goto('/#/sales/orders')
  await page.getByText(a, { exact: true }).first().click()
  await expect(page.getByTestId('so-back-ordered')).toBeVisible()
  await expect(page.getByTestId('so-bo-LED-12')).toHaveText('4')
  if (big) await shot(page, 'bo-01-sales-order-waiting-for-stock')
  await page.getByTestId('so-open-back-orders').click()
  await expect(page.getByRole('heading', { name: 'Back Orders', level: 1 })).toBeVisible()
  await expect(page.getByTestId(`bo-qty-${a}-LED-12`)).toHaveText('4')
  await expect(page.getByTestId(`bo-qty-${b}-LED-12`)).toHaveText('5')
  // the owner can do every step
  await expect(page.getByTestId(`bo-po-${a}-LED-12`)).toBeVisible()
  await expect(page.getByTestId(`bo-transfer-${a}-LED-12`)).toBeVisible()
  if (big) await shot(page, 'bo-02-back-orders-owner')

  // the warehouse moves stock but does not buy: Request transfer and Set date only
  await as(page, 'warehouse')
  await page.goto('/#/inventory/back-orders')
  await expect(page.getByTestId(`bo-po-${a}-LED-12`)).toHaveCount(0)
  await page.getByTestId(`bo-transfer-${a}-LED-12`).click()
  await expect(page.getByTestId('bo-transfer-qty')).toHaveValue(/^4 /)
  if (big) await shot(page, 'bo-03-request-transfer-popup')
  await page.getByTestId('bo-save').click()
  await okToast(page, /TRF-.*raised from Dubai/)
  await expect(page.getByTestId(`bo-source-${a}-LED-12`)).toContainText('TRF-')
  // sourced once: the buttons that would source it again are gone
  await expect(page.getByTestId(`bo-transfer-${a}-LED-12`)).toHaveCount(0)
  await page.getByTestId(`bo-date-${a}-LED-12`).click()
  await page.getByTestId('bo-expected').fill('2099-01-20')
  await page.getByTestId('bo-save').click()
  await okToast(page, /Expected on/)
  if (big) await shot(page, 'bo-04-transfer-raised-warehouse')

  // purchasing (Finance) buys but does not move stock
  await as(page, 'finance')
  await page.goto('/#/inventory/back-orders')
  await expect(page.getByTestId(`bo-transfer-${b}-LED-12`)).toHaveCount(0)
  await page.getByTestId(`bo-po-${b}-LED-12`).click()
  // 20 Dec: the supplier list has "+ New supplier…" near the top; pick the first real supplier
  await page.getByTestId('bo-supplier').selectOption((await page.getByTestId('bo-supplier').locator('option:not([value=""]):not([value="__new__"])').first().getAttribute('value'))!)
  await page.getByTestId('bo-cost').fill('22')
  if (big) await shot(page, 'bo-05-raise-po-popup')
  await page.getByTestId('bo-save').click()
  await okToast(page, /PO-.*raised for 5 × LED-12/)
  await expect(page.getByTestId(`bo-source-${b}-LED-12`)).toContainText('PO-')
  await expect(page.getByTestId(`bo-po-${b}-LED-12`)).toHaveCount(0)
  if (big) await shot(page, 'bo-06-po-raised-finance')

  // sales (Dubai and Abu Dhabi) takes an order bigger than Dubai Main's stock: it sees the back order but cannot source it,
  // and does not see Sharjah's
  await as(page, 'sales')
  const c = await order(page, 90, 'WH-DXB-MAIN', 'c2')
  await page.goto('/#/inventory/back-orders')
  await expect(page.getByTestId(`bo-qty-${c}-LED-12`)).toHaveText('6')
  await expect(page.getByTestId(`bo-qty-${a}-LED-12`)).toHaveCount(0)
  await expect(page.getByTestId('bo-readonly')).toBeVisible()
  await expect(page.locator('[data-testid^="bo-po-"], [data-testid^="bo-transfer-"], [data-testid^="bo-date-"]')).toHaveCount(0)
  if (big) await shot(page, 'bo-07-sales-read-only')

  // the PO is received: its 5 go to the order it was raised for, not the older one
  await as(page, 'owner')
  await page.goto('/#/inventory/back-orders')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'All branches' })
  await page.getByTestId(`bo-source-${b}-LED-12`).click()
  await page.getByTestId('po-receive').click()
  await expect(page.locator('.toast').last()).not.toHaveClass(/err/)
  await page.keyboard.press('Escape')
  await page.goto('/#/inventory/back-orders')
  await expect(page.getByTestId(`bo-qty-${b}-LED-12`)).toHaveCount(0)
  await expect(page.getByTestId(`bo-qty-${a}-LED-12`)).toHaveText('4')
  if (big) await shot(page, 'bo-08-po-received-fills-its-order')
})
