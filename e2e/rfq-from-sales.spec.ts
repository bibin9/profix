import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/** UAT 11 Dec: a sales order's footer shows at most three steps; the others sit under More, still on the page */
async function stepInView(page: Page, id: string) {
  const b = page.getByTestId(id)
  await expect(b).toHaveCount(1)
  if (!(await b.isVisible())) await page.getByTestId('foot-more').click()
  await expect(b).toBeVisible()
  return b
}

/* Supplier quotes for a trading company in the demo (10 Dec): a sales order short of stock asks suppliers for quotes
   from a side panel over the order; Low Stock does the same per warehouse. Starter has no supplier quote comparison,
   so neither shows there. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})
const as = async (page: Page, role: string) => { await page.goto('/#/reports'); await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + role).click() }
const dialog = (page: Page) => page.getByRole('dialog').last()
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const order = async (page: Page, qty: number) => {
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-SHJ')
  await addItem(dialog(page), 'LED-12')
  await page.getByTestId('qty-LED-12').fill(String(qty))
  await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-invoice')).toBeVisible()
}

test('trading, Business: the short order asks for quotes from a side panel; then shows the request instead of the button', async ({ page }, info) => {
  const big = info.project.name === '1440x900'
  await as(page, 'owner')
  await order(page, 10) // Sharjah has 6 LED-12: 4 short
  await stepInView(page, 'so-rfq')
  await expect(page.getByTestId('so-rfq-hint')).toContainText('4 × LED-12')
  await stepInView(page, 'so-rfq')
  await page.getByTestId('so-rfq').click()
  await expect(dialog(page)).toContainText('Request supplier quotes')
  await expect(dialog(page).getByTestId('rfq-wh')).toHaveValue('WH-SHJ')
  await expect(dialog(page).getByRole('row').filter({ hasText: 'LED-12' }).locator('input[type=number]').first()).toHaveValue('4')
  if (big) await shot(page, 'rfq-demo-01-side-panel')
  // no supplier is ticked for the user any more: they pick at least two
  const boxes = dialog(page).getByTestId('rfq-sups').locator('input[type=checkbox]')
  await boxes.nth(0).check(); await boxes.nth(1).check()
  await dialog(page).getByTestId('rfq-save').click()
  await okToast(page, 'Request for quotation sent.')
  await page.keyboard.press('Escape') // the RFQ opened on top; the order is underneath
  await expect(page.getByTestId('so-rfqs')).toContainText('Open')
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  if (big) await shot(page, 'rfq-demo-02-order-shows-request')
  // Low Stock: LED-12 at Sharjah is already asked for, so the row shows the request
  await page.goto('/#/reports/low-stock')
  await expect(page.getByTestId('low-rfq-asked-LED-12-WH-SHJ')).toContainText('RFQ-')
  // Sales sees no supplier-quote step
  await as(page, 'sales')
  await page.goto('/#/reports/low-stock')
  await expect(page.locator('[data-testid^="low-rfq-"]')).toHaveCount(0)
})

test('Starter edition: no supplier quote comparison, so no button on the order or on Low Stock', async ({ page }) => {
  await page.goto('/#/settings/company')
  await page.getByTestId('edition-starter').click()
  await expect(page.getByTestId('edition-starter')).toHaveAttribute('aria-pressed', 'true')
  await as(page, 'owner')
  await order(page, 10)
  await expect(page.getByTestId('so-back-ordered')).toBeVisible()
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  await page.goto('/#/reports/low-stock')
  await expect(page.getByRole('heading', { name: 'Low Stock', level: 1 })).toBeVisible()
  await expect(page.locator('[data-testid^="low-rfq-"]')).toHaveCount(0)
})
