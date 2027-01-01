import { summaryView } from './register-view.ts'
import { test, expect, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'
import { completeTax } from './party-helpers'

/* 31 Dec, the combined check of the day's changes: the gaps it found, each held here. */
const SHOTS = process.env.SHOTS_DIR, PW = 'Profix-e2e-2026', PHONE = { width: 390, height: 844 }
test.use({ storageState: { cookies: [], origins: [] }, deviceScaleFactor: 2 })
test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })
const at = (page: Page, id: string) => page.getByTestId(id)
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.addInitScript(() => { if (sessionStorage.getItem('en')) return; sessionStorage.setItem('en', '1'); const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'en'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
}
/** The sample company makes nothing until its owner says so: the screens of manufacturing and shifts are switched on. */
const makesThings = async (page: Page) => {
  const f0 = await (await page.request.get('/api/company/features')).json() as object
  expect((await page.request.put('/api/company/features', { data: { ...f0, industries: ['trading', 'contracting', 'manufacturing'], hiddenPages: [], hiddenModules: [], edition: 'business' } })).status()).toBe(200)
}
const open = async (page: Page, route: string) => { await page.goto('/#/' + route); await expect(page.locator('main h1').first()).toBeVisible() }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)

for (const [route, bar, filter] of [['sales/cash-collection', 'cc-bar', 'cc-salesman'], ['sales/pending-deliveries', 'pd-bar', 'pd-customer']] as const) for (const phone of [false, true])
  test(`${route} opens like the other reports${phone ? ' on a phone' : ''}: dates, and the rest behind Filters`, async ({ page }) => {
    if (phone) await page.setViewportSize(PHONE)
    await signIn(page, 'layla'); await open(page, route)
    await expect(page.locator('.topbar')).toBeVisible() // 1 Jan: the menus stay, and with them the top bar's Branch
    // on a phone the dates are behind the button too (1 Jan)
    if (phone) await expect(at(page, bar).locator('input[type=date]').first()).toBeHidden(); else await expect(at(page, bar).locator('input[type=date]').first()).toBeVisible()
    await expect(at(page, filter)).toBeHidden()
    await at(page, `${bar}-filters`).click(); await expect(at(page, filter)).toBeVisible(); await expect(at(page, bar).locator('input[type=date]').first()).toBeVisible(); await expect(at(page, 'rf-branch')).toHaveCount(0)
    await fits(page); await shot(page, `gap-${bar}-${phone ? 'phone' : 'desk'}`)
    // the branch chosen on the top bar is the one the report shows
    await at(page, 'branch-select').selectOption('BR-SHJ'); await expect(page.locator('.page-head .scope, .scope').first()).toContainText('Sharjah')
  })

test('on a phone the branch and the warehouse stand on one line, and the dates of Daily Sales have room', async ({ page }) => {
  await page.setViewportSize(PHONE); await signIn(page, 'layla')
  for (const route of ['reports/receivables-aging', 'sales/daily-sales', 'sales/cash-collection']) {
    await open(page, route); const s = page.locator('.scope').first(); await expect(s).toBeVisible()
    const pin = (await s.locator('svg').first().boundingBox())!, wh = (await at(page, 'warehouse-select').first().boundingBox())!
    expect(Math.abs(pin.y + pin.height / 2 - (wh.y + wh.height / 2)), route).toBeLessThan(8)
  }
  await open(page, 'sales/daily-sales'); await page.locator('.rf-btn').locator('visible=true').first().click()
  for (const id of ['ds-from', 'ds-to']) expect((await at(page, id).boundingBox())!.width, id).toBeGreaterThan(130)
  const day = await at(page, 'ds-from').inputValue(); await at(page, 'ds-prev').click(); await expect(at(page, 'ds-from')).not.toHaveValue(day)
  await fits(page)
})

test('on a phone the register tab that is open is in full view', async ({ page }) => {
  await page.setViewportSize(PHONE); await signIn(page, 'layla'); await open(page, 'procurement/register/goods_receipt')
  const tab = at(page, 'reg-tab-goods_receipt'); await expect(tab).toBeVisible(); await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect.poll(async () => { const b = (await tab.boundingBox())!; return b.x >= 0 && b.x + b.width <= 390 }).toBe(true)
  await shot(page, 'gap-register-tab-phone')
})

test('new subcontract and work orders start with nothing chosen', async ({ page }) => {
  await signIn(page, 'layla'); await makesThings(page); await open(page, 'manufacturing/subcontracting')
  await expect(at(page, 'sco-supplier')).toHaveValue(''); await expect(at(page, 'sco-bom')).toHaveValue('')
  await at(page, 'sco-create').click(); await expect(page.locator('.toast, .error-toast, [role=alert]').first()).toContainText('Choose')
  await open(page, 'manufacturing/work-orders'); await at(page, 'wo-new').click()
  await expect(at(page, 'wo-bom')).toHaveValue(''); await expect(at(page, 'wo-new-qty')).toHaveValue('')
})

test('money on account from a customer who is not in the list yet: + New, and the receipt keeps what was typed', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'finance/receipts'); await page.getByRole('button', { name: 'New receipt' }).first().click()
  const amount = page.locator('.drawer').last().locator('[data-testid="rcpt-amount"]'); if (await amount.count()) await amount.fill('750')
  await at(page, 'rcpt-customer').selectOption('__new__')
  const name = `Walk In Trading ${Date.now() % 100000}`; const pop = page.locator('.drawer').last()
  await expect(at(page, 'party-name')).toBeVisible(); await at(page, 'party-name').fill(name); await at(page, 'party-phone').fill('501112255'); await completeTax(pop); await shot(page, 'gap-receipt-new-customer')
  await pop.getByTestId('party-save').click()
  await expect(at(page, 'rcpt-customer').locator('option:checked')).toHaveText(name)
  if (await amount.count()) await expect(amount).toHaveValue('750')
  await shot(page, 'gap-receipt-customer-chosen')
})

test('the new screens read in Arabic', async ({ page }) => {
  await signIn(page, 'layla'); await makesThings(page); await page.goto('/#/hr/home'); await expect(at(page, 'user-menu')).toBeVisible()
  await page.locator('.lang-btn:visible').first().click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const [route, words] of [['hr/shifts', ['Week of', 'Employee', 'headcount', 'Mon ']], ['settings/custom-fields', ['Fields on', 'Field name', 'Show in list']], ['manufacturing/boms', ['New BOM', 'average cost']], ['manufacturing/subcontracting', ['Due back', 'materials still here']],
    ['sales/cash-collection', ['A cash sale', 'Days taken']], ['sales/pending-deliveries', ['Order lines', 'Part in stock']], ['procurement/grn-register', ['Agrees', 'Billed qty']]] as const) {
    await open(page, route); await page.waitForTimeout(600)
    for (const w of words) await expect(page.locator('main'), `${route}: ${w}`).not.toContainText(w)
  }
})

test('one cash sale part paid, one of a service in Sharjah and a receipt on account read the same on every report', async ({ page }) => {
  await signIn(page, 'layla')
  const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() }
  const day = '2026-12-05' // a day no other test sells on
  await post('/items', { sku: 'SRV-COMB', name: 'Site survey', brand: 'Generic', kind: 'service', uom: 'PCS', salePrice: '150' })
  const part = await post('/sales-invoices', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: day, saleType: 'cash', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '50' }], payment: { bankAccount: '1110', amount: '40', reference: 'COMB-1', method: 'card' } })
  const service = await post('/sales-invoices', { customerId: 'c7', wh: 'WH-SHJ', date: day, saleType: 'cash', lines: [{ sku: 'SRV-COMB', qty: '1', unitPrice: '150' }], payment: { bankAccount: '1110', amount: '157.5', reference: 'COMB-2', method: 'cash' } })
  await post('/customer-receipts', { customerId: 'c7', branchId: 'BR-DXB', date: day, bankAccount: '1110', amount: '500', reference: 'COMB-3', allocations: [] })
  const from = (id: string) => at(page, `${id}-from`), to = (id: string) => at(page, `${id}-to`)
  const span = async (id: string) => { await from(id).fill(day); await to(id).fill(day) }
  await open(page, 'sales/daily-sales'); await span('ds')
  await expect(at(page, 'ds-kpi-sales')).toContainText('262.50'); await expect(at(page, 'ds-kpi-cash')).toContainText('65.00'); await expect(at(page, 'ds-kpi-collected')).toContainText('697.50')
  await expect(at(page, 'ds-invoices')).toContainText(part.docNo); await expect(at(page, 'ds-invoices')).toContainText(service.docNo)
  await shot(page, 'flow-daily-sales')
  await open(page, 'sales/cash-collection'); await span('cc')
  await expect(at(page, 'cc-kpi-all')).toContainText('262.50'); await expect(at(page, 'cc-kpi-overdue')).toContainText('65.00'); await expect(at(page, 'cc-kpi-ontime')).toContainText('1')
  await shot(page, 'flow-cash-collection')
  // Sharjah alone, by the bar's own Branch
  await at(page, 'cc-bar-filters').click(); await at(page, 'branch-select').selectOption('BR-SHJ'); await expect(at(page, 'cc-kpi-all')).toContainText('157.50'); await expect(at(page, 'cc-rows')).not.toContainText(part.docNo)
  await at(page, 'branch-select').selectOption('all')
  await open(page, 'sales/register'); await at(page, 'reg-from').fill(day); await at(page, 'reg-to').fill(day)
  // All opens by line too, and no receipt is left out of it; the receipts alone are a list of documents, with no choice
  await at(page, 'reg-tab-all').click(); await expect(page.getByTestId('reg-lines').last()).toContainText('Customer receipt'); await shot(page, 'flow-sales-register-all')
  await at(page, 'reg-tab-customer_receipt').click(); await expect(at(page, 'reg-table').locator('tbody tr').first()).toContainText(/\d/); await expect(at(page, 'reg-summary')).toHaveCount(0)
  await at(page, 'reg-tab-main').click(); await summaryView(page)
  for (const n of [part.docNo, service.docNo]) await expect(page.locator('main')).toContainText(n)
  await expect(page.locator('main')).toContainText('262.50'); await shot(page, 'flow-sales-register')
})
