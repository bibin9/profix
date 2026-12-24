import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* UAT report of 24 Dec 2026: a wrong address says so, faint headline tiles, the Overview's own attention list, the item
   data banner, currencies with no rate, loading said as loading, a sales line named DISCOUNT, and Low Stock with stock low. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = (page: Page, h: string) => page.evaluate(x => { location.hash = x }, h)
const aed = (s: string) => Number(s.replace(/[^0-9.-]/g, ''))
const ROLES = ['layla', 'arjun', 'yousuf', 'aisha', 'mariam'] as const

for (const who of ROLES) test(`a wrong page of Reports, Settings, Masters or Transactions says Page not found, real ones open · ${who}`, async ({ page }) => {
  await signIn(page, who)
  for (const m of ['reports', 'settings', 'masters', 'transactions', 'sales']) {
    await go(page, `#/${m}/no-such-page`)
    if (m === 'sales' && who === 'mariam') { await expect(page.getByText('No access').first()).toBeVisible(); continue }
    await expect(page.getByTestId('not-found'), m).toBeVisible()
    await expect(page.locator('.layout-toggle.btn-on')).toHaveCount(0)
  }
  await go(page, '#/settings/no-such-page'); await expect(page.getByTestId('not-found')).toBeVisible()
  await shot(page, `01-wrong-address-${who}`)
  // Go to Home leaves it, and screens, groups and old addresses still open
  await page.getByTestId('not-found-home').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  for (const h of ['reports', 'reports/report-hub', 'reports/library', 'reports/overview', 'masters', 'masters/home', 'masters/inventory', 'transactions', 'transactions/home', 'transactions/sales']) {
    await go(page, `#/${h}`); await page.waitForTimeout(250)
    await expect(page.getByTestId('not-found'), h).toHaveCount(0)
  }
  if (who === 'layla') for (const h of ['settings', 'settings/company', 'settings/workflow-studio', 'settings/workflows', 'settings/lists', 'settings/demo', 'settings/danger', 'settings/audit', 'settings/email', 'reports/mis', 'reports/finance', 'reports/sales', 'masters/items', 'items', 'sales/customers']) {
    await go(page, `#/${h}`); await page.waitForTimeout(250)
    await expect(page.getByTestId('not-found'), h).toHaveCount(0)
  }
})

test('the solid headline tile is readable in Daylight, Midnight and Classic', async ({ page }) => {
  await signIn(page, 'layla')
  for (const look of ['daylight', 'midnight', 'classic']) {
    await page.getByTestId('user-menu').click(); await page.getByTestId(`look-${look}`).click(); await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(look)
    await go(page, '#/reports/insights')
    const tile = page.locator('.kpi.kpi-rich').first()
    await expect(tile).toBeVisible({ timeout: 20_000 })
    const c = await tile.evaluate(el => {
      const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const lum = (css: string) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = css; cv.fillRect(0, 0, 1, 1); const [r, g, b] = [...cv.getImageData(0, 0, 1, 1).data].map(v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
      const text = lum(getComputedStyle(el.querySelector('.kpi-value')!).color)
      const s = getComputedStyle(el), stops = s.backgroundImage.match(/(?:rgba?|color|oklab|oklch)\([^)]*\)/g) ?? [s.backgroundColor]
      return Math.min(...stops.map(x => { const b = lum(x); return (Math.max(text, b) + 0.05) / (Math.min(text, b) + 0.05) }))
    })
    expect(c, look).toBeGreaterThanOrEqual(4.5)
    await shot(page, `02-headline-tile-${look}`)
  }
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-daylight').click()
})

test('with the Home list hidden, the Overview names the orders to deliver, as Home does', async ({ page }) => {
  await signIn(page, 'layla')
  const o = await page.request.post('/api/sales-orders', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '40' }] } })
  expect(o.status(), await o.text()).toBe(200)
  await page.request.post(`/api/sales-orders/${(await o.json() as { id: string }).id}/confirm`, { data: {} })
  await page.reload()
  await go(page, '#/reports/home')
  const home = page.getByTestId('hw-attention')
  await expect(home).toBeVisible({ timeout: 20_000 })
  const words = (await home.innerText()).match(/\d+ sales orders? to deliver/)?.[0]
  expect(words).toBeTruthy()
  await shot(page, '03-home-attention')
  await page.getByTestId('home-customize').click()
  await page.getByTestId('home-cfg-w-attention-show').uncheck()
  const own = page.locator('.card.attention')
  await expect(own).toContainText(words!, { timeout: 20_000 })
  await expect(own.locator('.count')).not.toHaveText('0')
  await own.scrollIntoViewIfNeeded()
  await shot(page, '03-overview-attention')
  await page.getByTestId('home-cancel').click()
  await expect(home).toBeVisible()
})

test('Currencies: loading is not said as "No currencies yet", and a currency with no rate says Not set', async ({ page }) => {
  await signIn(page, 'arjun')
  let free = () => {}
  const hold = new Promise<void>(r => { free = r })
  await page.route('**/api/currencies', async r => { await hold; await r.continue() })
  await go(page, '#/finance/currencies')
  await expect(page.getByText('Currency master')).toBeVisible()
  await expect(page.locator('.skel-rows').first()).toBeVisible()
  await expect(page.getByText('No currencies yet')).toHaveCount(0)
  await shot(page, '04-currencies-loading')
  free()
  await expect(page.getByTestId('cur-edit-USD')).toBeVisible()
  await expect(page.getByTestId('fx-unset-KWD')).toHaveText('Not set')
  await expect(page.locator('main')).not.toContainText('= ? AED')
  await shot(page, '04-currencies')
})

test('Bank & Cash says Loading while its chart loads', async ({ page }) => {
  let free = () => {}
  const hold = new Promise<void>(r => { free = r })
  await page.route(/BankBalanceChart-.*\.js/, async r => { await hold; await r.continue() })
  await signIn(page, 'arjun')
  await go(page, '#/finance/bank')
  await expect(page.locator('.chart-loading-text').first()).toHaveText('Loading…', { timeout: 20_000 })
  await shot(page, '05-bank-chart-loading')
  free()
  await expect(page.getByTestId('bank-chart-account')).toBeVisible({ timeout: 20_000 })
})

test('a sales line named DISCOUNT says it adds to the total; the Disc % column takes off', async ({ page }) => {
  await signIn(page, 'layla')
  const made = await page.request.post('/api/items', { data: { sku: 'DISCOUNT', name: 'DISCOUNT', uom: 'PCS', kind: 'service', price: '0' } })
  expect(made.status(), await made.text()).toBe(200)
  await page.reload()
  await go(page, '#/inventory/items')
  await expect(page.locator('main')).toContainText('DISCOUNT', { timeout: 20_000 })
  // the banner counts stock items only: this service is not among them, and the wording says stock items
  const banner = page.getByTestId('item-checks')
  if (await banner.count() && /list price 0/.test(await banner.innerText())) await expect(banner).toContainText(/stock items? (has|have) list price 0/)
  await signIn(page, 'aisha')
  await go(page, '#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('line-adds-LED-12')).toHaveCount(0)
  const before = aed(await page.locator('.pt-grand b').first().innerText())
  await addItem(page, 'DISCOUNT')
  await page.getByTestId('amt-DISCOUNT').fill('10')
  const note = page.getByTestId('line-adds-DISCOUNT')
  await expect(note).toContainText('This line adds AED 10.00 to the total. It does not take it off.')
  expect(aed(await page.locator('.pt-grand b').first().innerText())).toBeCloseTo(before + 10.5, 2)
  await shot(page, '06-discount-line-warning')
  // free of charge: nothing is added, so nothing is said
  await page.getByTestId('amt-DISCOUNT').fill('0')
  await expect(note).toHaveCount(0)
  await page.getByRole('button', { name: 'Remove DISCOUNT' }).click()
  await page.getByTestId('disc-LED-12').fill('10')
  await expect.poll(async () => aed(await page.locator('.pt-grand b').first().innerText())).toBeLessThan(before)
  await shot(page, '06-real-discount')
})

test('Low Stock opens with an item below its reorder level, for each role that sees stock', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  for (const who of ['layla', 'arjun', 'yousuf', 'aisha']) {
    await signIn(page, who)
    await go(page, '#/reports/low-stock')
    await expect(page.locator('main table tbody tr').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('main table tbody')).not.toContainText('Nothing')
    await shot(page, `07-low-stock-${who}`)
  }
  expect(errors).toEqual([])
})
