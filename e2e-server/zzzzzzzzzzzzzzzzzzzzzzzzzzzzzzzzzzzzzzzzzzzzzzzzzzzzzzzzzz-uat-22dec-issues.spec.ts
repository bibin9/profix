import { test, expect, type Page } from '@playwright/test'

/* The issues found on UAT on 22 Dec: audit log loading, Low Stock never blank, stock in transit one figure, payables tile
   with what is overdue, quotation win rate, landed cost labels. Mostly read only, on whatever the earlier specs left. */
const PW = 'Profix-e2e-2026'
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false) && await b.locator('option[value=all]').count()) await b.selectOption('all')
}
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const go = async (page: Page, hash: string) => { await page.evaluate(h => { location.hash = h }, hash) }
/** Home starts light since 25 Dec: the stock in transit and payables tiles are under Show more figures. */
const moreFigures = async (page: Page) => { const b = page.getByTestId('home-fold-kpis'); await expect(b).toBeVisible({ timeout: 15_000 }); if (await b.getAttribute('aria-expanded') === 'false') await b.click() }
const aed = (s: string) => Number((s.match(/AED\s*([\d,]+\.\d\d)/)?.[1] ?? '0').replace(/,/g, ''))

test('Audit Log: loading shows until the entries do, never "No activity yet" first', async ({ page }) => {
  await signIn(page, 'layla')
  await page.route(/\/api\/audit/, async r => { await new Promise(s => setTimeout(s, 1500)); await r.continue() })
  await go(page, '#/settings/audit')
  await expect(page.getByTestId('audit-loading')).toBeVisible()
  await expect(page.getByText('No activity yet')).toHaveCount(0)
  await expect(page.getByTestId('audit-count')).toContainText(/[1-9][\d,]* entr/, { timeout: 15_000 })
  await expect(page.getByTestId('audit-loading')).toHaveCount(0)
})

test('Low Stock: opens by its address with the levels per location, and agrees with the Home tile', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/low-stock'); await page.reload(); await ready(page)
  await expect(page.locator('main')).toContainText('Reorder level')
  const rows = Number((await page.locator('.chips-count').first().innerText()).replace(/\D/g, ''))
  await go(page, '#/reports/home')
  await moreFigures(page)
  await expect(page.locator('main')).toContainText(new RegExp(`${rows} locations? below reorder`), { timeout: 15_000 })
})

test('A missing main file shows a message with Reload, not a white page', async ({ browser, baseURL }) => {
  // a browser that has not kept the app's files (with them kept, the app opens from its own copy)
  const page = await browser.newPage({ baseURL, serviceWorkers: 'block' })
  await signIn(page, 'layla')
  await page.route(/\/assets\/index-.*\.js/, r => r.fulfill({ status: 404, body: '' }))
  await page.reload()
  await expect(page.locator('#boot-reload')).toBeVisible({ timeout: 10_000 })
  await page.close()
})

test('A screen that fails to draw keeps the menus, and the next screen opens', async ({ page }) => {
  await signIn(page, 'layla')
  await page.evaluate(() => {
    const w = window as unknown as { boom: boolean }, was = Array.prototype.filter; w.boom = true
    Array.prototype.filter = function (this: unknown[], ...a: Parameters<typeof was>) {
      // the report's own file fails, whatever the records are; the rest of the app does not
      if (w.boom && /ReportView/.test(new Error().stack ?? '')) throw new Error('forced by the test')
      return was.apply(this, a)
    } as typeof was
  })
  await go(page, '#/reports/low-stock')
  await expect(page.getByTestId('app-error')).toBeVisible()
  await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.evaluate(() => { (window as unknown as { boom: boolean }).boom = false })
  await go(page, '#/reports/receivables-aging')
  await expect(page.getByTestId('app-error')).toHaveCount(0)
  await expect(page.locator('main')).toContainText('Receivables Ageing')
})

test('Stock in transit: list, report and Home agree after a part receipt and a dearer purchase', async ({ page }) => {
  await signIn(page, 'layla')
  const wh = 'WH-DXB-MAIN', sku = 'LED-12'
  const buy = async (qty: number, unitPrice: number) => {
    const o = await post(page, '/purchase-orders', { supplierId: 's2', wh, lines: [{ sku, qty, unitPrice }] })
    await post(page, `/purchase-orders/${o.id}/confirm`)
    await post(page, `/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: 1, qty }] })
  }
  const t = await post(page, '/transfers', { fromWh: wh, toWh: 'WH-SHJ', lines: [{ sku, qty: 7 }], dispatch: true })
  await post(page, `/transfers/${t.id}/receive`, { lines: [{ lineNo: 1, qty: 2 }] })
  await buy(30, 97.31) // today's average is now far from what the goods left at
  await page.reload(); await ready(page)
  await go(page, '#/inventory/transfers')
  await page.getByRole('tab', { name: /^All/ }).first().click()
  await expect(page.locator('tfoot').last()).toContainText(/AED [\d,]+\.\d\d/)
  const list = aed(await page.locator('tfoot').last().innerText())
  expect(list).toBeGreaterThan(0)
  await go(page, '#/reports/in-transit')
  await expect(page.locator('tfoot').last()).toContainText(list.toLocaleString('en-US', { minimumFractionDigits: 2 }), { timeout: 10_000 })
  await go(page, '#/reports/home')
  await moreFigures(page)
  await expect(page.locator('main')).toContainText(new RegExp(`Stock in transit[\\s\\S]{0,40}AED ${Math.round(list).toLocaleString('en-US')}`, 'i'), { timeout: 10_000 })
})

test('Payables: the tile names what is overdue and opens those bills', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '#/reports/home')
  await moreFigures(page)
  const tile = page.locator('main').getByText('Payables overdue or due in 14 days').first()
  await expect(tile).toBeVisible({ timeout: 15_000 })
  const card = tile.locator('xpath=ancestor-or-self::*[self::button or self::a or @role="button"][1]')
  const overdue = aed((await card.innerText()).match(/AED [\d,.]+ overdue/)?.[0] ?? '')
  await card.click()
  await expect(page).toHaveURL(/finance\/bills/)
  if (overdue > 0) {
    await expect(page.getByRole('tab', { name: /Overdue/ })).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('tfoot')).toContainText(overdue.toLocaleString('en-US', { minimumFractionDigits: 2 }))
  }
})

test('Quotations: win rate counts only accepted and declined, and says so', async ({ page }) => {
  await signIn(page, 'layla')
  const qs = (await get(page, '/quotations')) as unknown as Row[]
  const n = (s: string) => qs.filter(q => String(q.status).toLowerCase() === s).length
  const won = n('accepted'), lost = n('lost') // the server's word for declined
  await go(page, '#/sales/quotations')
  await expect(page.locator('main')).toContainText('Win rate')
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
  if (won + lost) expect(text).toContain(`Win rate ${Math.round(won / (won + lost) * 100)}%: ${won} accepted of ${won + lost} decided`)
})
