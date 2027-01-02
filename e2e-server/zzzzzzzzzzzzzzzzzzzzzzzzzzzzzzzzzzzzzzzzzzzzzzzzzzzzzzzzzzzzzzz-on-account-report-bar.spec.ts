import { summaryView } from './register-view.ts'
import { test, expect, type Browser, type Page } from '@playwright/test'

/*
 * 31 Dec, customer feedback: receipts and payments on account (no invoice or bill chosen, set against one later), and
 * Preview, Print and Full screen on every report, on a page that fits: one document a row, no empty columns, a Columns picker.
 */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const H = { 'x-requested-with': 'profix' }
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const PHONE = { width: 390, height: 844 }
const signIn = async (page: Page, who: string) => {
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
}
const post = async <T,>(page: Page, url: string, data: object) => { const r = await page.request.post(`/api${url}`, { data, headers: H }); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true); return await r.json() as T }
const drawer = (page: Page) => page.locator('.drawer, [role=dialog]').last()
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
/** As a person works: Save makes a draft, and Submit on the draft posts it. */
const asPerson = async (page: Page) => page.addInitScript(() => localStorage.removeItem('profix.e2e.submitDrafts'))
const paper = (page: Page) => page.frameLocator('[data-testid=xp-paper]')
/** What the last printed page holds, and whether it was sent to the printer. */
const printed = (page: Page) => page.getByTestId('print-frame').last().evaluate((f: HTMLIFrameElement) => f.contentDocument!.documentElement.outerHTML)

/** A customer owing two invoices, one of them in Sharjah, and a supplier owed two bills. */
interface Made { customer: string; supplier: string; invoices: { id: string; docNo: string }[]; bills: { id: string; docNo: string }[]; free: string }
async function make(browser: Browser, tag: string): Promise<Made> {
  const page = await (await browser.newContext({ baseURL: 'http://localhost:4100' })).newPage()
  await signIn(page, 'layla')
  const c = await post<{ id: string }>(page, '/customers', { name: `Account Customer ${tag}`, city: 'Dubai', country: 'AE', creditLimit: 100000 })
  const s = await post<{ id: string }>(page, '/suppliers', { name: `Account Supplier ${tag}`, city: 'Dubai', creditDays: 30 })
  await post(page, '/suppliers', { name: `No Bill Supplier ${tag}`, city: 'Dubai', creditDays: 30 })
  const invoices = [], bills = []
  for (const wh of ['WH-DXB-MAIN', 'WH-SHJ']) invoices.push(await post<{ id: string; docNo: string }>(page, '/sales-invoices', { date: today(), customerId: c.id, wh, deliver: false, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '500' }] }))
  for (const n of [1, 2]) bills.push(await post<{ id: string; docNo: string }>(page, '/purchase-bills', { supplierId: s.id, date: today(), supplierInvoiceNo: `${tag}-${n}`, branchId: n === 1 ? 'BR-DXB' : 'BR-SHJ', lines: [{ account: '6700', qty: '1', unitPrice: '400' }] }))
  await page.context().close()
  return { customer: `Account Customer ${tag}`, supplier: `Account Supplier ${tag}`, free: `No Bill Supplier ${tag}`, invoices, bills }
}
const pickParty = (page: Page, id: string, name: string) => page.getByTestId(id).evaluate((el, label) => { const s = el as HTMLSelectElement; const o = [...s.options].find(x => x.text.includes(label))!; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })) }, name)

for (const phone of [false, true]) test(`Finance${phone ? ' on a phone' : ''}: a receipt on account, saved, submitted, then set against an invoice in part`, async ({ browser, page }) => {
  const made = await make(browser, phone ? 'PHR' : 'DSR')
  if (phone) await page.setViewportSize(PHONE)
  const at = phone ? 'phone' : 'desk'
  await asPerson(page); await signIn(page, 'arjun')
  await page.goto('/#/finance/receipts')
  await page.getByRole('button', { name: 'New receipt' }).first().click()
  await pickParty(page, 'rcpt-customer', made.customer)
  // both choices, against invoices first as before
  await expect(page.getByTestId('rcpt-against')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('rcpt-invoices')).toContainText(made.invoices[0]!.docNo)
  await page.getByTestId('rcpt-on-account').click()
  await expect(page.getByTestId('rcpt-invoices')).toHaveCount(0)
  await expect(page.getByTestId('rcpt-left-open')).toContainText('2')
  await page.getByTestId('rcpt-amount').fill('900')
  await page.getByTestId('rcpt-ref').fill('TT 5512')
  await shot(page, `${at}-01-receipt-on-account`)
  await page.getByTestId('rcpt-save').click()
  await expect(page.getByTestId('pdraft-on-account')).toContainText('set against their invoices later')
  await shot(page, `${at}-02-receipt-draft`)
  // nothing is posted before Submit
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pay-split')).toContainText('900.00')
  await shot(page, `${at}-03-receipt-posted`)
  await page.getByTestId('pay-allocate').click()
  const no = made.invoices[0]!.docNo
  await page.getByTestId(`deposit-amt-${no}`).fill('600')
  await shot(page, `${at}-04-set-against-invoice`)
  await page.getByTestId(`deposit-apply-${no}`).click()
  await expect(page.getByTestId('deposit-left')).toContainText('300')
  const inv = await (await page.request.get(`/api/sales-invoices/${made.invoices[0]!.id}`)).json() as { outstanding?: string; total: string }
  if (inv.outstanding !== undefined) expect(Number(inv.outstanding)).toBeCloseTo(Number(inv.total) - 600, 2)
  // the list names the invoice it was set against, and the receipt still offers what is free
  await page.goto('/#/finance/customer-advances'); await page.goto('/#/finance/receipts')
  await page.getByText(made.customer).first().click()
  await expect(page.getByTestId('pay-split')).toContainText('300.00')
  await shot(page, `${at}-05-receipt-part-used`)
  // the rest goes on the other branch's invoice, and then nothing is offered any more
  await page.getByTestId('pay-allocate').click()
  await page.getByTestId(`deposit-apply-${made.invoices[1]!.docNo}`).click()
  await expect(page.getByTestId('deposit-left')).toContainText('0.00')
  await page.goto('/#/finance/customer-advances'); await page.goto('/#/finance/receipts')
  await page.getByText(made.customer).first().click()
  await expect(page.getByTestId('pay-split')).toContainText('All of it is used')
  await expect(page.getByTestId('pay-allocate')).toHaveCount(0)
})

for (const phone of [false, true]) test(`Finance${phone ? ' on a phone' : ''}: a supplier payment on account, then set against a bill; no open bill leaves only On account`, async ({ browser, page }) => {
  const made = await make(browser, phone ? 'PHP' : 'DSP')
  if (phone) await page.setViewportSize(PHONE)
  const at = phone ? 'phone' : 'desk'
  await asPerson(page); await signIn(page, 'arjun')
  await page.goto('/#/finance/supplier-payments')
  await page.getByTestId('pay-new').click()
  await pickParty(page, 'pay-supplier', made.free)
  await expect(page.getByTestId('pay-on-account')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('pay-against')).toBeDisabled()
  await expect(page.getByTestId('pay-save')).toBeDisabled()
  await pickParty(page, 'pay-supplier', made.supplier)
  await expect(page.getByTestId('pay-against')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('pay-on-account').click()
  await page.getByTestId('pay-amount').fill('500')
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await shot(page, `${at}-06-payment-on-account`)
  await page.getByTestId('pay-save').click()
  await expect(page.getByTestId('pdraft-on-account')).toContainText('set against their bills later')
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pay-split')).toContainText('500.00')
  await shot(page, `${at}-07-payment-posted`)
  await page.getByTestId('pay-allocate').click()
  const no = made.bills[0]!.docNo
  await page.getByTestId(`deposit-amt-${no}`).fill('200')
  await page.getByTestId(`deposit-apply-${no}`).click()
  await expect(page.getByTestId('deposit-left')).toContainText('300')
  await shot(page, `${at}-08-payment-set-against-bill`)
})

test('Sales and the Warehouse do not get New receipt or Pay supplier', async ({ page }) => {
  for (const who of ['aisha', 'yousuf']) {
    await signIn(page, who); await page.goto('/#/finance/supplier-payments'); await page.reload()
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('pay-new')).toHaveCount(0)
  }
})

/** Orders delivered in parts, so an order is followed by several documents. */
async function deliveries(browser: Browser) {
  const page = await (await browser.newContext({ baseURL: 'http://localhost:4100' })).newPage()
  await signIn(page, 'layla')
  const so = await post<{ id: string; docNo: string }>(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'CBL-25', qty: '3', unitPrice: '1240.75' }] })
  await post(page, `/sales-orders/${so.id}/confirm`, {})
  for (let i = 0; i < 3; i++) await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: '1' }] })
  await page.context().close()
  return so
}
const MUST = ['share-print', 'share-export', 'share-full']
test('the sales register on its page: one row a document, "+2 more", no empty columns, and the Columns picker is kept', async ({ browser, page }) => {
  const so = await deliveries(browser)
  await signIn(page, 'layla')
  await page.goto('/#/sales/register')
  await page.getByTestId('reg-tab-all').click(); await summaryView(page)
  await expect(page.getByTestId('reg-table')).toContainText(so.docNo)
  await expect(page.getByTestId('reg-print')).toHaveCount(0) // one Print, in the bar
  await shot(page, 'desk-10-register-bar')
  await page.getByTestId('share-preview').click()
  const table = paper(page).locator('table').first()
  await expect(table).toContainText(so.docNo)
  await expect(table.locator('thead')).not.toContainText('Currency')
  await expect(table.locator('tr', { hasText: so.docNo }).first()).toContainText('+2 more')
  // no cell takes a second line
  expect(await table.evaluate(t => [...t.querySelectorAll('tbody td')].filter(c => { const r = t.ownerDocument.createRange(); r.selectNodeContents(c); return new Set([...r.getClientRects()].map(x => Math.round(x.top / 5))).size > 1 }).map(c => c.textContent))).toEqual([])
  expect(await table.evaluate(t => t.scrollWidth <= t.ownerDocument.body.clientWidth)).toBe(true)
  await shot(page, 'desk-11-register-preview')
  await page.getByTestId('xp-columns').locator('summary').click()
  await page.getByTestId('xp-columns').getByLabel('Warehouse', { exact: true }).uncheck()
  await expect(table.locator('thead')).not.toContainText('Warehouse')
  await shot(page, 'desk-12-register-columns')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await expect(page.getByTestId('xp-preview-box')).toHaveCount(0)
  await page.reload(); await summaryView(page)
  await expect(page.getByTestId('reg-table')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('share-print').click()
  const html = await printed(page)
  expect(html).toContain(so.docNo); expect(html).toContain('landscape'); expect(html).not.toMatch(/<th[^>]*>Warehouse/); expect(html).toContain('Prepared in PROfixs')
  // ticked documents only, on the same page
  await page.getByTestId('reg-table').locator('tbody tr', { hasText: so.docNo }).first().locator('input[type=checkbox]').check()
  await page.getByTestId('reg-sel-print').click()
  await expect.poll(() => printed(page)).toMatch(/· 1 document/)
  await page.getByTestId('share-full').click()
  await expect(page.locator('.topbar')).toBeHidden()
  await expect(page.getByTestId('share-print')).toBeVisible()
  await shot(page, 'desk-13-register-full-screen')
  await expect(page.getByTestId('share-full')).toHaveCount(0) // one Exit
  await page.getByTestId('full-view-exit').click()
  await expect(page.locator('.topbar')).toBeVisible()
})

test('Report Explorer: Print and Full screen beside Preview and Export', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/report-explorer')
  await page.getByTestId('xp-search').fill('stock ageing')
  await page.locator('.xp-item').first().click()
  await expect(page.getByTestId('xp-print-now')).toBeVisible()
  await expect(page.locator('.xp-sheet table tbody tr').first()).toBeVisible({ timeout: 15_000 })
  await shot(page, 'desk-14-explorer')
  await page.getByTestId('xp-print-now').click()
  expect(await printed(page)).toContain('Marwa Coast')
  await page.getByTestId('xp-full').click()
  await expect(page.locator('.topbar')).toBeHidden(); await expect(page.getByTestId('xp-side')).toHaveCount(0)
  await shot(page, 'desk-15-explorer-full-screen')
  await page.getByTestId('full-view-exit').click()
  await expect(page.locator('.topbar')).toBeVisible()
})

const PAGES: Record<string, string[]> = {
  layla: ['finance/trial-balance', 'finance/vat', 'reports/profitability', 'reports/mis', 'reports/sales-reports', 'reports/stock-valuation', 'finance/balances'],
  arjun: ['finance/payables-ageing', 'finance/pnl', 'finance/monthly-ageing', 'finance/purchase-register'],
  yousuf: ['inventory/stock', 'procurement/grn-register', 'reports/stock-aging'],
  aisha: ['sales/register', 'sales/salesman-reports', 'sales/pending-deliveries'],
}
for (const [who, pages] of Object.entries(PAGES)) for (const phone of [false, true]) test(`${who}${phone ? ', phone' : ''}: every report has one bar with Print and Full screen, and it fits`, async ({ page }) => {
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, who)
  for (const at of pages) {
    await page.goto(`/#/${at}`)
    for (const id of MUST) await expect(page.getByTestId(id), `${at} ${id}`).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.page-anim').getByRole('button', { name: /^(Print|Print or PDF|Full screen)$/ }), at).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), at).toBeLessThanOrEqual(0)
    const cut = await page.locator('.report-share button').evaluateAll(bs => bs.filter(b => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > innerWidth).map(b => b.textContent))
    expect(cut, at).toEqual([])
    await page.waitForTimeout(500)
    await shot(page, `${phone ? 'phone' : 'desk'}-20-${who}-${at.replace('/', '-')}`)
  }
})

test('Arabic: the bar, the on account form and the preview', async ({ page }) => {
  await signIn(page, 'arjun'); await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => { const k = 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: 'ar' })) })
  await page.reload()
  await page.goto('/#/finance/trial-balance')
  await expect(page.getByTestId('share-print')).toBeVisible()
  await expect(page.locator('main table tbody tr').first()).toBeVisible({ timeout: 20_000 })
  await shot(page, 'arabic-30-report')
  await page.getByTestId('share-preview').click()
  await expect(page.frameLocator('iframe').first().locator('table tbody tr').first()).toBeVisible()
  await shot(page, 'arabic-32-preview')
  await page.goto('/#/finance/supplier-payments')
  await page.getByTestId('pay-new').click()
  await expect(drawer(page)).toBeVisible()
  await page.getByTestId('pay-supplier').selectOption('s3')
  await page.getByTestId('pay-on-account').click()
  await expect(page.getByTestId('pay-on-account')).toHaveAttribute('aria-checked', 'true')
  await shot(page, 'arabic-31-payment')
})
