import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* PFQA-002 on the screens: the inventory value of the Home card, of Home by warehouse and by category, of Branches & Warehouses
   and of Stock on Hand & Valuation is one figure, after receipts at prices that leave long average costs in several warehouses.
   The Home card shows thousands with one decimal, so it is compared in its own form; the others are compared to the fils. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200) }
const post = async <T,>(page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const open = async (page: Page, hash = '') => { await page.goto('/' + hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const fils = (s: string) => { const m = s.replace(/[\u2066-\u2069\u200e\u200f]/g, '').match(/-?[\d,]+\.\d{2}/g); expect(m, s).toBeTruthy(); return Math.round(Number(m!.at(-1)!.replace(/,/g, '')) * 100) }
const short = (f: number) => (f / 100 >= 1e6 ? `${(f / 1e8).toFixed(2)}M` : `${(f / 1e5).toFixed(1)}K`)
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Home by warehouse or by category: the total in its heading, and the rows of its table. */
const widget = async (page: Page, id: string) => {
  const w = page.locator('.hw', { has: page.getByTestId(`hw-${id}-table`) })
  await w.scrollIntoViewIfNeeded()
  const total = fils(await w.locator('.hw-meta').first().innerText())
  if (await page.getByTestId(`hw-${id}-table`).getAttribute('aria-pressed') !== 'true') await page.getByTestId(`hw-${id}-table`).click()
  const rows = await page.getByTestId(`hw-${id}-tbl`).locator('tbody tr').allInnerTexts()
  return { w, total, rows: rows.map(fils) }
}
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)
/** The Total row of Stock on Hand & Valuation. */
const report = async (page: Page) => { await open(page, '#/reports/stock-valuation'); const t = page.locator('tfoot tr').last(); await expect(t).toBeVisible(); return fils(await t.innerText()) }

/** The Warehouse starting layout has both breakdowns; the Owner takes it for these tests and goes back to the standard one after. */
const bothBreakdowns = async (page: Page) => { await open(page); await page.getByTestId('home-customize').click(); await page.locator('.hd-starter', { hasText: 'Warehouse' }).click(); await page.getByTestId('home-save').click(); await expect(page.getByTestId('hw-inventory-cat-table')).toBeVisible() }

test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 10_000 })
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); expect((await page.request.delete('/api/me/home-layout', { data: {} })).ok()).toBe(true); await page.close() })
test.afterEach(() => forgetBranches())
test('setup: receipts at uneven prices in two warehouses, and one delivery', async ({ page }) => {
  await as(page, 'layla')
  for (const [wh, lines] of [['WH-DXB-MAIN', [['LED-12', 7, '11.37'], ['SKT-13A', 13, '9.11'], ['CBL-25', 3, '101.77']]], ['WH-SHJ', [['LED-12', 11, '12.83'], ['SWT-1G', 17, '7.77'], ['LED-18', 9, '28.91']]]] as const) {
    const po = await post<{ id: string; status: string }>(page, '/purchase-orders', { supplierId: 's1', wh, lines: lines.map(([sku, qty, unitPrice]) => ({ sku, qty, unitPrice })) })
    if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
    await post(page, `/purchase-orders/${po.id}/receive`)
  }
  const so = await post<{ id: string }>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }] })
  await post(page, `/sales-orders/${so.id}/confirm`); await post(page, `/sales-orders/${so.id}/invoice`, { deliver: true })
  await bothBreakdowns(page)
})

test('the card, both breakdowns, the warehouses page and the valuation report show one total', async ({ page }) => {
  await as(page, 'layla')
  const total = await report(page); await shot(page, 'inv-01-valuation-report')
  await open(page)
  await expect(page.getByTestId('home-kpi-value')).toContainText(short(total)); await shot(page, 'inv-02-home-card')
  for (const id of ['inventory', 'inventory-cat']) {
    const r = await widget(page, id)
    expect(r.total, id).toBe(total); expect(sum(r.rows), `${id}: rows`).toBe(total)
    await r.w.scrollIntoViewIfNeeded(); await shot(page, `inv-03-home-${id}`)
  }
  await open(page, '#/branches/locations')
  const whs = page.locator('.wh-row'); await expect(whs.first()).toBeVisible()
  expect(sum((await whs.allInnerTexts()).map(fils))).toBe(total)
})

test('tablet, phone, Arabic and dark: the breakdowns still agree and fit', async ({ page }) => {
  await as(page, 'layla')
  const total = await report(page)
  for (const [name, width, height] of [['tablet', 820, 1180], ['phone', 390, 844]] as const) {
    await page.setViewportSize({ width, height }); await open(page)
    for (const id of ['inventory', 'inventory-cat']) { const r = await widget(page, id); expect(r.total, `${name} ${id}`).toBe(total); expect(sum(r.rows), `${name} ${id}`).toBe(total) }
    expect(await wide(page), name).toBeLessThanOrEqual(0); await shot(page, `inv-04-${name}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 }); await open(page)
  await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.keyboard.press('Escape'); await open(page)
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const id of ['inventory', 'inventory-cat']) { const r = await widget(page, id); expect(r.total, `Arabic ${id}`).toBe(total); expect(sum(r.rows)).toBe(total) }
  await shot(page, 'inv-05-arabic-dark')
})
