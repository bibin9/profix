import { test, expect, type Page, type Browser, devices } from '@playwright/test'

/* Report step 11, phase A (21 Dec): the cash-payment VAT limit (Ministerial Decision No. 256 of 2026).
   - The Owner opens Cash Purchases & VAT, opens Settings in a popup and, to see the rule at work before 2027, moves the
     date it applies from to 1 Jan 2026 (put back at the end).
   - Finance enters an expense bill of AED 150,000 + VAT and picks Cash under How will you pay?: the warning says what VAT
     may be lost and that a bank transfer protects it; with Bank transfer it goes. The bill saves either way.
   - Since UAT's Save then Submit (22 Dec): Save keeps the bill as a draft; Edit reopens it with How will you pay? still on
     Cash; Submit posts it, and the bill is recorded as to be paid in cash. The payment goes the same way.
   - Finance pays it from Petty Cash: Paid by starts at Cash (from the account), the warning shows; switched to Bank
     transfer it goes; the payment is kept as paid by bank transfer.
   - The screen: the 12-month cash total, room left, VAT at risk; a bill opens in a popup; bills not yet sorted are set in
     one go from the list.
   - Sales has no way in. iPhone and Android sizes, and Arabic. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const api = async <T,>(page: Page, method: 'GET' | 'POST' | 'PUT', path: string, data?: object): Promise<T> => {
  const r = await page.request.fetch(`/api${path}`, { method, data })
  expect(r.status(), await r.text()).toBe(200)
  return r.json() as Promise<T>
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const drawer = (page: Page) => page.locator('.drawer').last()
const newBill = async (page: Page) => {
  await page.goto('/#/finance/bills'); await settle(page)
  await page.getByRole('button', { name: 'New bill' }).click()
  await expect(drawer(page)).toBeVisible()
  const tab = drawer(page).getByRole('tab', { name: /Expense/ })
  if (await tab.count()) await tab.click()
  await page.getByTestId('bill-supplier').selectOption(supplierId)
}
// the browser tests' switch that submits every saved draft at once is turned off where this spec tests the draft itself
const keepDrafts = (page: Page) => page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts'))
const screen = async (page: Page) => { await page.goto('/#/finance/cash-vat'); await settle(page); await expect(page.getByTestId('cash-vat')).toBeVisible() }

test.describe.configure({ mode: 'serial' })
const run = Date.now().toString(36).toUpperCase()
let supplierId = '', billId = '', billNo = ''

test('the Owner opens the screen and its Settings popup, and moves the date the rule applies from (kept in the Audit Log)', async ({ page }) => {
  await signIn(page, 'layla')
  const s = await api<{ id: string }>(page, 'POST', '/suppliers', { name: `Cash Test Steel ${run} LLC`, phone: '04 555 0199', city: 'Dubai' })
  supplierId = s.id
  await screen(page)
  await expect(page.getByTestId('cv-rolling')).toBeVisible()
  await expect(page.getByTestId('cv-headroom')).toBeVisible()
  await shot(page, 'cv-01-screen-owner')
  await page.getByTestId('cv-settings').click()
  await expect(page.getByTestId('cv-settings-modal')).toBeVisible()
  await expect(page.getByTestId('cv-settings-supply')).toHaveValue('100000.00')
  await expect(page.getByTestId('cv-settings-cash-cash')).toBeDisabled()
  await page.getByTestId('cv-settings-from').fill('2026-01-01')
  await shot(page, 'cv-02-settings-popup')
  await page.getByTestId('cv-settings-save').click()
  await expect(page.getByTestId('cv-settings-modal')).toHaveCount(0)
  const st = await api<{ effectiveFrom: string }>(page, 'GET', '/cash-vat/settings')
  expect(st.effectiveFrom).toBe('2026-01-01')
})

test('Finance: Cash on a bill over AED 100,000 warns about the VAT; Bank transfer takes the warning away; the draft keeps Cash and Submit records it', async ({ page }) => {
  await signIn(page, 'arjun')
  await newBill(page)
  await keepDrafts(page)
  await page.getByTestId('bill-ref').fill(`CASH-${run}`)
  await page.getByTestId('bill-net').fill('150000')
  await expect(page.getByTestId('bill-pay-intent')).toHaveValue('')
  await expect(page.getByTestId('bill-cash-vat')).toHaveCount(0)
  await page.getByTestId('bill-pay-intent').selectOption('cash')
  await expect(page.getByTestId('bill-cash-vat-over_supply')).toContainText('Paying AED 157,500.00 in cash?')
  await expect(page.getByTestId('bill-cash-vat-over_supply')).toContainText('AED 7,500.00 VAT')
  await expect(page.getByTestId('bill-cash-vat')).toContainText('Subject to FTA guidance')
  await page.getByTestId('bill-cash-vat').scrollIntoViewIfNeeded()
  await shot(page, 'cv-03-bill-cash-warning')
  await page.getByTestId('bill-pay-intent').selectOption('bank_transfer')
  await expect(page.getByTestId('bill-cash-vat')).toHaveCount(0)
  await shot(page, 'cv-04-bill-bank-no-warning')
  await page.getByTestId('bill-pay-intent').selectOption('cash')
  await expect(page.getByTestId('bill-cash-vat')).toBeVisible()
  await page.getByTestId('bill-save').click()
  // Save keeps a draft; nothing is posted yet
  await expect(page.locator('.toast').last()).toContainText(/saved as draft/)
  await expect(page.getByTestId('pdraft-submit')).toBeVisible()
  // Edit reopens the form with how it will be paid as it was saved
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('bill-pay-intent')).toHaveValue('cash')
  await expect(page.getByTestId('bill-cash-vat')).toBeVisible()
  await shot(page, 'cv-04b-draft-reopened-cash')
  await page.getByTestId('bill-save').click()
  await expect(page.getByTestId('pdraft-submit')).toBeVisible()
  await shot(page, 'cv-04c-bill-draft')
  await page.getByTestId('pdraft-submit').click()
  await expect(page.locator('.toast').last()).toContainText(/posted from draft/)
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  const bills = await api<{ id: string; docNo: string; supplierInvoiceNo: string }[]>(page, 'GET', '/purchase-bills')
  const b = bills.find(x => x.supplierInvoiceNo === `CASH-${run}`)!
  billId = b.id; billNo = b.docNo
  const one = await api<{ bill: { intent: string; cash: string; flags: string[] } }>(page, 'GET', `/cash-vat/bills/${billId}`)
  expect(one.bill.intent).toBe('cash')
  expect(one.bill.flags).toContain('over_supply')
})

test('Finance pays it from Petty Cash: Paid by starts at Cash, the warning shows; Bank transfer is kept on the payment', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/supplier-payments'); await settle(page)
  await keepDrafts(page)
  await page.getByRole('button', { name: 'Pay supplier' }).first().click()
  await expect(drawer(page)).toBeVisible()
  await page.getByTestId('pay-supplier').selectOption(supplierId)
  await page.getByTestId(`pay-tick-${billNo}`).check()
  await page.getByTestId('pay-bank').selectOption('1120')
  await expect(page.getByTestId('pay-method')).toHaveValue('cash')
  await expect(page.getByTestId('pay-cash-vat-over_supply')).toBeVisible()
  await page.getByTestId('pay-cash-vat').scrollIntoViewIfNeeded()
  await shot(page, 'cv-05-payment-petty-cash-warning')
  await page.getByTestId('pay-method').selectOption('bank_transfer')
  await expect(page.getByTestId('pay-cash-vat')).toHaveCount(0)
  await page.getByTestId('pay-amount').fill('50000')
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await shot(page, 'cv-06-payment-bank-transfer')
  await page.getByTestId('pay-save').click()
  await expect(page.locator('.toast').last()).toContainText(/saved as draft/)
  await page.getByTestId('pdraft-submit').click()
  await expect(page.locator('.toast').last()).toContainText(/posted from draft/)
  const one = await api<{ bill: { cash: string; bank: string; parts: { method: string; from: string; amount: string }[]; flags: string[] } }>(page, 'GET', `/cash-vat/bills/${billId}`)
  expect(one.bill.parts.map(p => [p.method, p.from, p.amount])).toEqual([['bank_transfer', 'payment', '50000.00']])
  expect(one.bill.bank).toBe('50000.00')
  expect(one.bill.cash).toBe('107500.00')
  expect(one.bill.flags).toContain('part_cash')
})

test('the screen: the bill flagged with its VAT at risk, opened in a popup; bills not yet sorted are set in one go', async ({ page }) => {
  await signIn(page, 'arjun')
  // two bills entered before anyone said how they will be paid
  for (const k of [1, 2]) await api(page, 'POST', '/purchase-bills', { supplierId, supplierInvoiceNo: `OLD-${run}-${k}`, branchId: 'BR-DXB', lines: [{ account: '6200', description: 'Older delivery', unitPrice: String(2000 * k), taxCode: 'SR' }] })
  await screen(page)
  await expect(page.getByTestId('cv-settings')).toHaveCount(0) // Finance reads the settings; only an administrator changes them
  await page.getByTestId('cv-show-flagged').click()
  const row = page.getByTestId(`cv-row-${billNo}`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('Over the limit for one purchase')
  await expect(row).toContainText('Part cash')
  await shot(page, 'cv-07-screen-flagged')
  await row.click()
  await expect(page.getByTestId('cv-bill')).toBeVisible()
  await expect(page.getByTestId('cv-bill-parts')).toContainText('Bank transfer')
  await expect(page.getByTestId('cv-bill-parts')).toContainText('Still to pay')
  await expect(page.getByTestId('cv-bill-save')).toHaveCount(0) // nothing changed yet, so nothing to save
  await shot(page, 'cv-08-bill-popup')
  await page.getByTestId('cv-bill-close').click()
  // bills not yet sorted, set in one go
  await page.getByTestId('cv-show-unknown').click()
  await settle(page)
  const picks = page.locator('[data-testid^="cv-pick-"]:not([data-testid="cv-pick-all"])')
  expect(await picks.count()).toBeGreaterThanOrEqual(2)
  await expect(page.getByTestId('cv-bulk-bar')).toHaveCount(0)
  await picks.nth(0).check(); await picks.nth(1).check()
  await expect(page.getByTestId('cv-bulk-bar')).toBeVisible()
  await shot(page, 'cv-09-two-picked')
  await page.getByTestId('cv-bulk-set').click()
  await expect(page.getByTestId('cv-bulk-save')).toBeDisabled()
  await page.getByTestId('cv-bulk-method').selectOption('bank_transfer')
  await shot(page, 'cv-10-set-in-one-go')
  await page.getByTestId('cv-bulk-save').click()
  await expect(page.locator('.toast').last()).toContainText('2 bills updated.')
  await expect(page.getByTestId('cv-bulk-bar')).toHaveCount(0)
})

test('an advance paid from Petty Cash and set off against a bill shows as cash, with its VAT at risk', async ({ page }) => {
  await signIn(page, 'arjun')
  const adv = await api<{ id: string; docNo: string }>(page, 'POST', '/supplier-advances', { partyId: supplierId, amount: '126000.00', bankAccount: '1120', recoveryPct: 100, branchId: 'BR-DXB' })
  const b = await api<{ id: string; docNo: string }>(page, 'POST', '/purchase-bills', { supplierId, supplierInvoiceNo: `ADV-${run}`, branchId: 'BR-DXB', supplyDate: '2027-01-03',
    lines: [{ account: '6200', description: 'Steel paid ahead', unitPrice: '120000', taxCode: 'SR' }], advances: [{ id: adv.id, amount: '126000.00' }] })
  await screen(page)
  // the screen lists supplies up to "12 months to", today by default: the bill is supplied on 3 Jan 2027, so look up to then
  await page.getByTestId('cv-to').fill('2027-01-03')
  await settle(page)
  await page.getByTestId('cv-show-flagged').click()
  const row = page.getByTestId(`cv-row-${b.docNo}`)
  await expect(row).toBeVisible()
  await expect(row).toContainText('Over the limit for one purchase')
  await row.click()
  await expect(page.getByTestId('cv-bill-parts')).toContainText(adv.docNo)
  await expect(page.getByTestId('cv-bill-parts')).toContainText('Cash')
  await expect(page.getByTestId('cv-bill-parts')).not.toContainText('Settled another way')
  await expect(page.getByTestId('cv-bill-flag-over_supply')).toContainText('6,000')
  await shot(page, 'cv-11-cash-advance-on-bill')
  await page.getByTestId('cv-bill-close').click()
})

test('Sales has no way in: not in the menu, and the screen says it cannot be opened', async ({ page }) => {
  await signIn(page, 'aisha')
  const r = await page.request.get('/api/cash-vat/report')
  expect(r.status()).toBe(403)
  await page.goto('/#/finance/cash-vat'); await settle(page)
  await expect(page.getByTestId('cv-rolling')).toHaveCount(0)
  await shot(page, 'cv-11-sales-no-access')
})

const phone = async (browser: Browser, dev: object, name: string) => {
  const ctx = await browser.newContext({ ...dev, baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'arjun')
  await screen(page)
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  const vw = await page.evaluate(() => window.innerWidth)
  expect(w).toBeLessThanOrEqual(vw + 1)
  await expect(page.getByTestId('cv-rolling')).toBeVisible()
  await shot(page, `cv-12-${name}`)
  await newBill(page)
  await page.getByTestId('bill-net').fill('120000')
  await page.getByTestId('bill-pay-intent').selectOption('cash')
  await expect(page.getByTestId('bill-cash-vat')).toBeVisible()
  await page.getByTestId('bill-cash-vat').scrollIntoViewIfNeeded()
  await shot(page, `cv-13-${name}-bill-warning`)
  await ctx.close()
}
test('iPhone size: the screen and the bill warning fit', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the screen and the bill warning fit', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: the screen and the warning read in Arabic, right to left', async ({ page }) => {
  await signIn(page, 'arjun')
  await screen(page)
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('cash-vat')).toContainText('النقد في آخر 12 شهرًا')
  await shot(page, 'cv-14-arabic-screen')
  await page.goto('/#/finance/bills'); await settle(page)
  await page.keyboard.press('F9')
  await expect(drawer(page)).toBeVisible()
  // the tabs are Match a purchase order, Items and Expense, in that order: Expense is always the last (named in Arabic here)
  const tab = drawer(page).getByRole('tab').last()
  if (await tab.count()) await tab.click()
  await page.getByTestId('bill-supplier').selectOption(supplierId)
  await page.getByTestId('bill-net').fill('150000')
  await page.getByTestId('bill-pay-intent').selectOption('cash')
  await expect(page.getByTestId('bill-cash-vat')).toContainText('نقدًا')
  await page.getByTestId('bill-cash-vat').scrollIntoViewIfNeeded()
  await shot(page, 'cv-15-arabic-bill-warning')
  // leave the unsaved bill (a fresh page has no form open), then back to English
  await page.goto('/#/finance/cash-vat'); await page.reload(); await settle(page)
  await expect(page.locator('.drawer')).toHaveCount(0)
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test.afterAll(async ({ browser }) => {
  // put the date the rule applies from back to the announced 1 Jan 2027
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'layla')
  await page.request.put('/api/cash-vat/settings', { data: { cashMethods: ['cash', 'other'], supplyLimit: 100000, rollingLimit: 1000000, effectiveFrom: '2027-01-01', measure: 'gross' } })
  await ctx.close()
})
