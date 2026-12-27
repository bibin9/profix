import { test, expect, type Locator, type Page } from '@playwright/test'

/* 26 Dec: at most three allowed currencies on a customer or supplier, the billing currency included; purchase orders, supplier
   bills and letters of credit offer only the supplier's, and a customer's own price only the customer's. As each role that
   meets them, on a desktop and on a phone. Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026', T = String(Date.now() % 100000).padStart(5, '0'), SHOTS = process.env.SHOTS_DIR
const CUST = `Elbe Trading ${T}`, SUP = `Rotterdam Metals ${T}`, OLD = `Leeds Cables ${T}`
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const shot = async (page: Page, name: string, at?: Locator) => { if (!SHOTS) return; if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/'); await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const get = async <R = Row[],>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<R>
const send = async (page: Page, method: 'POST' | 'PUT', path: string, data: object) => { const r = await page.request.fetch('/api' + path, { method, data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const dr = (page: Page) => page.locator('.drawer').last()
const saved = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const codes = (sel: Locator) => sel.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).filter(Boolean))
const open = async (page: Page, side: 'customers' | 'suppliers', name: string) => { await page.goto(`/#/masters/${side}`); await page.getByRole('row', { name: new RegExp(name) }).first().click() }
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

test.describe.configure({ mode: 'serial' })
let c: Row, s: Row, old: Row, oldPo: Row
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  for (const [currency, rate] of [['EUR', '4'], ['USD', '3.6725'], ['GBP', '4.7']]) await send(page, 'PUT', '/fx-rates', { currency, date: today(), rate })
  const city = async (name: string, parent: string) => (await send(page, 'POST', '/lists/city', { name, parent })).code as string
  const de = await city('Hamburg', 'DE'), gb = await city('Leeds', 'GB')
  const base = { vatStatus: 'outside', phoneCode: '+49', phone: '3012345678', contact: 'Anna Weber', email: 'anna@buyer.example', address: 'Hafenstrasse 1', creditDays: 30, currency: 'EUR' }
  c = await send(page, 'POST', '/customers', { ...base, vatTreatment: 'zero', name: CUST, country: 'DE', city: de })
  s = await send(page, 'POST', '/suppliers', { ...base, vatTreatment: 'overseas', name: SUP, country: 'DE', city: de })
  old = await send(page, 'POST', '/suppliers', { ...base, vatTreatment: 'overseas', name: OLD, country: 'GB', city: gb, allowedCurrencies: ['GBP'] })
  oldPo = await send(page, 'POST', '/purchase-orders', { supplierId: old.id, wh: 'WH-DXB-MAIN', date: today(), draft: true, lines: [{ sku: 'LED-12', qty: '5', unitPrice: '9' }], fx: { currency: 'GBP', rate: '4.7' } })
  await send(page, 'PUT', `/suppliers/${old.id}`, { ...old, allowedCurrencies: ['USD'] })
  await page.close()
})

for (const [who, side, name] of [['aisha', 'customers', CUST], ['arjun', 'suppliers', SUP]] as const) test(`${who}: ${side}: three at most, a new billing currency takes the old one's place`, async ({ page }) => {
  await signIn(page, who); await open(page, side, name); await dr(page).getByTestId('profile-edit').click()
  const box = page.getByTestId('party-allowed'), add = page.getByTestId('party-allowed-add'), list = page.getByTestId('party-allowed-list')
  await expect(list).toHaveText(/^EUR\s*billing$/); await expect(page.getByTestId('party-allowed-remove-EUR')).toHaveCount(0); await shot(page, `00-${who}-${side}-billing-only`, box); await add.selectOption('USD'); await add.selectOption('AED')
  await expect(list).toHaveText(/EUR.*USD.*AED/); await expect(add).toHaveCount(0); await expect(page.getByTestId('party-allowed-full')).toBeVisible()
  await shot(page, `01-${who}-${side}-three-of-three`, box)
  await page.getByTestId('party-currency').selectOption('GBP'); await expect(list).toHaveText(/GBP.*USD.*AED/); await expect(page.getByTestId('party-allowed-EUR')).toHaveCount(0)
  await page.getByTestId('party-currency').selectOption('EUR'); await expect(list).toHaveText(/EUR.*USD.*AED/)
  await page.getByTestId('party-allowed-remove-AED').click(); await expect(add).toBeVisible()
  await page.getByTestId('party-save').click(); await saved(page, 'Saved')
  expect((await get<Row>(page, `/${side}/${side === 'customers' ? c.id : s.id}`)).allowedCurrencies).toEqual(['EUR', 'USD'])
  await open(page, side, name); await expect(page.getByTestId('party-allowed-view')).toHaveText('EUR, USD'); await shot(page, `02-${who}-${side}-profile`, page.getByTestId('party-allowed-view'))
})

test('owner: a purchase order offers only the supplier\'s currencies, and is saved in the one picked', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/procurement/orders'); await page.getByRole('button', { name: 'New purchase order' }).first().click()
  const cur = page.getByTestId('po-currency')
  await page.getByTestId('po-supplier').selectOption('s4'); expect(await codes(cur), 'no list: the billing currency only').toEqual(['AED'])
  await page.getByTestId('po-supplier').selectOption(s.id); await expect(cur).toHaveValue('EUR'); expect(await codes(cur)).toEqual(['EUR', 'USD'])
  await expect(page.getByTestId('po-allowed')).toHaveText('Allowed for this supplier: EUR, USD'); await cur.selectOption('USD')
  await page.getByTestId('line-add-item').first().selectOption('LED-12'); await page.getByTestId('qty-LED-12').fill('7'); await shot(page, '03-owner-purchase-order', cur)
  await page.getByTestId('po-issue').click()
  const go = page.getByTestId('buy-confirm-issue'); await Promise.race([go.waitFor().catch(() => {}), page.locator('.toast').last().waitFor()]); if (await go.count()) await go.click()
  await saved(page, /PO-/); const o = (await get(page, '/purchase-orders')).find(x => x.supplierId === s.id)!; expect((await get<Row>(page, `/purchase-orders/${o.id}`)).currency).toBe('USD')
  await shot(page, '04-owner-purchase-order-saved')
})

test('owner: an order from before the list keeps GBP while it is changed', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/procurement/orders'); await page.getByRole('row', { name: new RegExp(oldPo.docNo) }).first().click(); await page.getByTestId('po-amend').click()
  const cur = page.getByTestId('po-currency'); await expect(cur).toHaveValue('GBP'); expect((await codes(cur)).sort()).toEqual(['EUR', 'GBP', 'USD'])
  await page.getByTestId('qty-LED-12').fill('6'); await shot(page, '05-owner-older-order-keeps-gbp', cur)
})

test('finance: a supplier bill offers only the supplier\'s currencies; AED picked for a supplier billed in EUR is saved in AED', async ({ page }) => {
  await signIn(page, 'arjun'); await send(page, 'PUT', `/suppliers/${s.id}`, { ...await get<Row>(page, `/suppliers/${s.id}`), allowedCurrencies: ['USD', 'AED'] })
  await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('bill-new').first().click(); await page.getByRole('tab', { name: 'Expense (no PO)' }).click()
  await page.getByTestId('bill-supplier').selectOption(s.id); const cur = page.getByTestId('bill-currency')
  await expect(cur).toHaveValue('EUR'); expect((await codes(cur)).sort()).toEqual(['AED', 'EUR', 'USD']); await cur.selectOption('AED')
  await page.getByTestId('bill-ref').fill(`RM-${T}`); await page.getByTestId('bill-net').fill('250'); await shot(page, '06-finance-supplier-bill', cur)
  await page.getByTestId('bill-save').click(); await saved(page, /BILL-|bill/i); await shot(page, '07-finance-supplier-bill-saved')
  const b = (await get(page, '/purchase-bills')).find(x => x.supplierId === s.id)!; expect(b.currency, 'no foreign currency on it').toBeNull()
})

test('finance: a letter of credit follows the supplier\'s list', async ({ page }) => {
  await signIn(page, 'arjun'); await page.goto('/#/procurement/lcs'); await page.getByTestId('lc-new').click()
  await page.getByTestId('lcf-supplier').selectOption(old.id); const cur = page.getByTestId('lcf-cur'); expect((await codes(cur)).sort()).toEqual(['EUR', 'USD'])
  await expect(page.getByTestId('lcf-allowed')).toHaveText('Allowed for this supplier: EUR, USD'); await shot(page, '08-finance-letter-of-credit', cur)
})

test('owner: a customer\'s own price is in one of their currencies', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/sales/price-lists'); await page.getByTestId('cp-all').getByTestId('cp-new').click()
  await page.getByTestId('cp-customer').selectOption(c.id); await page.getByTestId('cp-item').selectOption('LED-12'); const cur = page.getByTestId('cp-currency')
  expect(await codes(cur)).toEqual(['EUR', 'USD']); await cur.selectOption('USD'); await page.getByTestId('cp-price').fill('14'); await shot(page, '09-owner-customer-price', cur)
  await page.getByTestId('cp-save').click(); await saved(page, 'LED-12'); expect((await get<Row>(page, `/customer-prices?customerId=${c.id}`)).rows?.[0]?.currency ?? (await get(page, `/customer-prices?customerId=${c.id}`))[0]?.currency).toBe('USD')
})

for (const phone of [false, true]) test(`${phone ? 'phone: ' : ''}no allowed list: every document offers only the billing currency`, async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 390, height: 844 })
  const p = phone ? '2' : '1'
  await signIn(page, 'aisha'); await page.goto('/#/sales/orders'); await page.getByRole('button', { name: 'New sales order' }).first().click()
  await page.getByTestId('so-customer').selectOption('c2'); expect(await codes(page.getByTestId('so-currency'))).toEqual(['AED'])
  await expect(page.getByTestId('so-allowed')).toHaveText('Allowed for this customer: AED'); await noSideScroll(page); await shot(page, `${p}5-sales-order-billing-only`, page.getByTestId('so-currency'))
  await page.goto('/#/sales/invoices'); await page.reload(); await page.getByTestId('inv-new').first().click()
  await page.getByTestId('so-customer').selectOption('c2'); expect(await codes(page.getByTestId('so-currency'))).toEqual(['AED']); await noSideScroll(page); await shot(page, `${p}6-invoice-billing-only`, page.getByTestId('so-currency'))
  await signIn(page, 'arjun'); await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('bill-new').first().click(); await page.getByRole('tab', { name: 'Expense (no PO)' }).click()
  await page.getByTestId('bill-supplier').selectOption('s4'); expect(await codes(page.getByTestId('bill-currency'))).toEqual(['AED']); await noSideScroll(page); await shot(page, `${p}7-bill-billing-only`, page.getByTestId('bill-currency'))
  await page.goto('/#/procurement/lcs'); await page.reload(); await page.getByTestId('lc-new').click(); await page.getByTestId('lcf-supplier').selectOption('s4')
  expect(await codes(page.getByTestId('lcf-cur'))).toEqual(['AED']); await noSideScroll(page); await shot(page, `${p}8-lc-billing-only`, page.getByTestId('lcf-cur'))
  await signIn(page, 'layla'); await page.goto('/#/procurement/orders'); await page.getByRole('button', { name: 'New purchase order' }).first().click()
  await page.getByTestId('po-supplier').selectOption('s4'); expect(await codes(page.getByTestId('po-currency'))).toEqual(['AED']); await noSideScroll(page); await shot(page, `${p}9-purchase-order-billing-only`, page.getByTestId('po-currency'))
})

test('phone: customer, supplier, purchase order, bill, price and letter of credit fit the screen', async ({ page }) => {
  test.setTimeout(120_000) // eight screens in one go
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla')
  for (const [side, name] of [['customers', CUST], ['suppliers', SUP]] as const) {
    await page.goto(`/#/masters/${side}/${side === 'customers' ? c.id : s.id}`)
    if (!await page.getByTestId('profile-edit').first().waitFor({ timeout: 5000 }).then(() => true, () => false)) { await page.goto(`/#/masters/${side}`); await page.getByText(name).first().click() }
    await page.getByRole('dialog').getByRole('button', { name: 'More', exact: true }).first().click(); await page.getByTestId('profile-edit').first().click(); if (side === 'customers') await page.getByTestId('party-allowed-add').selectOption('AED')
    await expect(page.getByTestId('party-allowed-full')).toBeVisible(); await noSideScroll(page); await shot(page, `10-phone-${side}`, page.getByTestId('party-allowed')); await page.goto('/#/home'); await page.reload()
  }
  await page.goto('/#/procurement/orders'); await page.getByRole('button', { name: 'New purchase order' }).first().click(); await page.getByTestId('po-supplier').selectOption(s.id)
  await expect(page.getByTestId('po-allowed')).toBeVisible(); await noSideScroll(page); await shot(page, '11-phone-purchase-order', page.getByTestId('po-currency'))
  await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('bill-new').first().click(); await page.getByRole('tab', { name: 'Expense (no PO)' }).click(); await page.getByTestId('bill-supplier').selectOption(s.id)
  await noSideScroll(page); await shot(page, '12-phone-supplier-bill', page.getByTestId('bill-currency'))
  await page.goto('/#/sales/price-lists'); await page.reload(); await page.getByTestId('cp-all').getByTestId('cp-new').click(); await page.getByTestId('cp-customer').selectOption(c.id)
  await noSideScroll(page); await shot(page, '13-phone-customer-price', page.getByTestId('cp-currency'))
  await page.goto('/#/procurement/lcs'); await page.reload(); await page.getByTestId('lc-new').click(); await page.getByTestId('lcf-supplier').selectOption(old.id)
  await noSideScroll(page); await shot(page, '14-phone-letter-of-credit', page.getByTestId('lcf-cur'))
})
