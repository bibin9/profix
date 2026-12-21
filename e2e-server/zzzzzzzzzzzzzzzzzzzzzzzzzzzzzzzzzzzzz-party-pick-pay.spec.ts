import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 17 Dec: from a customer's or supplier's profile, the open invoices or bills are listed and paid together or in part.
   Receive payment already had tick boxes; Pay supplier now has them too, and both take an amount typed against each row.
   Nothing typed works as before: the ticked documents (or all of them), oldest first, the last one part-paid. */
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
// the test bank may go overdrawn on a payment: the screen then asks for a tick first
const odOk = async (page: Page) => { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
const closeAll = async (page: Page) => { for (let i = 0; i < 5 && await page.locator('.drawer').count(); i++) await page.keyboard.press('Escape') }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10) // Dubai date
const n2 = (v: string | number) => Number(Number(v).toFixed(2))
// a customer and a supplier of the test's own: other test files leave open invoices and bills on the sample parties,
// which would change what "oldest first" and "due first" pick (17 Dec combined regression)
const STAMP = Date.now() % 1e6
const CUST = { id: '', name: `PP Fit-Out Customer ${STAMP}` }
const SUP = { id: '', name: `PP Accessories Supplier ${STAMP}` }
const made: { inv: Row[]; bills: Row[] } = { inv: [], bills: [] }
const invNow = async (page: Page, id: string) => (await apiGet<Row[]>(page, '/sales-invoices')).find(i => i.id === id)!
const billNow = async (page: Page, id: string) => (await apiGet<Row[]>(page, '/purchase-bills')).find(b => b.id === id)!
const openProfile = async (page: Page, list: 'customers' | 'suppliers', name: string) => {
  await page.goto(`/#/crm/${list}`)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.getByTestId('profile')).toBeVisible()
}

test.afterEach(() => forgetBranches())

test('setup: three open invoices for a customer and three open bills for a supplier', async ({ page }) => {
  await signIn(page, 'layla')
  CUST.id = (await post(page, '/customers', { name: CUST.name, phone: '+971 4 555 0177', city: 'Dubai', creditDays: 30, creditLimit: '0' })).id
  SUP.id = (await post(page, '/suppliers', { name: SUP.name, phone: '+971 4 555 0178', city: 'Dubai', creditDays: 30 })).id
  for (const qty of [2, 3, 4]) made.inv.push(await post(page, '/sales-invoices', { customerId: CUST.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty }] }))
  for (const [k, price] of [[40, '300'], [20, '200'], [30, '100']] as const) made.bills.push(await post(page, '/purchase-bills', { supplierId: SUP.id, supplierInvoiceNo: `PP-${Date.now() % 1e7}-${k}`, dueDate: day(k), branchId: 'BR-DXB', lines: [{ account: '6200', unitPrice: price }] }))
  for (const i of made.inv) expect(n2((await invNow(page, i.id)).outstanding)).toBeGreaterThan(0)
})

test('finance: the customer profile lists the open invoices; Receive payment takes ticks, a typed part amount per invoice, and refuses too much on a row', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'customers', CUST.name)
  await shot(page, '700-finance-customer-profile')
  // the Current balance figure is the link to the open invoices
  await page.getByTestId('party-fin-balance').click()
  const tx = page.getByTestId('profile-tx')
  for (const i of made.inv) await expect(tx).toContainText(i.docNo)
  await tx.scrollIntoViewIfNeeded(); await shot(page, '701-finance-customer-open-invoices')

  await page.getByTestId('profile-receive').click()
  await expect(page.getByTestId('rcpt-customer')).toHaveValue(CUST.id)
  const [a, b, c] = await Promise.all(made.inv.map(i => invNow(page, i.id)))
  // nothing typed: each row shows what it would get, oldest first, as before
  await expect(page.getByTestId(`rcpt-row-amt-${c.docNo}`)).toHaveAttribute('placeholder', n2(c.outstanding).toFixed(2))
  // tick the first and the last; type 50 on the last: the amount is the first in full plus 50
  await page.getByTestId(`rcpt-tick-${a.docNo}`).check()
  await page.getByTestId(`rcpt-tick-${c.docNo}`).check()
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill('50')
  await expect(page.getByTestId('rcpt-amount')).toHaveValue((n2(a.outstanding) + 50).toFixed(2))
  await expect(page.getByTestId(`rcpt-tick-${b.docNo}`)).not.toBeChecked()
  await shot(page, '702-finance-receipt-ticks-and-row-amount')
  // more than the invoice owes on a row: refused, named, and Save stays off
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill(String(n2(c.outstanding) + 1))
  await expect(page.getByTestId('rcpt-pick-error')).toContainText(`${c.docNo} has only`)
  await expect(page.getByTestId('rcpt-save')).toBeDisabled()
  await shot(page, '703-finance-receipt-row-too-much')
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill('50')
  // a total lower than the rows add up to is refused too
  await page.getByTestId('rcpt-amount').fill('10')
  await expect(page.getByTestId('rcpt-pick-error')).toContainText('add up to')
  await expect(page.getByTestId('rcpt-save')).toBeDisabled()
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill('49')
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill('50') // a row change puts the amount back to what the rows need
  await expect(page.getByTestId('rcpt-amount')).toHaveValue((n2(a.outstanding) + 50).toFixed(2))
  await page.getByTestId('rcpt-ref').fill('QA rows')
  await page.getByTestId('rcpt-save').click()
  await okToast(page, /Receipt \S+ recorded/)
  expect(n2((await invNow(page, a.id)).outstanding)).toBe(0)
  expect(n2((await invNow(page, b.id)).outstanding)).toBe(n2(b.outstanding))
  expect(n2((await invNow(page, c.id)).outstanding)).toBe(n2(n2(c.outstanding) - 50))
  await closeAll(page)
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('party-fin-balance').click()
  await page.getByTestId('profile-tx').scrollIntoViewIfNeeded(); await shot(page, '704-finance-customer-after-receipt')
  await expect(page.getByTestId('profile-tx')).not.toContainText(a.docNo)
})

test('finance: nothing typed still receives oldest first, the last invoice part-paid', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('profile-receive').click()
  const b = await invNow(page, made.inv[1].id), c = await invNow(page, made.inv[2].id)
  await page.getByTestId('rcpt-amount').fill(String(n2(b.outstanding) + 5))
  await expect(page.getByTestId(`rcpt-row-amt-${c.docNo}`)).toHaveAttribute('placeholder', '5.00')
  await shot(page, '705-finance-receipt-oldest-first-part')
  await page.getByTestId('rcpt-save').click()
  await okToast(page, /Receipt \S+ recorded/)
  expect(n2((await invNow(page, b.id)).outstanding)).toBe(0)
  expect(n2((await invNow(page, c.id)).outstanding)).toBe(n2(n2(c.outstanding) - 5))
})

test('finance: Pay supplier has tick boxes; a newer bill is paid in part while the older ones stay open', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('party-fin-balance').click()
  for (const b of made.bills) await expect(page.getByTestId('profile-tx')).toContainText(b.docNo)
  await page.getByTestId('profile-tx').scrollIntoViewIfNeeded(); await shot(page, '710-finance-supplier-open-bills')
  await page.getByTestId('profile-pay').click()
  await expect(page.getByTestId('pay-supplier')).toHaveValue(SUP.id)
  const [late, early, mid] = await Promise.all(made.bills.map(b => billNow(page, b.id))) // due in 40, 20 and 30 days
  await expect(page.getByTestId(`pay-tick-${late.docNo}`)).toBeVisible()
  // tick only the bill due last: the amount is that bill in full
  await page.getByTestId(`pay-tick-${late.docNo}`).check()
  await expect(page.getByTestId('pay-amount')).toHaveValue(n2(late.outstanding).toFixed(2))
  await shot(page, '711-finance-pay-supplier-one-bill-ticked')
  // type a part amount on it
  await page.getByTestId(`pay-row-amt-${late.docNo}`).fill('120')
  await expect(page.getByTestId('pay-amount')).toHaveValue('120.00')
  await page.getByTestId('pay-ref').fill('QA part')
  await shot(page, '712-finance-pay-supplier-part-on-one-bill')
  await odOk(page)
  await page.getByTestId('pay-save').click()
  await okToast(page, /Supplier payment \S+ recorded/)
  expect(n2((await billNow(page, late.id)).outstanding)).toBe(n2(n2(late.outstanding) - 120))
  expect(n2((await billNow(page, early.id)).outstanding)).toBe(n2(early.outstanding))
  expect(n2((await billNow(page, mid.id)).outstanding)).toBe(n2(mid.outstanding))
  await shot(page, '713-finance-supplier-payment-saved')
})

test('finance: Pay supplier with two ticked, a row amount on one, and the rest paid as an advance only when agreed', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('profile-pay').click()
  const early = await billNow(page, made.bills[1].id), mid = await billNow(page, made.bills[2].id)
  await page.getByTestId(`pay-tick-${early.docNo}`).check()
  await page.getByTestId(`pay-row-amt-${mid.docNo}`).fill('30') // typing ticks the row
  await expect(page.getByTestId(`pay-tick-${mid.docNo}`)).toBeChecked()
  const need = n2(n2(early.outstanding) + 30)
  await expect(page.getByTestId('pay-amount')).toHaveValue(need.toFixed(2))
  await page.getByTestId('pay-amount').fill(String(need + 25))
  await expect(page.getByTestId('pay-excess')).toBeVisible()
  await expect(page.getByTestId('pay-excess')).toContainText('the bills picked')
  await expect(page.getByTestId('pay-excess')).toContainText('settles the 2 bills')
  await expect(page.getByTestId('pay-save')).toBeDisabled()
  await shot(page, '714-finance-pay-supplier-rows-and-advance')
  await page.getByTestId('pay-as-advance').check()
  await odOk(page)
  await page.getByTestId('pay-save').click()
  await okToast(page, /Supplier payment \S+ recorded/)
  expect(n2((await billNow(page, early.id)).outstanding)).toBe(0)
  expect(n2((await billNow(page, mid.id)).outstanding)).toBe(n2(n2(mid.outstanding) - 30))
})

test('finance: nothing ticked on Pay supplier still pays the bill due first', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('profile-pay').click()
  const mid = await billNow(page, made.bills[2].id), late = await billNow(page, made.bills[0].id)
  await page.getByTestId('pay-amount').fill('10')
  await expect(page.getByTestId(`pay-row-amt-${mid.docNo}`)).toHaveAttribute('placeholder', '10.00')
  await odOk(page)
  await page.getByTestId('pay-save').click()
  await okToast(page, /Supplier payment \S+ recorded/)
  expect(n2((await billNow(page, mid.id)).outstanding)).toBe(n2(n2(mid.outstanding) - 10))
  expect(n2((await billNow(page, late.id)).outstanding)).toBe(n2(late.outstanding))
})

test('roles: the owner sees Receive payment and Pay supplier; Sales and the storekeeper do not', async ({ page }) => {
  await signIn(page, 'layla')
  await openProfile(page, 'customers', CUST.name)
  await expect(page.getByTestId('profile-receive')).toBeVisible()
  await openProfile(page, 'suppliers', SUP.name)
  await expect(page.getByTestId('profile-pay')).toBeVisible()
  await page.getByTestId('profile-pay').click()
  await expect(page.getByTestId('pay-bills')).toBeVisible()
  await shot(page, '720-owner-pay-supplier')
  await closeAll(page)
  await signIn(page, 'aisha')
  await openProfile(page, 'customers', CUST.name)
  await expect(page.getByTestId('profile-receive')).toHaveCount(0)
  await shot(page, '721-sales-customer-profile-no-receive')
  await signIn(page, 'yousuf')
  await page.goto('/#/crm/suppliers')
  await shot(page, '722-warehouse-suppliers')
  if (await page.getByText(SUP.name, { exact: true }).count()) {
    await page.getByText(SUP.name, { exact: true }).first().click()
    await expect(page.getByTestId('profile-pay')).toHaveCount(0)
  }
})

test('phone: the receipt rows and their amount boxes fit at 390 wide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('profile-receive').click()
  const c = await invNow(page, made.inv[2].id)
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).scrollIntoViewIfNeeded()
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill('1')
  await expect(page.getByTestId(`rcpt-tick-${c.docNo}`)).toBeChecked()
  await shot(page, '730-phone-receipt-row-amount')
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(over).toBeLessThanOrEqual(1)
})
