import { test, expect, type Page } from '@playwright/test'
import { showAllHome } from './home-open'
import { forgetBranches } from './branch-memory'

/*
 * The Home tabs (dashboard ideas, 23 Dec): Overview is the Home everyone had; Sales and profit, Collections and cash and
 * Stock and operations each have their own cards and charts, and every bar lists its documents in a panel on Home.
 * Screenshots go to HOME_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.HOME_DIR
const shot = async (page: Page, name: string, full = false) => { if (DIR) { await page.waitForTimeout(350); await page.screenshot({ path: `${DIR}/${name}.png`, fullPage: full }) } }
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id && me.company.id !== 'marwa') { expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).ok()).toBe(true); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
  await expect(page.getByTestId('home-page')).toBeVisible()
}
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post(url, { data }); expect(r.status(), `${url} ${await r.text()}`).toBe(200); return r.json() }
const get = async (page: Page, url: string) => (await page.request.get(url)).json()
const T = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10), M = T.slice(0, 7)
const day = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)
const tab = async (page: Page, id: string) => { await page.getByTestId(`home-tab-${id}`).click(); await expect(page.getByTestId(`home-tab-${id}`)).toHaveAttribute('aria-selected', 'true'); await expect(page.getByTestId('home-widgets')).toBeVisible({ timeout: 20_000 }) }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)

test.afterEach(() => forgetBranches())
test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('setup: sales by two salespeople in two branches, receipts, cheques, quotations, a late order, targets and a holiday', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'layla')
  const men = await get(page, '/api/salesmen') as { id: string; name: string }[]
  const aisha = men.find(m => /aisha/i.test(m.name))?.id ?? (await get(page, '/api/users') as { id: string; name: string }[]).find(u => /aisha/i.test(u.name))!.id
  const agent = await post(page, '/api/salesmen', { name: 'Hassan Outdoor', branchId: 'BR-SHJ' })
  for (const [salesmanId, amount] of [[aisha, '23000'], [agent.id, '11500']]) expect((await page.request.put('/api/salesman-targets', { data: { salesmanId, month: M, amount } })).status()).toBe(200)
  const h = { from: '09:00', to: '18:00' }, setup = await get(page, '/api/process/setup')
  const cal = await page.request.put('/api/process/calendar', { data: { active: false, version: setup.calendar.version, hours: [null, h, h, h, h, h, null], branches: [], holidays: [{ name: 'National Day', from: `${M}-02`, to: `${M}-03`, branchId: null }] } })
  expect(cal.status(), await cal.text()).toBe(200)
  const sell = (customerId: string, wh: string, sku: string, qty: string, unitPrice: string, salesmanId: string | null, date = T, taxCode?: string) => post(page, '/api/sales-invoices', { customerId, wh, date, salesmanId, lines: [{ sku, qty, unitPrice, taxCode }], deliver: true })
  const a = await sell('c1', 'WH-DXB-MAIN', 'LED-12', '12', '95.00', aisha)
  await sell('c5', 'WH-DXB-MAIN', 'SWT-1G', '20', '14.00', aisha, `${M}-01` < T ? `${M}-01` : T)
  await sell('c3', 'WH-DXB-MAIN', 'LED-12', '2', '95.00', null, T, 'OS')
  const s = await sell('c4', 'WH-SHJ', 'SKT-13A', '30', '22.00', agent.id)
  for (const reference of ['TRF 881', 'TRF 881']) await post(page, '/api/customer-receipts', { customerId: 'c1', date: T, bankAccount: '1110', amount: '150.00', reference, branchId: 'BR-DXB', allocations: [{ invoiceId: a.id, amount: '150.00' }] })
  const chq = (no: string, days: number, amount: string) => post(page, '/api/pdcs/receive', { customerId: 'c4', chequeNo: no, bankName: 'ENBD', chequeDate: day(days), amount, date: day(Math.min(days, 0)), invoiceIds: [s.id], branchId: 'BR-SHJ' })
  await chq('000451', -7, '50.00'); await chq('000452', 5, '60.00')
  for (const [no, end] of [['000453', 'clear'], ['000454', 'bounce']]) { const q = await chq(no, -2, '40.00'); await post(page, `/api/pdcs/${q.id}/deposit`, {}); await post(page, `/api/pdcs/${q.id}/${end}`, end === 'bounce' ? { reason: 'Insufficient funds' } : {}) }
  const quote = (customerId: string, qty: string) => post(page, '/api/quotations', { customerId, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty, unitPrice: '95.00' }] })
  const won = await quote('c1', '5'), lost = await quote('c3', '3'); await quote('c5', '2')
  await post(page, `/api/quotations/${won.id}/convert`, { customerRef: 'LPO-77' })
  await post(page, `/api/quotations/${lost.id}/lost`, { reason: 'Price' })
  const po = await post(page, '/api/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', date: day(-20), expectedDate: day(-4), lines: [{ sku: 'CBL-25', qty: '12', unitPrice: '40' }] })
  await post(page, `/api/purchase-orders/${po.id}/confirm`, {})
  const po2 = await post(page, '/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', date: day(-9), expectedDate: T, lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '20' }] })
  await post(page, `/api/purchase-orders/${po2.id}/confirm`, {}); await post(page, `/api/purchase-orders/${po2.id}/receive`, {})
})

test('Owner: Overview is the Home of before; Sales and profit shows each day against its target and opens the invoices behind it', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.getByTestId('home-tab-overview')).toHaveAttribute('aria-selected', 'true')
  await showAllHome(page)
  for (const w of ['hw-trend', 'hw-attention', 'hw-category', 'hw-branch', 'hw-ar-age', 'hw-customers', 'hw-products', 'hw-inventory', 'hw-stock-flow', 'home-dash']) await expect(page.getByTestId(w)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('hw-daily-sales')).toHaveCount(0)
  await shot(page, '01-owner-overview')
  await tab(page, 'sales')
  await expect(page.getByTestId('hw-daily-tbl')).toBeVisible()
  await expect(page.getByTestId('hw-daily-days')).toContainText('Working hours and holidays')
  await shot(page, '02-owner-sales-tab', true)
  const row = page.locator('[data-testid^="hw-daily-row-"]', { hasText: 'Aisha' })
  const cell = row.locator(`[data-testid$="-${T}"]`)
  await expect(cell).toContainText('1.1K')
  // the National Day columns are holidays for everyone
  if (T >= `${M}-03`) await expect(row.locator('.dg-holiday')).toHaveCount(2)
  await cell.click()
  await expect(page.getByTestId('home-list')).toContainText('1,140.00')
  await shot(page, '03-day-lists-its-invoices')
  // the invoice opens over the list; Esc closes the invoice first, then the list
  await page.getByTestId('home-list-tbl').getByRole('button').first().click()
  await expect(page.locator('.drawer')).toBeVisible(); await expect(page.getByTestId('home-list')).toBeVisible()
  await shot(page, '04-invoice-over-the-list')
  await page.keyboard.press('Escape'); await expect(page.locator('.drawer')).toHaveCount(0); await expect(page.getByTestId('home-list')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(page.getByTestId('home-list')).toHaveCount(0)
  // the month before has no Next until it is reached
  await expect(page.getByTestId('hw-daily-next')).toHaveCount(0)
  await page.getByTestId('hw-daily-prev').click(); await expect(page.getByTestId('hw-daily-next')).toBeVisible()
  await page.getByTestId('hw-daily-next').click(); await expect(page.getByTestId('hw-daily-next')).toHaveCount(0)
  await expect(page.getByTestId('hw-quotes-rate')).toContainText('became an order')
  await page.getByTestId('hw-quotes').getByRole('button', { name: /table/i }).first().click()
  await expect(page.getByTestId('hw-quotes-tbl')).toBeVisible()
  // the tab is kept on reload
  await page.reload(); await expect(page.getByTestId('home-tab-sales')).toHaveAttribute('aria-selected', 'true')
})

test('Owner: Collections and cash: ageing bars list invoices, cheques by when they fall due, and the data checks find the doubled receipt', async ({ page }) => {
  await signIn(page, 'layla'); await tab(page, 'cash')
  await expect(page.getByTestId('hw-collected')).toBeVisible(); await expect(page.getByTestId('hw-cheques')).toBeVisible()
  await expect(page.getByTestId('hw-check-double-receipts')).toBeVisible({ timeout: 20_000 })
  await shot(page, '05-owner-cash-tab', true)
  for (const c of ['ar', 'ap', 'stock']) await expect(page.getByTestId(`hw-check-${c}`)).toHaveClass('ok')
  for (const c of ['double-receipts', 'sales-no-vat', 'cheques']) await expect(page.getByTestId(`hw-check-${c}`)).toHaveClass('bad')
  await page.getByTestId('hw-check-double-receipts-show').click()
  await expect(page.getByTestId('home-list')).toContainText('TRF 881'); await shot(page, '06-doubled-receipts-listed')
  await page.keyboard.press('Escape')
  await page.getByTestId('hw-cheques-pick-Bounced-a').focus(); await page.keyboard.press('Enter')
  await expect(page.getByTestId('home-list')).toContainText('000454'); await shot(page, '07-bounced-cheques-listed'); await page.keyboard.press('Escape')
  await page.getByTestId('hw-ar-age-pick-0').focus(); await page.keyboard.press('Enter')
  await expect(page.getByTestId('home-list')).toBeVisible(); await shot(page, '08-ageing-bar-lists-invoices'); await page.keyboard.press('Escape')
  // reversing one of the pair clears the check
  const rs = await get(page, '/api/customer-receipts') as { id: string; reference?: string }[]
  await post(page, `/api/settlements/customer-receipts/${rs.find(r => r.reference === 'TRF 881')!.id}/reverse`, { reason: 'Entered twice' })
  await page.getByTestId('hw-data-checks-again').click()
  await expect(page.getByTestId('hw-check-double-receipts')).toHaveClass('ok')
  await expect(page.getByTestId('hw-check-double-receipts-show')).toHaveCount(0)
})

test('Owner: Stock and operations lists the late order of a supplier', async ({ page }) => {
  await signIn(page, 'layla'); await tab(page, 'stock')
  await expect(page.getByTestId('hw-supplier-rate')).toContainText('1 of 2')
  await shot(page, '09-owner-stock-tab', true)
  await page.getByTestId('hw-supplier-s1').click()
  await expect(page.getByTestId('home-list')).toContainText('Still to arrive'); await shot(page, '10-late-orders-listed')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('hw-supplier-s3')).toBeDisabled() // nothing late to list
})

for (const [who, tabs, never] of [['arjun', ['overview', 'sales', 'cash', 'stock'], []], ['aisha', ['overview', 'sales'], ['cash']], ['yousuf', ['overview', 'stock'], ['sales', 'cash']], ['mariam', [], ['sales', 'cash', 'stock']]] as const) {
  test(`${who} sees only the tabs of the role, and nothing refused by the server`, async ({ page }) => {
    const bad: string[] = []
    page.on('response', r => { if (/\/api\/home\//.test(r.url()) && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`) })
    await signIn(page, who)
    if (!tabs.length) await expect(page.getByTestId('home-tabs')).toHaveCount(0)
    for (const t of tabs) { await tab(page, t); await page.waitForTimeout(300); await shot(page, `11-${who}-${t}`, true); await fits(page) }
    for (const t of never) await expect(page.getByTestId(`home-tab-${t}`)).toHaveCount(0)
    if (who === 'aisha') { // two branches, not Sharjah: its salesperson's sales are not in the grid
      await expect(page.locator('[data-testid^="hw-daily-row-"]', { hasText: 'Aisha' })).toBeVisible()
      await expect(page.getByTestId('hw-daily-sold')).not.toHaveAttribute('title', /660/)
    }
    expect(bad).toEqual([])
  })
}

test('phone, dark and Arabic: every tab fits', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'layla')
  await page.setViewportSize({ width: 390, height: 844 })
  for (const t of ['sales', 'cash', 'stock']) { await tab(page, t); await page.waitForTimeout(300); await fits(page); await shot(page, `12-phone-${t}`, true) }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.keyboard.press('Escape')
  for (const t of ['sales', 'cash', 'stock']) { await tab(page, t); await fits(page); await shot(page, `13-dark-${t}`, true) }
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.keyboard.press('Escape')
  await page.getByTestId('lang-toggle').click()
  for (const t of ['sales', 'cash', 'stock']) {
    await tab(page, t); await fits(page); await shot(page, `14-arabic-${t}`, true)
    // no English sentence is left: names, item codes and AED are data
    const left = await page.getByTestId('home-widgets').evaluate(el => [...el.querySelectorAll('h3, .hw-tool, .hw-legend span, .hd-checks b, .hd-checks div > span, .hd-meters .small, .hw-m6-sum')].map(x => (x.textContent ?? '').trim()).filter(x => /[A-Za-z]{4,}/.test(x)))
    expect(left).toEqual([])
  }
  await page.getByTestId('lang-toggle').click()
})
