import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Cash sales that take time to be paid: the salesperson marks a sale Cash on the invoice, and Sales › Cash Sales
   Collection shows how many days each cash sale's money took to come in, by salesman, for each role.
   The file name sorts last on purpose: it books back-dated sales that other specs' totals do not expect. */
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
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const closeAll = async (page: Page) => { for (let i = 0; i < 4 && await page.locator('.drawer').count(); i++) await page.keyboard.press('Escape') }
const daysAgo = (n: number) => new Date(Date.now() + 4 * 3600000 - n * 86400000).toISOString().slice(0, 10) // Dubai date
const collection = (page: Page) => apiGet<{ allowedDays: number; rows: Row[]; salesmen: Row[] }>(page, `/sales/cash-collection?from=${daysAgo(90)}`)
const ids: Record<string, Row> = {}
/** The invoice the last toast named, read in full (the list leaves out the sale type). */
const latest = async (page: Page, not = '') => {
  const docNo = (await page.locator('.toast').filter({ hasText: /Sales invoice INV-\S+ raised/ }).filter({ hasNotText: not || '\u0000' }).last().textContent())!.match(/INV-[\d-]+/)![0]
  const top = (await apiGet<Row[]>(page, '/sales-invoices')).find(i => i.docNo === docNo)!
  return apiGet<Row>(page, `/sales-invoices/${top.id}`)
}

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test('sales: Aisha marks a counter sale as Cash on the new invoice; it is due today and shows as a cash sale. The default stays Credit', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('inv-sale-type')).toHaveValue('credit') // nothing changes unless Cash is picked
  await page.getByTestId('so-customer').selectOption({ label: 'Gulf Spark Contracting LLC' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('2')
  await page.getByTestId('inv-sale-type').selectOption('cash')
  await page.getByTestId('sale-pay-method').selectOption('') // 31 Dec: how it was paid is asked on the invoice; this sale is paid later
  // round 2: the invoice credits the salesman on the form (none when it says Not tagged), so Aisha puts her own name on it
  await expect(page.getByTestId('so-salesman')).toHaveValue('')
  await page.getByTestId('so-salesman').selectOption('aisha')
  await shot(page, '520-new-invoice-cash-sale')
  await page.getByTestId('inv-save').click()
  await okToast(page, /Sales invoice INV-\S+ raised/)
  await expect(page.getByTestId('inv-sale-type-view')).toContainText('Cash sale')
  await shot(page, '521-cash-invoice-due-today')
  const inv = await latest(page)
  expect(inv.saleType).toBe('cash'); expect(inv.salesmanId).toBe('aisha'); expect(inv.dueDate).toBe(inv.date)
  ids.counter = inv
  await closeAll(page)

  // a sale left on Credit is saved as before: a credit sale, due after the customer's credit days
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Gulf Spark Contracting LLC' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('1')
  await expect(page.getByTestId('inv-sale-type')).toHaveValue('credit')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').filter({ hasText: /Sales invoice INV-\S+ raised/ }).filter({ hasNotText: ids.counter.docNo })).toHaveCount(1)
  await expect(page.getByTestId('inv-sale-type-view')).toHaveCount(0)
  const credit = await latest(page, ids.counter.docNo)
  expect(credit.saleType).toBe('credit'); expect(credit.dueDate > credit.date).toBe(true)
  ids.credit = credit
})

test('owner: cash sales by days to collect, slowest salesman first; the slow filter, and the allowed days changed and put back', async ({ page }) => {
  await signIn(page, 'layla')
  // back-dated cash sales: Aisha's, 15 days old and unpaid; Layla's, 12 days old and paid 7 days later; Layla's, paid at the counter
  ids.unpaid = await post(page, '/sales-invoices', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: daysAgo(15), saleType: 'cash', salesmanId: 'aisha', deliver: true, lines: [{ sku: 'BLB-09', qty: 10 }] })
  ids.late = await post(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', date: daysAgo(12), saleType: 'cash', deliver: true, lines: [{ sku: 'LED-12', qty: 3 }] })
  await post(page, '/customer-receipts', { customerId: 'c3', date: daysAgo(5), bankAccount: '1120', amount: ids.late.total, allocations: [{ invoiceId: ids.late.id, amount: ids.late.total }] })
  ids.paid = await post(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', date: daysAgo(3), saleType: 'cash', deliver: true, lines: [{ sku: 'LED-12', qty: 1 }] })
  await post(page, '/customer-receipts', { customerId: 'c3', date: daysAgo(3), bankAccount: '1120', amount: ids.paid.total, allocations: [{ invoiceId: ids.paid.id, amount: ids.paid.total }] })

  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/cash-collection')
  await expect(page.getByRole('heading', { name: 'Cash Sales Collection' })).toBeVisible()
  await expect(page.getByTestId('cc-allowed-days')).toHaveText('1 day')
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toHaveText('Unpaid, past allowed days')
  await expect(page.getByTestId(`cc-status-${ids.late.docNo}`)).toHaveText('Collected late')
  await expect(page.getByTestId(`cc-status-${ids.paid.docNo}`)).toHaveText('Collected on time')
  await expect(page.getByTestId(`cc-status-${ids.counter.docNo}`)).toHaveText('Not collected yet')
  await expect(page.getByTestId(`cc-status-${ids.credit.docNo}`)).toHaveCount(0) // credit sales are not here
  // Aisha has the unpaid one, so she heads the salesman table
  await expect(page.getByTestId('cc-salesmen').locator('tbody tr').first()).toContainText('Aisha Karim')
  await expect(page.getByTestId('cc-kpi-overdue')).toContainText(ids.unpaid.total.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
  const api = await collection(page)
  const late = api.rows.find(r => r.invoiceId === ids.late.id)!
  expect(late.daysToCollect).toBe(7); expect(late.settledOn).toBe(daysAgo(5))
  expect(api.rows.find(r => r.invoiceId === ids.unpaid.id)!.daysOpen).toBe(15)
  await shot(page, '522-cash-collection-owner')

  // only the slow ones: late or unpaid past the allowed days
  await page.getByTestId('cc-show').selectOption('slow')
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`cc-status-${ids.late.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`cc-status-${ids.paid.docNo}`)).toHaveCount(0)
  await expect(page.getByTestId(`cc-status-${ids.counter.docNo}`)).toHaveCount(0)
  await shot(page, '523-cash-collection-slow-only')
  // clicking a salesman narrows to their slow sales
  await page.getByTestId('cc-show').selectOption('all')
  await page.getByTestId('cc-salesmen').locator('tbody tr', { hasText: 'Aisha Karim' }).first().click()
  await expect(page.getByTestId('cc-salesman')).toHaveValue('aisha')
  await expect(page.getByTestId('cc-show')).toHaveValue('slow')
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`cc-status-${ids.late.docNo}`)).toHaveCount(0)
  await page.getByTestId('cc-salesman').selectOption('')
  await page.getByTestId('cc-show').selectOption('all')

  // 8 allowed days: 7 days to collect is now on time; the 15-day unpaid one is still late
  await page.getByTestId('cc-allowed-change').click()
  await expect(page.getByTestId('cc-allowed-change')).toHaveCount(0) // the form replaces the button
  await page.getByTestId('cc-allowed-input').fill('8')
  await page.getByTestId('cc-allowed-save').click()
  await okToast(page, 'may now stay unpaid for 8 days')
  await expect(page.getByTestId('cc-allowed-days')).toHaveText('8 days')
  await expect(page.getByTestId(`cc-status-${ids.late.docNo}`)).toHaveText('Collected on time')
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toHaveText('Unpaid, past allowed days')
  await shot(page, '524-cash-collection-allowed-8-days')
  await page.getByTestId('cc-allowed-change').click()
  await page.getByTestId('cc-allowed-input').fill('1')
  await page.getByTestId('cc-allowed-save').click()
  await expect(page.getByTestId('cc-allowed-days')).toHaveText('1 day')
  // another branch: none of these Dubai sales
  await page.getByTestId('branch-select').selectOption('BR-SHJ')
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toHaveCount(0)
  await expect(page.getByTestId('cc-salesmen')).toContainText('No cash sales')
  await page.getByTestId('branch-select').selectOption('all')
  // the report is in the Report Library (All Reports became the Library on 10 Dec): found by search
  await page.goto('/#/reports/library')
  await page.getByTestId('hub-search').fill('Cash Sales Collection')
  await expect(page.getByTestId('hub-panel').locator('.hub-open').filter({ has: page.locator('b', { hasText: /^Cash Sales Collection(\s|$)/ }) }).first()).toBeVisible()
})

test('finance: Arjun opens the unpaid cash sale from the report, takes the payment there, and it turns Collected late', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/cash-collection')
  await page.getByTestId('cc-kpi-overdue').click()
  await expect(page.getByTestId('cc-show')).toHaveValue('overdue')
  await page.getByTestId(`cc-status-${ids.unpaid.docNo}`).click()
  await expect(page.getByTestId('inv-sale-type-view')).toContainText('Cash sale')
  await page.getByTestId('inv-receive').click() // the payment form opens from the one Receive payment button
  await expect(page.getByTestId('inv-pay')).toBeVisible()
  await page.getByTestId('inv-pay-amount').fill(String(ids.unpaid.total))
  await shot(page, '525-finance-collects-from-invoice')
  await page.getByTestId('inv-pay-save').click()
  await okToast(page, new RegExp(`recorded against ${ids.unpaid.docNo}`))
  await expect(page.getByTestId('inv-pay')).toHaveCount(0) // paid: the button goes
  await closeAll(page)
  await page.getByTestId('cc-show').selectOption('all')
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toHaveText('Collected late')
  const row = (await collection(page)).rows.find(r => r.invoiceId === ids.unpaid.id)!
  expect(row.status).toBe('collected_late'); expect(row.daysToCollect).toBe(15); expect(Number(row.outstanding)).toBe(0)
  await shot(page, '526-finance-collected-late')
})

test('sales sees only their own cash sales and cannot change the allowed days; HR cannot see the report', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/cash-collection')
  // the report follows the branch in the top bar (she works in Dubai and Abu Dhabi): her sales are all in Dubai
  await page.getByTestId('branch-select').selectOption('BR-AUH')
  await expect(page.getByTestId(`cc-status-${ids.counter.docNo}`)).toHaveCount(0)
  await page.getByTestId('branch-select').selectOption('BR-DXB')
  await expect(page.getByTestId(`cc-status-${ids.counter.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`cc-status-${ids.unpaid.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`cc-status-${ids.late.docNo}`)).toHaveCount(0) // Layla's sale
  await expect(page.getByTestId('cc-salesmen')).toHaveCount(0)
  await expect(page.getByTestId('cc-salesman')).toHaveCount(0)
  await expect(page.getByTestId('cc-allowed-change')).toHaveCount(0)
  expect((await page.request.put('/api/settings/cash-collection', { data: { cashCollectDays: 5 } })).status()).toBe(403)
  expect((await collection(page)).rows.every(r => r.salesmanId === 'aisha')).toBe(true)
  await shot(page, '527-sales-own-cash-sales')

  await signIn(page, 'mariam')
  expect((await page.request.get('/api/sales/cash-collection')).status()).toBe(403)
})
