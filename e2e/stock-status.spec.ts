import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* BRD v1.3, BR-89 and BR-94 in the demo: the Item Stock Status report worked out in the browser, and the Backordered and
   On order badges on sales order lines. Sharjah has 6 of LED-12 and Dubai Main 84 in the seed. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})
const as = async (page: Page, role: string) => { await page.goto('/#/reports'); await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + role).click() }
const dialog = (page: Page) => page.getByRole('dialog').last()
const addLine = async (page: Page, sku: string) => { await addItem(dialog(page), sku) }
const num = (s: string) => Number(s.replace(/[^\d.-]/g, ''))

test('a Sharjah order beyond stock: Backordered on the line, then the report shows held, back order and Available never below 0', async ({ page }, info) => {
  const big = info.project.name === '1440x900'
  await as(page, 'owner')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('c1')
  await page.getByTestId('so-wh').selectOption('WH-SHJ')
  await addLine(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('10')
  await expect(page.getByTestId('avail-LED-12')).toContainText('6 available')
  await expect(page.getByTestId('backordered-LED-12')).toContainText('Backordered 4')
  if (big) await shot(page, 'ss-demo-01-new-order-backordered')
  await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-invoice')).toBeVisible()
  await expect(page.getByTestId('so-backordered-LED-12')).toHaveText('Backordered 4')
  if (big) await shot(page, 'ss-demo-02-saved-order-backordered')
  await page.keyboard.press('Escape')

  await page.goto('/#/reports/stock-status')
  await expect(page.getByRole('heading', { name: 'Item Stock Status', level: 1 })).toBeVisible()
  const f = (k: string, wh: string) => page.getByTestId(`ss-${k}-LED-12-${wh}`)
  await expect(f('onHand', 'WH-SHJ')).toBeVisible()
  expect(num(await f('onHand', 'WH-SHJ').innerText())).toBe(6)
  // committed is everything sold on open orders; back order is the part the stock does not cover (changed on UAT before 26 Dec)
  expect(num(await f('committed', 'WH-SHJ').innerText())).toBe(10)
  expect(num(await f('available', 'WH-SHJ').innerText())).toBe(0)
  expect(num(await f('backOrder', 'WH-SHJ').innerText())).toBe(4)
  await f('backOrder', 'WH-SHJ').click()
  await expect(page.getByTestId('stock-figure-total-backOrder')).toContainText('4')
  if (big) await shot(page, 'ss-demo-03-report-back-order-documents')
})
