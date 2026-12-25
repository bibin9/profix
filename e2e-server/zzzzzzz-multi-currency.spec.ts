import { test, expect, type Page } from '@playwright/test'
import { fullDetails, throughViewer } from './party-helpers'

/* Multi-currency accounting (MC-001) through the screens, by the role that does each step, read back from the API.
   A EUR customer with two EUR invoices booked at 4.00; Finance receives EUR over both in one receipt at 4.10 from the
   invoice (gain shown before posting), reverses a receipt with a reason, reads the statement by currency, the currency
   master and the exchange gain and loss report, and cancels a revaluation run. Sales and the storekeeper are checked
   for what they must not see or do. */
const PW = 'Profix-e2e-2026'
/** Opens a document from its list. After a long run the list holds more than one page, so filter it to the number first. */
async function openRow(page: Page, docNo: string) {
  const q = page.getByTestId('dt-search').first()
  if (await q.isVisible({ timeout: 3000 }).catch(() => false)) await q.fill(docNo)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().click()
}
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const apiGet = async <T = Row,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const send = async (page: Page, method: 'POST' | 'PUT', path: string, data: object) => {
  const r = await page.request.fetch('/api' + path, { method, data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer, .modal').count(); k++) await page.keyboard.press('Escape') }
const day = (n: number) => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const tb = async (page: Page, code: string, to = '') => { const r = (await apiGet<{ rows: Row[] }>(page, `/trial-balance${to ? `?to=${to}` : ''}`)).rows.find(x => x.code === code); return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0 }

test.describe.configure({ mode: 'serial' })
const NAME = `Rhein Lighting ${Date.now() % 100000}`
let cust: Row, inv1: Row, inv2: Row, inv3: Row
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await signIn(page, 'layla')
  await send(page, 'PUT', '/fx-rates', { currency: 'EUR', date: day(-3), rate: '4.00' })
  cust = await send(page, 'POST', '/customers', { ...fullDetails(), name: NAME, currency: 'EUR', vatTreatment: 'zero', country: 'DE', creditDays: 30, creditLimit: '0' })
  const inv = (eur: string) => send(page, 'POST', '/sales-invoices', { customerId: cust.id, wh: 'WH-DXB-MAIN', date: day(-3), lines: [{ sku: 'LED-12', qty: 1, unitPrice: eur }], fx: { currency: 'EUR', rate: '4.00', pricesIn: 'currency' } })
  inv1 = await inv('1000'); inv2 = await inv('500'); inv3 = await inv('200')
  await page.close()
})

test('MC-05/MC-06 Finance receives EUR over two invoices in one receipt at 4.10 from the invoice: per-invoice rates and the AED 150 gain show before posting; the books agree', async ({ page }) => {
  await signIn(page, 'arjun')
  const fx0 = await tb(page, '4300'), ar0 = await tb(page, '1200')
  await page.goto('/#/sales/invoices')
  await openRow(page, inv1.docNo)
  await expect(page.getByTestId('fx-box')).toContainText('EUR 1,000.00')
  await expect(page.getByTestId('fx-open')).toHaveText('EUR 1,000.00')
  // the direction line names EUR against AED; the rate is the latest EUR rate, which earlier specs may have moved (4.0125)
  await expect(page.getByTestId('fx-direction')).toContainText(/1 EUR = 4(\.\d+)? AED/)
  await page.getByTestId('fx-rate').fill('4.10')
  // the other open EUR invoice of this customer is offered on the same screen
  await expect(page.getByTestId('fx-more')).toBeVisible()
  await page.getByTestId(`fx-more-${inv2.docNo}`).check()
  await expect(page.getByTestId('fx-plan-table')).toContainText(inv2.docNo)
  await expect(page.getByTestId('fx-preview')).toContainText('Bank receives AED 6,150.00')
  await expect(page.getByTestId('fx-preview')).toContainText('gain of AED 150.00')
  await expect(page.getByTestId('fx-settle')).toContainText('Receive in EUR (2 invoices)')
  await shot(page, 'mc-01-finance-receive-two-invoices-preview')
  expect(await tb(page, '4300')).toBe(fx0) // the preview posts nothing
  await page.getByTestId('fx-settle').click()
  await okToast(page, /RCT-.+received EUR 1,500.00 for 2 invoices\. Exchange gain AED 150.00 booked/)
  await expect(page.getByTestId('fx-settle')).toHaveCount(0) // nothing open: the button goes
  await shot(page, 'mc-02-finance-received-button-gone')
  expect((await apiGet(page, `/sales-invoices/${inv1.id}`)).outstanding).toBe('0.00')
  expect((await apiGet(page, `/sales-invoices/${inv2.id}`)).outstanding).toBe('0.00')
  expect(await tb(page, '4300')).toBe(Math.round((fx0 - 150) * 100) / 100) // gain credits 4300
  expect(await tb(page, '1200')).toBe(Math.round((ar0 - 6000) * 100) / 100) // receivable cleared at the invoice rate
})

test('MC-05/MC-06 supplier side: two GBP bills priced in GBP at 4.60, paid together at 4.70 from the bill; the AED 45 loss shows before posting and the supplier owes nothing', async ({ page }) => {
  await signIn(page, 'layla')
  await send(page, 'PUT', '/fx-rates', { currency: 'GBP', date: day(-2), rate: '4.60' })
  const sup = await send(page, 'POST', '/suppliers', { name: `Thames Fittings ${Date.now() % 100000}`, currency: 'GBP', vatTreatment: 'overseas', country: 'GB' })
  const bill = (ref: string, gbp: string) => send(page, 'POST', '/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: ref, branchId: 'BR-DXB', date: day(-2), fx: { currency: 'GBP', rate: '4.60', pricesIn: 'currency' }, lines: [{ account: '6200', unitPrice: gbp }] })
  const b1 = await bill(`TF-${Date.now() % 100000}`, '300'), b2 = await bill(`TG-${Date.now() % 100000}`, '150')
  await signIn(page, 'arjun')
  const fx0 = await tb(page, '4300')
  await page.goto('/#/finance/bills')
  await openRow(page, b1.docNo)
  await expect(page.getByTestId('fx-open')).toHaveText('GBP 300.00')
  await page.getByTestId('fx-rate').fill('4.70')
  await page.getByTestId(`fx-more-${b2.docNo}`).check()
  await expect(page.getByTestId('fx-plan-table')).toContainText(b2.docNo)
  await expect(page.getByTestId('fx-preview')).toContainText('Bank pays AED 2,115.00')
  await expect(page.getByTestId('fx-preview')).toContainText('loss of AED 45.00')
  await shot(page, 'mc-02b-finance-pay-two-gbp-bills-preview')
  await page.getByTestId('fx-settle').click()
  await okToast(page, /PAY-.+paid GBP 450.00 for 2 bills\. Exchange loss AED 45.00 booked/)
  await expect(page.getByTestId('fx-settle')).toHaveCount(0)
  expect(await tb(page, '4300')).toBe(Math.round((fx0 + 45) * 100) / 100) // a loss debits 4300
  const bills = await apiGet<Row[]>(page, '/purchase-bills')
  for (const b of [b1, b2]) expect(bills.find(x => x.id === b.id)!.outstanding).toBe('0.00')
})

test('MC-05 part receipt then MC-06 reversal with a reason: the invoice opens again, the gain is reversed, and Reverse disappears', async ({ page }) => {
  await signIn(page, 'arjun')
  const fx0 = await tb(page, '4300')
  await page.goto('/#/sales/invoices')
  await openRow(page, inv3.docNo)
  await page.getByTestId('fx-amount').fill('80')
  await page.getByTestId('fx-rate').fill('4.20')
  await expect(page.getByTestId('fx-preview')).toContainText('gain of AED 16.00')
  await page.getByTestId('fx-settle').click()
  await okToast(page, 'Received EUR 80.00')
  await expect(page.getByTestId('fx-open')).toHaveText('EUR 120.00')
  expect(await tb(page, '4300')).toBe(Math.round((fx0 - 16) * 100) / 100)
  const pay = (await apiGet<Row[]>(page, '/customer-receipts')).find(r => r.customerId === cust.id && Number(r.fxAmount) === 80)!
  await page.getByTestId(`fx-reverse-${pay.docNo}`).click()
  await expect(page.getByTestId('fx-reverse-save')).toBeDisabled() // a reason is required
  await page.getByTestId('fx-reverse-reason').fill('Cheque returned by the bank')
  await shot(page, 'mc-03-finance-reverse-popup')
  await page.getByTestId('fx-reverse-save').click()
  await okToast(page, new RegExp(`${pay.docNo} reversed by REV-.+exchange difference of AED 16.00 reversed`))
  await expect(page.getByTestId(`fx-pay-${pay.docNo}`)).toContainText('reversed by REV-')
  await expect(page.getByTestId(`fx-reverse-${pay.docNo}`)).toHaveCount(0)
  await expect(page.getByTestId('fx-open')).toHaveText('EUR 200.00')
  await shot(page, 'mc-04-finance-reversed')
  expect(await tb(page, '4300')).toBe(fx0)
  expect((await apiGet(page, `/sales-invoices/${inv3.id}`)).outstanding).toBe('800.00')
})

test('MC-07 statement by currency: entries with currency, amount, rate, exchange difference and due days; open EUR and consolidated AED never added across currencies; filter and print', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/statements')
  await page.getByTestId('soa-party').selectOption(cust.id)
  await page.getByTestId('soa-from').fill(day(-30))
  await expect(page.getByTestId('soa-by-currency')).toContainText('EUR 200.00')
  await expect(page.getByTestId('soa-consolidated')).toHaveText('AED 800.00')
  await page.getByTestId('soa-view-currency').click()
  const t = page.getByTestId('soa-currency-table')
  await expect(t).toContainText(inv1.docNo)
  await expect(t).toContainText('EUR')
  await expect(t).toContainText('150.00') // the exchange difference on the receipt
  await shot(page, 'mc-05-finance-statement-by-currency')
  await page.getByTestId('soa-currency').selectOption('EUR')
  await expect(t).toContainText(inv3.docNo)
  const s = await apiGet(page, `/statements/${cust.id}/currency?kind=customer&from=${day(-30)}&to=${day(0)}`)
  expect(s.outstandingByCurrency).toEqual([{ currency: 'EUR', amount: '200.00', overdue: '0.00', baseEquivalent: '800.00', documents: 1 }])
  expect(s.consolidatedBase).toBe('800.00')
  await page.getByTestId('soa-print').click()
  await throughViewer(page)
  await expect(page.frameLocator('[data-testid=print-frame]').last().locator('h1')).toContainText('by currency')
  await expect(page.frameLocator('[data-testid=print-frame]').last().locator('body')).toContainText(/Consolidated balance \(AED\)\s*AED 800\.00/)
})

test('MC-02/MC-08 currency master and the exchange report: Finance edits KWD in a popup and stays on the page; the report lists the realised gain with its invoices; Excel export is on the table', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/currencies')
  await page.getByTestId('cur-edit-KWD').click()
  await expect(page.getByTestId('cur-decimals')).toHaveValue('3')
  await page.getByTestId('cur-symbol').fill('KD')
  await shot(page, 'mc-06-finance-currency-master-popup')
  await page.getByTestId('cur-save').click()
  await okToast(page, 'KWD saved.')
  await expect(page).toHaveURL(/finance\/currencies/)
  expect((await apiGet<{ currencies: Row[] }>(page, '/currencies')).currencies.find(c => c.code === 'KWD')!.symbol).toBe('KD')
  // the rate box says the direction
  await page.getByTestId('fx-cur').selectOption('EUR')
  await page.getByTestId('fx-new-rate').fill('4.05')
  await expect(page.getByText('1 EUR = 4.05 AED')).toBeVisible()
  await page.getByTestId('fxr-currency').selectOption('EUR')
  await expect(page.getByTestId('fxr-totals')).toContainText('Realised')
  await expect(page.locator('section, .section').filter({ hasText: 'Exchange gain and loss report' }).first()).toContainText(inv2.docNo)
  await shot(page, 'mc-07-finance-fx-gain-loss-report')
})

test('MC-09 revaluation run and its controlled cancel with a reason: mirrors post and Cancel disappears', async ({ page }) => {
  await signIn(page, 'arjun')
  await send(page, 'PUT', '/fx-rates', { currency: 'EUR', date: day(0), rate: '4.30' })
  // a date is revalued once; the flows spec revalues today too, so its run is cancelled first (as finance would)
  for (const r of (await apiGet<Row[]>(page, '/fx/revaluations')).filter(r => r.date === day(0) && !r.cancelled))
    expect((await page.request.post(`/api/fx/revaluations/${r.runId}/cancel`, { data: { reason: 'Test set-up: revalue again' } })).ok()).toBe(true)
  const u0 = await tb(page, '4310', day(0))
  await page.goto('/#/finance/fx-revaluation')
  await page.getByTestId('rv-date').fill(day(0))
  await page.getByTestId('rv-post').click()
  await okToast(page, /Revaluation JV-.+ posted/)
  await expect(page.getByTestId(`rv-run-${day(0)}`).filter({ hasNotText: 'Test set-up' })).toBeVisible()
  // EUR 200 open at 4.00, now 4.30: unrealised gain AED 60 credited to 4310 at today. The run revalues every open EUR
  // balance in the company, so when earlier specs leave other EUR items open the run's total differs from 60: 4310
  // moves by exactly the run's own amount, and the run is a gain of 60 when this customer's invoice is the only one
  const run = (await apiGet<Row[]>(page, '/fx/revaluations')).find(r => r.date === day(0) && !r.cancelled)!
  expect(await tb(page, '4310', day(0))).toBe(Math.round((u0 - Number(run.amount)) * 100) / 100)
  expect(Number(run.amount)).not.toBe(0)
  await page.getByTestId(`rv-cancel-${day(0)}`).click()
  await page.getByTestId('rv-cancel-reason').fill('Wrong rate used')
  await shot(page, 'mc-08-finance-revaluation-cancel-popup')
  await page.getByTestId('rv-cancel-save').click()
  await okToast(page, /cancelled/)
  await expect(page.getByTestId(`rv-run-${day(0)}`).filter({ hasNotText: 'Test set-up' })).toContainText('cancelled: Wrong rate used')
  await expect(page.getByTestId(`rv-cancel-${day(0)}`)).toHaveCount(0)
  await shot(page, 'mc-09-finance-revaluation-cancelled')
  expect(await tb(page, '4310', day(0))).toBe(u0) // the run is undone in 4310
  expect((await apiGet<Row[]>(page, '/fx/revaluations')).find(r => r.date === day(0))!.cancelled.reason).toBe('Wrong rate used')
})

test('roles: Owner sees every multi-currency action; Sales sees an EUR invoice but no settle, reverse or master edit; the storekeeper is refused the money endpoints', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/finance/currencies')
  await expect(page.getByTestId('cur-edit-EUR')).toBeVisible()
  await shot(page, 'mc-10-owner-currencies')
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await openRow(page, inv3.docNo)
  await expect(page.getByTestId('fx-box')).toContainText('EUR 200.00')
  await expect(page.getByTestId('fx-settle')).toHaveCount(0) // sales may not receive money: the step is not offered
  await expect(page.getByTestId('fx-more')).toHaveCount(0)
  await expect(page.getByTestId('fx-plan-error')).toHaveCount(0)
  await expect(page.locator('[data-testid^=fx-reverse-]')).toHaveCount(0)
  await shot(page, 'mc-12-sales-eur-invoice-no-money-actions')
  await closeAll(page)
  await page.goto('/#/finance/currencies')
  await expect(page.getByTestId('cur-edit-EUR')).toHaveCount(0)
  await shot(page, 'mc-11-sales-currencies-read-only')
  const body = { kind: 'customer', partyId: cust.id, currency: 'EUR', rate: '4.1', bankAccount: '1110', allocations: [{ docId: inv3.id, amount: '1' }] }
  expect((await page.request.post('/api/fx-settlements/preview', { data: body })).status()).toBe(403)
  expect((await page.request.post('/api/fx-settlements', { data: body })).status()).toBe(403)
  expect((await page.request.put('/api/currencies/EUR', { data: { symbol: 'X' } })).status()).toBe(403)
  await signIn(page, 'yousuf')
  expect((await page.request.post('/api/fx-settlements', { data: body })).status()).toBe(403)
  expect((await page.request.get('/api/reports/fx-gain-loss?from=2026-01-01&to=2026-12-31')).status()).toBe(403)
  await closeAll(page)
})
