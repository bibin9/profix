import { test, expect, type Locator, type Page } from '@playwright/test'

/* 25 Dec: a customer's allowed currencies, through the screens and as each role that meets them. The list is picked on the
   customer; quotations, orders, invoices and deals then offer only those, starting with the billing currency; a document
   made before the list keeps its own; and the currency picked, AED included, is the one saved.
   Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026', T = String(Date.now() % 100000).padStart(5, '0'), SHOTS = process.env.SHOTS_DIR
const NAME = `Rhein Lighting ${T}`, OLD = `Thames Fittings ${T}`, POP = `Seine Decor ${T}`
type Row = Record<string, any>
const shot = async (page: Page, name: string, at?: Locator) => { if (!SHOTS) return; if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies(); await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const get = async <R = Row[],>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<R>
const send = async (page: Page, method: 'POST' | 'PUT', path: string, data: object) => { const r = await page.request.fetch('/api' + path, { method, data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const dr = (page: Page) => page.locator('.drawer').last()
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const codes = (sel: Locator) => sel.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))
const addItem = (page: Page, sku: string) => page.getByTestId('line-add-item').first().selectOption(sku)
const openCustomer = async (page: Page, name: string) => { await page.goto('/#/masters/customers'); await page.getByRole('row', { name: new RegExp(name) }).first().click() }

/** Lists name the customer by id or by name. */
const isC = (x: Row) => x.customerId === c.id || x.customerName === NAME

test.describe.configure({ mode: 'serial' })
let c: Row, old: Row, oldQuote: Row
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  for (const [currency, rate] of [['EUR', '4'], ['USD', '3.6725'], ['GBP', '4.7']]) await send(page, 'PUT', '/fx-rates', { currency, date: today(), rate })
  const city = async (name: string, parent: string) => (await send(page, 'POST', '/lists/city', { name, parent })).code as string
  const de = await city('Hamburg', 'DE'), gb = await city('London', 'GB'); await send(page, 'POST', '/lists/country', { name: 'France', code: 'FR' }); await city('Paris', 'FR')
  const base = { vatStatus: 'outside', vatTreatment: 'zero', phoneCode: '+49', phone: '3012345678', contact: 'Anna Weber', email: 'anna@buyer.example', address: 'Hafenstrasse 1', creditDays: 30 }
  c = await send(page, 'POST', '/customers', { ...base, name: NAME, country: 'DE', city: de, currency: 'EUR' })
  old = await send(page, 'POST', '/customers', { ...base, name: OLD, country: 'GB', city: gb, currency: 'EUR', allowedCurrencies: ['GBP'] })
  oldQuote = await send(page, 'POST', '/quotations', { customerId: old.id, branchId: 'BR-AUH', wh: 'WH-AUH-MUS', date: today(), validDays: 30, draft: true, lines: [{ sku: 'LED-12', qty: '5', unitPrice: '47' }], fx: { currency: 'GBP', rate: '4.7' } })
  await send(page, 'PUT', `/customers/${old.id}`, { ...old, allowedCurrencies: ['USD'] })
  await page.close()
})

test('sales: allowed currencies are picked on the customer; the billing currency joins and stays; saved and shown', async ({ page }) => {
  await signIn(page, 'aisha'); await openCustomer(page, NAME)
  await expect(page.getByTestId('party-allowed-view')).toHaveText('EUR')
  await page.getByRole('button', { name: 'Edit details' }).click()
  const box = dr(page).getByTestId('party-allowed'), add = page.getByTestId('party-allowed-add')
  await expect(page.getByTestId('party-allowed-list')).toHaveText(/^EUR\s*billing$/)
  await shot(page, '01-sales-customer-billing-only', box)
  await add.selectOption('USD')
  await expect(page.getByTestId('party-allowed-list')).toHaveText(/EURbilling\s*USD/)
  await expect(page.getByTestId('party-allowed-remove-EUR')).toHaveCount(0)
  expect(await codes(add)).not.toContain('USD'); expect(await codes(add)).toContain('AED')
  await add.selectOption('GBP'); await page.getByTestId('party-allowed-remove-GBP').click()
  await expect(page.getByTestId('party-allowed-GBP')).toHaveCount(0)
  await shot(page, '02-sales-customer-eur-usd', box)
  await page.getByTestId('party-save').click(); await okToast(page, 'Saved')
  expect((await get<Row>(page, `/customers/${c.id}`)).allowedCurrencies).toEqual(['EUR', 'USD'])
  await openCustomer(page, NAME)
  await expect(page.getByTestId('party-allowed-view')).toHaveText('EUR, USD')
  await shot(page, '03-sales-customer-panel')
})

for (const [doc, hash, open, cust, cur] of [['quotation', 'sales/quotations', 'quote-new', 'qn-customer', 'qn-currency'], ['order', 'sales/orders', '', 'so-customer', 'so-currency'], ['invoice', 'sales/invoices', 'inv-new', 'so-customer', 'so-currency'], ['deal', 'crm/pipeline', 'new-deal', 'deal-customer', 'deal-currency']] as const)
  test(`sales: a new ${doc} offers only the allowed currencies, starts in the billing one and is saved in the one picked`, async ({ page }) => {
    await signIn(page, 'aisha'); await page.goto(`/#/${hash}`)
    if (open) await page.getByTestId(open).first().click(); else await page.getByRole('button', { name: 'New sales order' }).first().click()
    const sel = page.getByTestId(cur)
    if (doc === 'quotation' && await page.getByTestId('qn-mode-direct').count()) await page.getByTestId('qn-mode-direct').click()
    // another customer, with no list: the billing currency only (26 Dec)
    await page.getByTestId(cust).selectOption('c2'); expect(await codes(sel)).toEqual(['AED'])
    await page.getByTestId(cust).selectOption(c.id)
    await expect(sel).toHaveValue('EUR'); expect(await codes(sel)).toEqual(['EUR', 'USD'])
    await expect(page.getByTestId(`${cur.split('-')[0]}-allowed`)).toHaveText('Allowed for this customer: EUR, USD')
    await sel.selectOption('USD')
    if (doc === 'order' || doc === 'invoice') await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
    if (doc === 'deal') await page.getByTestId('deal-title').fill(`Showroom ${T}`)
    await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('2')
    await shot(page, `04-sales-${doc}-only-allowed`, sel)
    await page.getByTestId({ quotation: 'qn-save', order: 'so-save', invoice: 'inv-save', deal: 'deal-save' }[doc]).click()
    await expect(page.locator('.toast').last()).not.toHaveClass(/err/); await expect(page.locator('.toast').last()).toContainText(/QT-|SO-|INV-|DEAL-/)
    await shot(page, `05-sales-${doc}-saved-in-usd`)
    const list = await get(page, { quotation: '/quotations', order: '/sales-orders', invoice: '/sales-invoices', deal: '/deals' }[doc])
    const mine = list.filter(isC); expect(mine).toHaveLength(1)
    const one = doc === 'deal' ? mine[0] : await get<Row>(page, `${{ quotation: '/quotations', order: '/sales-orders', invoice: '/sales-invoices' }[doc]}/${mine[0].id}`)
    expect(one.currency).toBe('USD')
  })

test('sales: a quotation made before the list keeps GBP when it is changed; a new one cannot be in GBP', async ({ page }) => {
  await signIn(page, 'aisha'); await page.goto('/#/sales/quotations'); await page.getByRole('row', { name: new RegExp(oldQuote.docNo) }).first().click()
  await page.getByTestId('quote-edit').click()
  await expect(page.getByTestId('qn-currency')).toHaveValue('GBP'); expect((await codes(page.getByTestId('qn-currency'))).sort()).toEqual(['EUR', 'GBP', 'USD'])
  await page.getByTestId('qty-LED-12').fill('7')
  await shot(page, '06-sales-older-quotation-keeps-gbp', page.getByTestId('qn-currency'))
  await page.getByTestId('qn-save-changes').click(); await okToast(page, 'changed')
  expect((await get<Row>(page, `/quotations/${oldQuote.id}`)).currency).toBe('GBP')
  const r = await page.request.post('/api/quotations', { data: { customerId: old.id, branchId: 'BR-DXB', date: today(), validDays: 30, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '47' }], fx: { currency: 'GBP', rate: '4.7' } } })
  expect(r.status()).toBe(409); expect(await r.text()).toContain('Allowed currencies: EUR, USD')
})

test('owner: AED on the list is offered, and a quotation and an enquiry\'s quotation picked in AED are saved in AED', async ({ page }) => {
  await signIn(page, 'layla'); await openCustomer(page, NAME); await page.getByRole('button', { name: 'Edit details' }).click()
  await page.getByTestId('party-allowed-add').selectOption('AED'); await page.getByTestId('party-save').click(); await okToast(page, 'Saved')
  const enq = await send(page, 'POST', '/enquiries', { customerId: c.id, source: 'Email', subject: `Spots ${T}`, owner: 'Layla', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '3', unitPrice: '20' }] })
  await page.goto('/#/sales/quotations'); await page.reload(); await page.getByTestId('quote-new').click(); await page.getByTestId('qn-mode-direct').click()
  await page.getByTestId('qn-customer').selectOption(c.id); const sel = page.getByTestId('qn-currency')
  expect((await codes(sel)).sort()).toEqual(['AED', 'EUR', 'USD'])
  await sel.selectOption('AED'); await addItem(page, 'LED-12'); await shot(page, '07-owner-quotation-in-aed', sel)
  await page.getByTestId('qn-save').click(); await expect(page.locator('.toast').last()).toContainText(/QT-/)
  const newest = async () => (await get(page, '/quotations')).filter(isC).sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0]
  expect((await get<Row>(page, `/quotations/${(await newest()).id}`)).currency ?? 'AED').toBe('AED')
  await page.goto('/#/sales/invoices'); await expect(page.getByTestId('inv-new')).toBeVisible(); await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click(); await page.getByTestId('qn-mode-enquiry').click(); await page.getByTestId('qn-enq-customer').selectOption(enq.customerId); await page.getByTestId('qn-enquiry').selectOption(enq.id)
  await expect(sel).toHaveValue('EUR'); await sel.selectOption('USD'); await shot(page, '08-owner-quotation-from-enquiry', sel)
  await page.getByTestId('qn-save').click(); await expect(page.locator('.toast').last()).toContainText(/QT-/)
  expect((await get<Row>(page, `/quotations/${(await newest()).id}`)).currency).toBe('USD')
})

test('sales: a new customer from the order popup, with a list; the order keeps what was typed and offers only that list', async ({ page }) => {
  await signIn(page, 'aisha'); await page.goto('/#/sales/orders'); await page.getByRole('button', { name: 'New sales order' }).first().click()
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN'); await page.getByTestId('so-lpo').fill('LPO-77'); await page.getByTestId('so-customer').selectOption('__new__')
  await dr(page).getByTestId('party-name').fill(POP); if (await page.getByTestId('quick-more').count()) await page.getByTestId('quick-more').click()
  await dr(page).getByTestId('party-country').selectOption('FR'); await dr(page).getByTestId('party-phone').fill('142685300')
  await dr(page).getByTestId('party-city').selectOption({ label: 'Paris' })
  await dr(page).getByTestId('party-address').fill('Rue de Rivoli 5')
  await dr(page).getByTestId('party-contact').fill('Test Contact'); await dr(page).getByTestId('party-email').fill('contact@customer.example')
  await expect(dr(page).getByTestId('party-currency')).toHaveValue('EUR')
  await dr(page).getByTestId('party-allowed-add').selectOption('USD'); await shot(page, '09-sales-new-customer-popup', dr(page).getByTestId('party-allowed'))
  await dr(page).getByTestId('party-save').click(); await expect(page.locator('.toast').last()).toContainText('New customer created')
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(POP); await expect(page.getByTestId('so-lpo')).toHaveValue('LPO-77')
  await expect(page.getByTestId('so-currency')).toHaveValue('EUR'); expect(await codes(page.getByTestId('so-currency'))).toEqual(['EUR', 'USD'])
  await shot(page, '10-sales-order-after-popup')
})

test('finance: a USD invoice of a customer since limited to EUR is still received in USD', async ({ page }) => {
  await signIn(page, 'layla'); const cur = await get<Row>(page, `/customers/${c.id}`)
  await send(page, 'PUT', `/customers/${c.id}`, { ...cur, allowedCurrencies: ['EUR'] })
  await signIn(page, 'arjun'); const inv = (await get(page, '/sales-invoices')).find(isC)!
  await page.goto('/#/sales/invoices'); await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().click()
  await page.getByTestId('fx-box').scrollIntoViewIfNeeded(); await shot(page, '11-finance-receive-usd', page.getByTestId('fx-settle'))
  await page.getByTestId('fx-settle').click(); await okToast(page, 'Received USD')
})

test('the storekeeper cannot change the list; Arabic and the phone show it in full', async ({ page }) => {
  await signIn(page, 'yousuf'); expect((await page.request.put(`/api/customers/${c.id}`, { data: { name: NAME, allowedCurrencies: [], version: 1 } })).status()).toBe(403)
  await signIn(page, 'aisha', 'ar'); await openCustomer(page, OLD); await dr(page).getByTestId('profile-edit').click()
  const box = dr(page).getByTestId('party-allowed'); await expect(box).toContainText('العملات المسموح بها'); await shot(page, '12-arabic-customer', box)
  await signIn(page, 'aisha'); await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/#/sales/quotations'); await page.getByTestId('quote-new').click()
  if (await page.getByTestId('qn-mode-direct').count()) await page.getByTestId('qn-mode-direct').click()
  await page.getByTestId('qn-customer').selectOption(old.id); await expect(page.getByTestId('qn-allowed')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, '13-phone-quotation', page.getByTestId('qn-currency'))
})
