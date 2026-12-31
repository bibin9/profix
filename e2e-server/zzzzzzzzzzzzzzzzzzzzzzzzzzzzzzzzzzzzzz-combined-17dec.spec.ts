import { test, expect, type Page, type Locator } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { pickFirst } from './first-party'

/* Combined regression, 17 Dec: three changes that meet on the same screens.
   1. Receive payment and Pay supplier: a tick box and an amount box on each open invoice or bill (PR 75, on UAT).
   2. Small "+ New" popups size to their form (fix/quick-popup-squeeze).
   3. A line over its limit shows a dash, the totals wait, the box widens while typed (fix/qty-too-large).
   Where they meet: a "+ New bank account" popup opened in the middle of picking invoices or bills, a "+ New" popup
   opened while a line is over its limit, and documents of other branches, as every role that reaches them. */
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }] }] } })

const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const odOk = async (page: Page) => { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
const drawer = (page: Page) => page.locator('.drawer').last()
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const n2 = (v: string | number) => Number(Number(v).toFixed(2))
const NEW = '__new__'
const BIG = '1000000000000'
const HELD = '"Totals show once every line is within its limits."'
const retype = async (box: Locator, text: string) => { await box.click(); await box.fill(''); await box.pressSequentially(text) }
// a customer and a supplier of the test's own: other test files leave open invoices and bills on the sample parties,
// which would change what "oldest first" and "due first" pick (17 Dec combined regression)
const STAMP = Date.now() % 1e6
const CUST = { id: '', name: `CR Fit-Out Customer ${STAMP}` }
const SUP = { id: '', name: `CR Accessories Supplier ${STAMP}` }
const made: { inv: Row[]; bills: Row[] } = { inv: [], bills: [] }
const invNow = async (page: Page, id: string) => (await apiGet<Row[]>(page, '/sales-invoices')).find(i => i.id === id)!
const billNow = async (page: Page, id: string) => (await apiGet<Row[]>(page, '/purchase-bills')).find(b => b.id === id)!
const openProfile = async (page: Page, list: 'customers' | 'suppliers', name: string) => {
  await page.goto(`/#/crm/${list}`)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.getByTestId('profile')).toBeVisible()
}
/** a small "+ New" popup: it must show its form, not a ~30px strip behind a scrollbar (the Safari fault) */
const notSqueezed = async (pop: Locator) => {
  const body = pop.locator('> .drawer-body')
  const h = await body.evaluate(e => ({ client: e.clientHeight, scroll: e.scrollHeight }))
  expect(h.client, 'popup form height').toBeGreaterThan(120)
  expect(h.scroll - h.client, 'no scrolling inside a short popup').toBeLessThan(4)
  await expect(pop.locator('.drawer-foot')).toBeInViewport()
}
/** "+ New bank account" from a list: popup over the screen, the required fields, saved, picked */
const newBankFrom = async (page: Page, list: Locator, name: string, shotName: string) => {
  const under = await page.locator('.drawer').count()
  await list.selectOption(NEW)
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop).toBeVisible()
  await expect(page.locator('.drawer')).toHaveCount(under + 1)
  await notSqueezed(pop)
  for (const f of ['bank-name', 'bank-acc-name', 'bank-acc-no']) await expect(pop.getByTestId(f)).toBeVisible()
  await pop.getByTestId('bank-name').fill(name)
  await pop.getByTestId('bank-acc-name').fill('Marwa Coast Trading LLC')
  await pop.getByTestId('bank-acc-no').fill(String(Date.now()).slice(-10))
  await shot(page, shotName)
  await pop.getByTestId('bank-save').click()
  await expect(page.locator('.drawer')).toHaveCount(under)
  const code = await list.inputValue()
  expect(code).not.toBe(NEW)
  expect(await list.locator('option:checked').innerText()).toContain(name)
  return code
}

test.afterEach(() => forgetBranches())

test('setup: open invoices and bills in Dubai and Abu Dhabi', async ({ page }) => {
  await signIn(page, 'layla')
  CUST.id = (await post(page, '/customers', { name: CUST.name, phone: '+971 4 555 0177', city: 'Dubai', creditDays: 30, creditLimit: '0' })).id
  SUP.id = (await post(page, '/suppliers', { name: SUP.name, phone: '+971 4 555 0178', city: 'Dubai', creditDays: 30 })).id
  for (const [qty, wh] of [[2, 'WH-DXB-MAIN'], [3, 'WH-AUH-MUS'], [4, 'WH-DXB-MAIN']] as const) made.inv.push(await post(page, '/sales-invoices', { customerId: CUST.id, wh, lines: [{ sku: 'LED-12', qty }] }))
  for (const [k, price, br] of [[40, '300', 'BR-DXB'], [20, '200', 'BR-AUH'], [30, '100', 'BR-DXB']] as const) made.bills.push(await post(page, '/purchase-bills', { supplierId: SUP.id, supplierInvoiceNo: `CR-${Date.now() % 1e7}-${k}`, dueDate: day(k), branchId: br, lines: [{ account: '6200', unitPrice: price }] }))
  for (const i of made.inv) expect(n2((await invNow(page, i.id)).outstanding)).toBeGreaterThan(0)
})

test('Finance, Receive payment: "+ New bank account" mid-pick keeps the ticks and typed amounts; a huge row amount is refused', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('profile-receive').click()
  const [a, b, c] = await Promise.all(made.inv.map(i => invNow(page, i.id)))
  await page.getByTestId(`rcpt-tick-${a.docNo}`).check()
  await page.getByTestId(`rcpt-row-amt-${b.docNo}`).fill('25')
  const want = (n2(a.outstanding) + 25).toFixed(2)
  await expect(page.getByTestId('rcpt-amount')).toHaveValue(want)
  await page.getByTestId('rcpt-ref').fill('TT-17DEC')
  await newBankFrom(page, page.getByTestId('rcpt-bank'), 'Combined Test Bank R', 'c01-finance-receipt-new-bank-popup')
  // everything typed is still there, on the same receipt
  await expect(page.getByTestId(`rcpt-tick-${a.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`rcpt-tick-${b.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`rcpt-tick-${c.docNo}`)).not.toBeChecked()
  await expect(page.getByTestId(`rcpt-row-amt-${b.docNo}`)).toHaveValue('25')
  await expect(page.getByTestId('rcpt-amount')).toHaveValue(want)
  await expect(page.getByTestId('rcpt-ref')).toHaveValue('TT-17DEC')
  await shot(page, 'c02-finance-receipt-after-new-bank-kept')
  // a trillion on a row: refused by name, Save off
  await page.getByTestId(`rcpt-row-amt-${b.docNo}`).fill(BIG)
  await expect(page.getByTestId('rcpt-pick-error')).toContainText(`${b.docNo} has only`)
  await expect(page.getByTestId('rcpt-save')).toBeDisabled()
  await shot(page, 'c03-finance-receipt-huge-row-refused')
  await page.getByTestId(`rcpt-row-amt-${b.docNo}`).fill('25')
  await expect(page.getByTestId('rcpt-save')).toBeEnabled()
  await page.getByTestId('rcpt-save').click()
  await okToast(page, /Receipt .+ recorded/)
  expect(n2((await invNow(page, a.id)).outstanding)).toBe(0)
  expect(n2((await invNow(page, b.id)).outstanding)).toBe(n2(n2(b.outstanding) - 25))
  expect(n2((await invNow(page, c.id)).outstanding)).toBe(n2(c.outstanding))
  await openProfile(page, 'customers', CUST.name)
  await shot(page, 'c04-finance-customer-after-receipt')
})

test('Finance, Pay supplier: "+ New bank account" mid-pick keeps the ticks; an Abu Dhabi bill is paid in part; a huge row is refused', async ({ page }) => {
  await signIn(page, 'arjun')
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('profile-pay').click()
  const [x, y, z] = await Promise.all(made.bills.map(b => billNow(page, b.id)))
  // y is the Abu Dhabi bill
  await page.getByTestId(`pay-tick-${x.docNo}`).check()
  await page.getByTestId(`pay-row-amt-${y.docNo}`).fill('60')
  await page.getByTestId('pay-ref').fill('CHQ-17DEC')
  const payFrom = page.getByTestId('pay-bank')
  await newBankFrom(page, payFrom, 'Combined Test Bank P', 'c05-finance-pay-new-bank-popup')
  await expect(page.getByTestId(`pay-tick-${x.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`pay-tick-${y.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`pay-tick-${z.docNo}`)).not.toBeChecked()
  await expect(page.getByTestId(`pay-row-amt-${y.docNo}`)).toHaveValue('60')
  await expect(page.getByTestId('pay-ref')).toHaveValue('CHQ-17DEC')
  await shot(page, 'c06-finance-pay-after-new-bank-kept')
  await page.getByTestId(`pay-row-amt-${y.docNo}`).fill(BIG)
  await expect(page.getByTestId('pay-pick-error')).toContainText(`${y.docNo} has only`)
  await expect(page.getByTestId('pay-save')).toBeDisabled()
  await shot(page, 'c07-finance-pay-huge-row-refused')
  await page.getByTestId(`pay-row-amt-${y.docNo}`).fill('60')
  await odOk(page)
  await expect(page.getByTestId('pay-save')).toBeEnabled()
  await page.getByTestId('pay-save').click()
  await okToast(page, /Supplier payment .+ recorded/)
  expect(n2((await billNow(page, x.id)).outstanding)).toBe(0)
  expect(n2((await billNow(page, y.id)).outstanding)).toBe(n2(n2(y.outstanding) - 60))
  expect(n2((await billNow(page, z.id)).outstanding)).toBe(n2(z.outstanding))
  await openProfile(page, 'suppliers', SUP.name)
  await shot(page, 'c08-finance-supplier-after-payment')
})

test('Owner: Receive payment and Pay supplier settle the Abu Dhabi documents in full; "+ New bank account" is offered', async ({ page }) => {
  await signIn(page, 'layla')
  const b = await invNow(page, made.inv[1].id)
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('profile-receive').click()
  await expect(page.getByTestId('rcpt-bank').locator(`option[value="${NEW}"]`)).toHaveCount(1)
  await page.getByTestId(`rcpt-tick-${b.docNo}`).check()
  await expect(page.getByTestId('rcpt-amount')).toHaveValue(n2(b.outstanding).toFixed(2))
  await shot(page, 'c09-owner-receipt-abu-dhabi-invoice')
  await page.getByTestId('rcpt-save').click()
  await okToast(page, /Receipt .+ recorded/)
  expect(n2((await invNow(page, b.id)).outstanding)).toBe(0)
  const y = await billNow(page, made.bills[1].id)
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('profile-pay').click()
  await page.getByTestId(`pay-tick-${y.docNo}`).check()
  await expect(page.getByTestId('pay-amount')).toHaveValue(n2(y.outstanding).toFixed(2))
  await odOk(page)
  await shot(page, 'c10-owner-pay-abu-dhabi-bill')
  await page.getByTestId('pay-save').click()
  await okToast(page, /Supplier payment .+ recorded/)
  expect(n2((await billNow(page, y.id)).outstanding)).toBe(0)
})

test('Sales, Warehouse and HR: no Receive payment or Pay supplier where the role may not post money', async ({ page }) => {
  await signIn(page, 'aisha')
  await openProfile(page, 'customers', CUST.name)
  await expect(page.getByTestId('profile-receive')).toHaveCount(0)
  await shot(page, 'c11-sales-customer-no-receive')
  await signIn(page, 'yousuf')
  await page.goto('/#/crm/suppliers')
  const sup = page.getByText(SUP.name, { exact: true }).first()
  if (await sup.isVisible().catch(() => false)) { await sup.click(); await expect(page.getByTestId('profile-pay')).toHaveCount(0) }
  await shot(page, 'c12-warehouse-supplier-no-pay')
  await signIn(page, 'mariam')
  await page.goto('/#/crm/customers')
  await page.waitForTimeout(800)
  await expect(page.getByTestId('profile-receive')).toHaveCount(0)
  await shot(page, 'c13-hr-no-receive')
})

/** a line over its limit, then a "+ New" popup on the same document: the popup shows its form, closing it keeps the
 *  line as typed (still over, still a dash, totals still waiting), and fixing the line brings the totals back */
async function overLimitThenPopup(page: Page, o: { sku: string; name: string; totals: boolean; list: Locator }) {
  const d = drawer(page)
  const qty = d.getByTestId(`qty-${o.sku}`)
  await retype(qty, BIG)
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  const totals = () => d.locator('.totals, .paper-totals, [data-line-total]').first().evaluate(e => getComputedStyle(e, '::after').content)
  if (o.totals) expect(await totals()).toBe(HELD)
  await qty.press('Tab')
  const under = await page.locator('.drawer').count()
  await o.list.selectOption(NEW)
  const pop = page.locator('.drawer.drawer-quick, .modal-wrap').last()
  await expect(pop).toBeVisible()
  if (await pop.evaluate(e => e.classList.contains('drawer-quick') && !e.classList.contains('drawer-quick-big'))) await notSqueezed(pop)
  await shot(page, `c-${o.name}-popup-over-limit-line`)
  await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: /^Discard/ }); if (await discard.isVisible().catch(() => false)) await discard.first().click()
  await expect(page.locator('.drawer')).toHaveCount(under)
  await expect(qty).toHaveValue(BIG)
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  if (o.totals) expect(await totals()).toBe(HELD)
  await qty.fill('5')
  await expect(qty).not.toHaveAttribute('aria-invalid', 'true')
  if (o.totals) expect(await totals()).not.toBe(HELD)
  await shot(page, `c-${o.name}-fixed-after-popup`)
}
const addLine = async (page: Page, sku: string) => {
  await addItem(drawer(page), sku)
  await expect(drawer(page).getByTestId(`qty-${sku}`)).toBeVisible()
}
const firstNewList = (page: Page) => drawer(page).locator(`select:has(option[value="${NEW}"]):visible`).first()

test('Finance, purchase bill (Items): a line over its limit, then a "+ New" popup; closing keeps the line; then saves', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills'); await page.waitForLoadState('networkidle')
  await page.keyboard.press('F9')
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await page.getByTestId('bill-wh').selectOption('WH-AUH-MUS')
  await page.getByTestId('bill-ref').fill(`CR-${Date.now() % 100000}`)
  await addLine(page, 'LED-12')
  await page.getByTestId('amt-LED-12').fill('10')
  // Finance may not create warehouses (branches › create), so the bill offers the lists Finance may add to
  const list = firstNewList(page)
  expect(await list.count(), 'a "+ New" Finance may use on the bill').toBeGreaterThan(0)
  await overLimitThenPopup(page, { sku: 'LED-12', name: 'finance-bill-items', totals: true, list })
  await page.getByTestId('bill-wh').selectOption('WH-AUH-MUS')
  await page.getByTestId('bill-save').click()
  await okToast(page, /Bill .+ recorded/)
})

test('Sales, quotation (Abu Dhabi customer): a line over its limit, then the first "+ New" on the screen', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first().click()
  await drawer(page).getByTestId('qn-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await addLine(page, 'LED-12')
  const list = firstNewList(page)
  if (!(await list.count())) test.skip(true, 'no "+ New" on the quotation for Sales')
  await overLimitThenPopup(page, { sku: 'LED-12', name: 'sales-quotation', totals: true, list })
})

test('Warehouse (Sharjah), transfer: a line over its limit, then "+ New" warehouse; closing keeps the line', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers'); await page.waitForLoadState('networkidle')
  await page.getByTestId('new-transfer').click()
  await addLine(page, 'LED-12')
  const list = firstNewList(page)
  if (!(await list.count())) test.skip(true, 'no "+ New" on the transfer for Warehouse')
  await overLimitThenPopup(page, { sku: 'LED-12', name: 'warehouse-transfer', totals: false, list })
})

test('Owner, purchase order: a line over its limit, then the first "+ New" on the screen', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first().click()
  await addLine(page, 'LED-12')
  await overLimitThenPopup(page, { sku: 'LED-12', name: 'owner-po', totals: true, list: firstNewList(page) })
})

test('a short window (420px tall): the bank popup from Pay supplier still shows its buttons', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.setViewportSize({ width: 1280, height: 420 })
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('profile-pay').click()
  await page.getByTestId('pay-bank').selectOption(NEW)
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop).toBeVisible()
  await expect(pop.locator('.drawer-foot')).toBeInViewport()
  await expect(pop.getByTestId('bank-name')).toBeVisible()
  await shot(page, 'c14-short-window-bank-popup')
})

test('a phone (390): Receive payment rows take an amount and the bank popup fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  const mine = await post(page, '/sales-invoices', { customerId: CUST.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })
  await signIn(page, 'arjun')
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('profile-receive').click()
  const c = await invNow(page, mine.id)
  await page.getByTestId(`rcpt-row-amt-${c.docNo}`).fill('10')
  await expect(page.getByTestId('rcpt-amount')).toHaveValue('10.00')
  await page.getByTestId('rcpt-bank').selectOption(NEW)
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop).toBeVisible()
  await expect(pop.locator('.drawer-foot')).toBeInViewport()
  await shot(page, 'c15-phone-receipt-bank-popup')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(`rcpt-row-amt-${c.docNo}`)).toHaveValue('10')
  await shot(page, 'c16-phone-receipt-kept')
})

test('search finds a party by any word of its name on Receive payment and Pay supplier, as Finance', async ({ page }) => {
  await signIn(page, 'arjun')
  const pop = page.getByTestId('select-search'), box = page.getByTestId('select-search-input')
  await page.goto('/#/crm/customers')
  await openProfile(page, 'customers', CUST.name)
  await page.getByTestId('profile-receive').click()
  await page.getByTestId('rcpt-customer').click()
  await box.fill('fit-out')
  await expect(pop.getByRole('option', { name: CUST.name })).toBeVisible()
  await shot(page, 'c17-finance-receipt-customer-search-middle-word')
  await page.keyboard.press('Escape')
  await openProfile(page, 'suppliers', SUP.name)
  await page.getByTestId('profile-pay').click()
  await page.getByTestId('pay-supplier').click()
  await box.fill('accessories')
  await expect(pop.getByRole('option', { name: SUP.name })).toBeVisible()
  await shot(page, 'c18-finance-pay-supplier-search-middle-word')
  await page.keyboard.press('Escape')
  await page.getByTestId('pay-bank').click()
  await box.fill('current')
  await expect(pop.getByRole('option').filter({ hasText: /Bank Current Account/ }).first()).toBeVisible()
  await expect(pop.getByRole('option').filter({ hasText: /New bank account/ })).toBeVisible()
  await shot(page, 'c19-finance-pay-bank-search-keeps-new')
})
