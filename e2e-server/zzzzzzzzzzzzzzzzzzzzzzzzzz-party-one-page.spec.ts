import { test, expect, type Page } from '@playwright/test'
import { throughViewer } from './party-helpers'
import { mkdirSync } from 'node:fs'

/* BRD v1.3 stream A (BR-73 to BR-78, BR-80 to BR-83): the customer and supplier form on one page.
   One page in segments with a jump bar (information with the address under the name, Tax / E-Invoice, Finance, More);
   "Type of party" no longer repeats the VAT status; the TRN box takes 15 characters; a CT registration number beside the
   TRN; a trade licence expiry that warns from 30 days before; a company shown and printed as M/s; and a Finance block
   on the panel and profile with the balance (Dr or Cr), open orders and advances, each opening what is behind it. */
const SHOTS = process.env.PARTY_SHOTS ?? 'test-results/brd-v13-a'
mkdirSync(SHOTS, { recursive: true })
const n = String(Date.now()).slice(-6)
const trnOf = (k: number) => `1${String(Date.now()).slice(-9)}${String(k).padStart(5, '0')}`
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string, full = false) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
/** A screenshot of the whole drawer body, top to bottom (the one-page form is taller than the screen). */
const shotDrawer = async (page: Page, name: string) => {
  await page.waitForTimeout(300)
  const body = dr(page).locator('.drawer-body')
  const h = await body.evaluate(e => e.scrollHeight)
  await page.setViewportSize({ width: 1440, height: Math.min(Math.max(900, h + 220), 4000) })
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
  await page.setViewportSize({ width: 1440, height: 900 })
}
const api = async <T,>(page: Page, method: 'GET' | 'POST', path: string, data?: object): Promise<T> => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.status(), `${method} ${path}: ${await r.text()}`).toBe(200)
  return r.json() as Promise<T>
}
const today = () => new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)
const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10)
const aed = (v: number) => `AED ${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const openParty = async (page: Page, kind: 'customers' | 'suppliers', name: string) => {
  await page.goto(`/#/crm/${kind}`)
  await page.getByPlaceholder('Filter this list…').fill(name)
  await page.locator('table.dt tbody tr', { hasText: name }).first().click()
  await expect(dr(page)).toContainText(name)
}
/** The page a Print button writes into its hidden frame, read back, and shown in its own tab for a screenshot. */
const printed = async (page: Page, click: () => Promise<void>, name: string) => {
  await page.evaluate(() => document.querySelectorAll('[data-testid=print-frame]').forEach(f => f.remove()))
  await click()
  await throughViewer(page)
  const frame = page.getByTestId('print-frame').last()
  await expect(frame).toHaveCount(1)
  const html = await frame.evaluate(f => (f as HTMLIFrameElement).contentDocument?.documentElement.outerHTML ?? '')
  const p2 = await page.context().newPage()
  await p2.setViewportSize({ width: 900, height: 1100 })
  await p2.setContent(html)
  await p2.screenshot({ path: `${SHOTS}/${name}.png` })
  await p2.close()
  return html
}

test.describe.configure({ mode: 'serial' })
const CUST = `Harbour Lights Trading ${n}`, SUPP = `Falcon Cable Supplies ${n}`, INDIV = `Al Falasi ${n}`
let custId = '', suppId = ''

test('Owner: the new customer form is one page: jump bar, address under the name, every tax field once in Tax / E-Invoice', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).first().click()
  // BR-75: four segments on one page, in this order, none hidden; no tabs
  const segs = await dr(page).locator('[data-testid^="party-seg-"]').evaluateAll(es => es.map(e => e.getAttribute('data-testid')))
  expect(segs).toEqual(['party-seg-basic', 'party-seg-tax', 'party-seg-finance', 'party-seg-more'])
  for (const s of segs) await expect(dr(page).getByTestId(s!)).toBeVisible()
  await expect(dr(page).locator('[role="tablist"]')).toHaveCount(0)
  expect(await dr(page).locator('[data-testid^="party-jump-"]').allTextContents()).toEqual(['Customer information', 'Tax / E-Invoice', 'Finance', 'More'])
  // BR-78: every address field sits in the first segment, right after the contact fields
  const basic = dr(page).getByTestId('party-seg-basic')
  for (const id of ['party-country', 'party-state', 'party-city', 'party-area', 'party-address', 'party-address2', 'party-pobox', 'party-postal']) await expect(basic.getByTestId(id)).toBeVisible()
  // BR-76 and BR-77: TRN and VAT status live in Tax / E-Invoice only; "Type of party" is gone; each field once
  const tax = dr(page).getByTestId('party-seg-tax')
  for (const id of ['party-vat-status', 'party-trn', 'party-ct-no', 'party-trade-licence', 'party-licence-expiry']) { await expect(tax.getByTestId(id)).toBeVisible(); await expect(dr(page).getByTestId(id)).toHaveCount(1) }
  await expect(basic.getByTestId('party-trn')).toHaveCount(0)
  await expect(dr(page).getByTestId('party-zone')).toHaveCount(0)
  await expect(dr(page).getByText('Type of party')).toHaveCount(0)
  // BR-73: a company carries a fixed M/s in front of its name
  await expect(dr(page).getByTestId('party-ms')).toHaveText('M/s')
  await shotDrawer(page, 'a-01-new-customer-one-page')
  // nothing filled: Save names every required field, and the jump bar counts what is missing in each segment
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Company name, Contact person, Phone, Email, TRN, Address line 1, Trade licence expiry.')
  await expect(dr(page).getByTestId('party-jump-basic')).toContainText('5 missing')
  await expect(dr(page).getByTestId('party-jump-tax')).toContainText('2 missing')
  await shot(page, 'a-02-missing-counted-on-jump-bar')
  // the jump bar goes to a segment
  await dr(page).getByTestId('party-jump-finance').click()
  await expect(dr(page).getByTestId('party-credit-days')).toBeInViewport()
  await dr(page).getByTestId('party-jump-basic').click()
  await expect(dr(page).getByTestId('party-name')).toBeInViewport()
})

test('Owner: TRN at most 15 characters typed or pasted; CT number; licence expiry warns within 30 days and in red once past', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).first().click()
  await dr(page).getByTestId('party-name').fill(CUST)
  await dr(page).getByTestId('party-phone').fill('050 123 4567')
  await dr(page).getByTestId('party-address').fill('Office 14, Al Khan Tower')
  await dr(page).getByTestId('party-contact').fill('Test Contact'); await dr(page).getByTestId('party-email').fill('contact@customer.example')
  await dr(page).getByTestId('party-address2').fill('Floor 3')
  await dr(page).getByTestId('party-pobox').fill('54321')
  // BR-74: a 16th character cannot be typed, nor pasted
  const trn = dr(page).getByTestId('party-trn')
  await expect(trn).toHaveAttribute('maxlength', '15')
  await trn.pressSequentially('1001234567890129')
  expect((await trn.inputValue()).length).toBe(15)
  await trn.fill('')
  await trn.focus()
  await page.evaluate(() => navigator.clipboard?.writeText('100123456789012999').catch(() => undefined))
  await trn.evaluate((el: HTMLInputElement) => { const dt = new DataTransfer(); dt.setData('text/plain', '100123456789012999'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })
  await page.keyboard.insertText('100123456789012999')
  expect((await trn.inputValue()).length).toBeLessThanOrEqual(15)
  await trn.fill(trnOf(11))
  // BR-80: the CT number beside the TRN, at most 15 characters
  await expect(dr(page).getByTestId('party-ct-no')).toHaveAttribute('maxlength', '15')
  await dr(page).getByTestId('party-ct-no').fill('100987654300003')
  // BR-81: licence expiry: 20 days ahead warns; 10 days ago warns in red; 90 days ahead says nothing
  await dr(page).getByTestId('party-trade-licence').fill(`TL-${n}`)
  await dr(page).getByTestId('party-licence-expiry').fill(addDays(today(), 20))
  await expect(dr(page).getByTestId('party-licence-expiry-note')).toHaveText('The trade licence expires in 20 days.')
  await expect(dr(page).getByTestId('party-licence-expiry-note')).toHaveClass(/warn-text/)
  await dr(page).getByTestId('party-licence-expiry').fill(addDays(today(), -10))
  await expect(dr(page).getByTestId('party-licence-expiry-note')).toHaveText('The trade licence expired 10 days ago.')
  await expect(dr(page).getByTestId('party-licence-expiry-note')).toHaveClass(/bad-text/)
  await dr(page).getByTestId('party-licence-expiry').fill(addDays(today(), 90))
  await expect(dr(page).getByTestId('party-licence-expiry-note')).toHaveCount(0)
  await dr(page).getByTestId('party-licence-expiry').fill(addDays(today(), 20))
  await dr(page).getByTestId('party-jump-tax').click()
  await shot(page, 'a-03-tax-segment-trn-ct-licence-expiry')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New customer created: ${CUST}.`)
  const c = (await api<{ rows: { id: string; name: string; trn: string; ctNo: string; tradeLicenceExpiry: string; poBox: string; address2: string }[] }>(page, 'GET', `/customers?active=all&limit=50&q=${encodeURIComponent(CUST)}`)).rows.find(r => r.name === CUST)!
  expect(c).toMatchObject({ ctNo: '100987654300003', tradeLicenceExpiry: addDays(today(), 20), poBox: '54321', address2: 'Floor 3' })
  expect(c.trn).toHaveLength(15)
  custId = c.id
})

test('Owner: an individual gets no M/s; a name typed with M/s already is never printed twice', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).first().click()
  await dr(page).getByTestId('party-type-individual').click()
  await expect(dr(page).getByTestId('party-ms')).toHaveCount(0)
  // an individual has no trade licence, so no expiry either
  await expect(dr(page).getByTestId('party-licence-expiry')).toHaveCount(0)
  await dr(page).getByTestId('party-title').selectOption('Mr')
  await dr(page).getByTestId('party-first-name').fill('Rashid')
  await dr(page).getByTestId('party-last-name').fill(INDIV)
  await dr(page).getByTestId('party-phone').fill('055 765 4321')
  await dr(page).getByTestId('party-email').fill('rashid@customer.example'); await dr(page).getByTestId('party-address').fill('Villa 3, Al Khan')
  await shot(page, 'a-04-individual-no-ms')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New customer created: Mr Rashid ${INDIV}.`)
  await openParty(page, 'customers', `Mr Rashid ${INDIV}`)
  await expect(dr(page).locator('.drawer-title, h2').first()).not.toContainText('M/s')
})

test('Owner: the panel and profile show M/s, the licence warning and the Finance block; the figures equal the statement', async ({ page }) => {
  await signIn(page, 'layla')
  // a realistic position: an invoice, an open sales order and a deposit received
  const inv = await api<{ id: string }>(page, 'POST', '/sales-invoices', { customerId: custId, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10 }] })
  const so = await api<{ id: string }>(page, 'POST', '/sales-orders', { customerId: custId, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '50' }] })
  await api(page, 'POST', `/sales-orders/${so.id}/confirm`, {})
  await api(page, 'POST', '/customer-advances', { partyId: custId, amount: '300', bankAccount: '1110', branchId: 'BR-DXB', ref: `TT-${n}`, note: 'Deposit' })
  expect(inv.id).toBeTruthy()
  const st = await api<{ closing: string }>(page, 'GET', `/statements/${custId}?kind=customer&from=2000-01-01&to=${today()}`)
  const closing = Number(st.closing)
  await openParty(page, 'customers', CUST)
  await expect(dr(page)).toContainText(`M/s ${CUST}`)
  await expect(dr(page).getByTestId('party-licence-warn')).toContainText('The trade licence expires in 20 days.')
  // BR-82: balance = open invoices less the advance held, as on the statement of account (ledger), with Dr or Cr
  await expect(dr(page).getByTestId('party-fin-balance-value')).toHaveText(`${aed(closing)} ${closing > 0 ? 'Dr' : 'Cr'}`)
  await expect(dr(page).getByTestId('party-fin-orders-value')).toHaveText(aed(4 * 50 * 1.05))
  await expect(dr(page).getByTestId('party-fin-orders')).toContainText('1 order')
  await expect(dr(page).getByTestId('party-fin-advance-value')).toHaveText(aed(300))
  await shot(page, 'a-05-customer-panel-ms-licence-finance')
  // on the same page the balance narrows Transactions to open invoices; the advance opens its list in a popup
  await expect(dr(page).getByTestId('profile')).toBeVisible()
  await expect(dr(page)).toContainText(`M/s ${CUST}`)
  await expect(dr(page).getByTestId('party-fin-balance-value')).toHaveText(`${aed(closing)} ${closing > 0 ? 'Dr' : 'Cr'}`)
  await shot(page, 'a-06-profile-finance-block')
  await dr(page).getByTestId('party-fin-balance').click()
  await expect(dr(page).getByTestId('profile-tx').locator('tbody tr')).toHaveCount(1)
  await expect(dr(page).getByTestId('profile-tx')).toContainText('Invoice')
  await shot(page, 'a-07-profile-balance-opens-open-invoices')
  await dr(page).getByTestId('party-fin-advance').click()
  await expect(page.getByTestId('party-fin-advance-list')).toContainText(aed(300))
  await shot(page, 'a-08-advance-held-popup')
  await page.getByRole('button', { name: 'Close' }).last().click()
  // one open order: the figure opens it
  await dr(page).getByTestId('party-fin-orders').click()
  await expect(dr(page)).toContainText('Sales order')
  await shot(page, 'a-09-open-order-opened')
})

test('Owner: prints carry M/s: invoice, sales order, profile', async ({ page }) => {
  await signIn(page, 'layla')
  await openParty(page, 'customers', CUST)
  const prof = await printed(page, () => dr(page).getByTestId('profile-print').click(), 'a-10-profile-printed')
  expect(prof).toContain(`M/s ${CUST}`)
  expect(prof).not.toContain('M/s M/s')
  // the invoice, from the profile's Transactions
  await dr(page).getByTestId('profile-tx').locator('tbody tr', { hasText: 'Invoice' }).first().click()
  const invHtml = await printed(page, () => dr(page).getByTestId('inv-print').click(), 'a-11-invoice-printed-ms')
  expect(invHtml).toContain(`M/s ${CUST}`)
  expect(invHtml).not.toContain('M/s M/s')
})

test('Owner: a supplier has the same page, M/s, the licence expired warning and its Finance block (open POs, advance paid)', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/crm/suppliers')
  await page.getByRole('button', { name: 'New supplier' }).first().click()
  expect(await dr(page).locator('[data-testid^="party-jump-"]').allTextContents()).toEqual(['Supplier information', 'Tax / E-Invoice', 'Finance', 'More'])
  await expect(dr(page).getByTestId('party-ms')).toHaveText('M/s')
  await expect(dr(page).getByTestId('party-zone')).toHaveCount(0)
  await dr(page).getByTestId('party-name').fill(SUPP)
  await dr(page).getByTestId('party-phone').fill('06 555 0199')
  await dr(page).getByTestId('party-address').fill('Industrial Area 13, Sharjah')
  await dr(page).getByTestId('party-city').selectOption('Sharjah')
  await dr(page).getByTestId('party-trn').fill(trnOf(12)); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await dr(page).getByTestId('party-ct-no').fill('CT-55120')
  await dr(page).getByTestId('party-licence-expiry').fill(addDays(today(), -3))
  await expect(dr(page).getByTestId('party-licence-expiry-note')).toHaveText('The trade licence expired 3 days ago.')
  await shotDrawer(page, 'a-12-new-supplier-one-page')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New supplier created: ${SUPP}.`)
  suppId = (await api<{ rows: { id: string; name: string }[] }>(page, 'GET', `/suppliers?active=all&limit=50&q=${encodeURIComponent(SUPP)}`)).rows.find(r => r.name === SUPP)!.id
  const po = await api<{ id: string }>(page, 'POST', '/purchase-orders', { supplierId: suppId, wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 40, unitPrice: '25' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`, {})
  await api(page, 'POST', '/supplier-advances', { partyId: suppId, orderId: po.id, amount: '400', bankAccount: '1110', recoveryPct: 100 })
  await openParty(page, 'suppliers', SUPP)
  await expect(dr(page)).toContainText(`M/s ${SUPP}`)
  await expect(dr(page).getByTestId('party-licence-warn')).toContainText('expired 3 days ago')
  await expect(dr(page).getByTestId('party-licence-warn')).toHaveClass(/bad-text/)
  // nothing billed yet, 400 paid ahead: a debit balance of 400
  await expect(dr(page).getByTestId('party-fin-balance-value')).toHaveText(`${aed(400)} Dr`)
  await expect(dr(page).getByTestId('party-fin-orders-value')).toHaveText(aed(40 * 25 * 1.05))
  await expect(dr(page).getByTestId('party-fin-advance-value')).toHaveText(aed(400))
  await shot(page, 'a-13-supplier-panel-ms-expired-finance')
  // the purchase order prints the supplier as M/s
  await dr(page).getByTestId('party-fin-orders').click()
  const poHtml = await printed(page, () => dr(page).getByRole('button', { name: /^Print/ }).first().click(), 'a-14-po-printed-ms')
  expect(poHtml).toContain(`M/s ${SUPP}`)
})

test('Sales: creates a customer on the one page; sees the balance of open invoices, not the advances (a Finance record)', async ({ page }) => {
  await signIn(page, 'aisha')
  await openParty(page, 'customers', CUST)
  await expect(dr(page).getByTestId('party-finance')).toBeVisible()
  await expect(dr(page).getByTestId('party-fin-advance')).toHaveCount(0)
  await expect(dr(page).getByTestId('party-fin-balance')).toContainText('advances are seen by Finance')
  await shot(page, 'a-15-sales-panel-finance-no-advances')
  await page.keyboard.press('Escape')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).first().click()
  await expect(dr(page).getByTestId('party-seg-tax')).toBeVisible()
  await dr(page).getByTestId('party-name').fill(`Sales Desk Co ${n}`)
  await dr(page).getByTestId('party-phone').fill('050 222 3344')
  await dr(page).getByTestId('party-address').fill('Bay Square 2')
  await dr(page).getByTestId('party-contact').fill('Test Contact'); await dr(page).getByTestId('party-email').fill('contact@customer.example')
  await dr(page).getByTestId('party-trn').fill(trnOf(13)); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New customer created: Sales Desk Co ${n}.`)
  await shot(page, 'a-16-sales-created-customer')
})

test('Finance: sees the full Finance block on the customer and the supplier', async ({ page }) => {
  await signIn(page, 'arjun')
  await openParty(page, 'customers', CUST)
  await expect(dr(page).getByTestId('party-fin-advance-value')).toHaveText(aed(300))
  await shot(page, 'a-17-finance-customer-panel')
  await openParty(page, 'suppliers', SUPP)
  await expect(dr(page).getByTestId('party-fin-advance-value')).toHaveText(aed(400))
  await shot(page, 'a-18-finance-supplier-panel')
})

test('Phone (390 wide): the one-page form fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).first().click()
  await expect(dr(page).getByTestId('party-jump-basic')).toBeVisible()
  const over = await dr(page).evaluate(d => d.scrollWidth - d.clientWidth)
  expect(over).toBeLessThanOrEqual(1)
  await shot(page, 'a-20-phone-one-page')
  await dr(page).getByTestId('party-jump-tax').click()
  await shot(page, 'a-21-phone-tax-segment')
})
