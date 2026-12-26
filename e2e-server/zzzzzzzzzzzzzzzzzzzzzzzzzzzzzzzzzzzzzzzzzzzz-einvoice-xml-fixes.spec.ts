import { test, expect, type Page, type BrowserContext, devices } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { forgetBranches } from './branch-memory'

/* Report step 3A, PR 1 (21 Dec): the PINT AE XML fixed before anything is sent, and a check of the XML itself.
   - One invoice with a 5% line, a zero-rated line, an exempt line and an out-of-scope line is Ready, and its XML has one
     VAT breakdown for each (before, the first line's category stood for the whole invoice).
   - A USD invoice's XML is in USD, with its VAT in AED too; a credit note names the invoice's date.
   - The customer's Emirate field (Sharjah, though the city is Dubai), address lines and stored Peppol ID are used; a
     malformed Peppol ID is shown with its fix.
   - Finance sees it on Finance › E-Invoicing and on the invoice; Sales, Warehouse and HR get no XML.
   - iPhone and Android sizes (Chromium with each phone's size and touch) and Arabic. Nothing is sent anywhere. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const post = async <T = { id: string; docNo: string }>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const put = async (page: Page, path: string, data: object) => { const r = await page.request.put('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200) }
type Doc = { kind: string; id: string; no: string; ready: boolean; endpoint: string; issues: { field: string; fix: string }[] }
const docs = async (page: Page) => (await (await page.request.get('/api/einvoicing')).json()).docs as Doc[]
const openEinv = async (page: Page) => { await page.goto('/#/finance/einvoicing'); await settle(page); await expect(page.getByTestId('einv-docs')).toBeVisible() }
const openDoc = async (page: Page, no: string) => {
  await page.getByTestId('einv-docs').getByRole('row', { name: new RegExp(no) }).first().click()
  await expect(page.locator('main')).toContainText(`${no} ·`)
  // the check under the list, in view for the screenshot
  await page.locator('[data-testid="einv-doc-ready"], [data-testid="einv-issues"]').first().scrollIntoViewIfNeeded()
}
const download = async (page: Page) => { const dl = page.waitForEvent('download'); await page.getByTestId('einv-xml').click(); return readFileSync((await (await dl).path())!, 'utf8') }

// the tests build on the setup's documents, so they run in order and stop at the first failure
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

// read back from the server in each test, so a retry in a fresh worker finds the same records
const run = Date.now().toString().slice(-9)
const trn = (n: number) => `1${run}${n}0003`.slice(0, 15)
const names = { good: `Coral Bay Electricals ${run}`, bad: `Seaview Lighting ${run}` }

let mixed = '', usd = '', crn = '', bad = ''
test('setup (Owner and Finance, by API): two customers, a mixed-rate invoice, a USD invoice, a credit note', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = (k: string) => `EIX-${k}-${run}`
  for (const k of ['A', 'B', 'C', 'D']) await post(page, '/items', { brand: 'Generic', sku: sku(k), name: `E-invoice check item ${k}`, uom: 'PCS', salePrice: '40', reorderLevel: '1' })
  const po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: ['A', 'B', 'C', 'D'].map(k => ({ sku: sku(k), qty: 30, unitPrice: 10 })) })
  await post(page, `/purchase-orders/${po.id}/confirm`, {}); await post(page, `/purchase-orders/${po.id}/receive`, {})
  const good = await post(page, '/customers', { name: names.good, allowedCurrencies: ['USD'], trn: trn(1), city: 'Dubai', state: 'Sharjah', country: 'AE', vatTreatment: 'standard', address: 'Shop 4, Al Wahda Street', address2: 'Block B', area: 'Al Nahda 2', peppolId: '0235:1555555555' })
  const badC = await post(page, '/customers', { name: names.bad, trn: trn(2), city: 'Dubai', state: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Unit 7, Al Quoz 3', peppolId: 'abc def' })
  const m = await post(page, '/sales-invoices', { customerId: good.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: sku('A'), qty: 2 }, { sku: sku('B'), qty: 3, taxCode: 'ZR' }, { sku: sku('C'), qty: 1, taxCode: 'EX' }, { sku: sku('D'), qty: 1, taxCode: 'OS' }] })
  const u = await post(page, '/sales-invoices', { customerId: good.id, wh: 'WH-DXB-MAIN', lines: [{ sku: sku('A'), qty: 3 }], fx: { currency: 'USD', rate: '3.6725' } })
  const b = await post(page, '/sales-invoices', { customerId: badC.id, wh: 'WH-DXB-MAIN', lines: [{ sku: sku('B'), qty: 1 }] })
  mixed = m.docNo; usd = u.docNo; bad = b.docNo
  await signIn(page, 'arjun')
  await put(page, '/einvoicing/settings', { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' })
  await post(page, `/sales-invoices/${m.id}/credit-note`, { reason: 'One panel returned', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })
  crn = (await docs(page)).find(d => d.kind === 'credit-note' && d.issues.every(i => !/Buyer/.test(i.field)) && d.ready)?.no ?? ''
  expect(mixed && usd && bad).toBeTruthy()
})

test('Finance: the mixed-rate invoice is Ready, and its XML has one VAT breakdown for each category, with reasons', async ({ page }) => {
  await signIn(page, 'arjun')
  const d = (await docs(page)).find(x => x.no === mixed)!
  expect(d.ready, JSON.stringify(d.issues)).toBe(true)
  await openEinv(page)
  await openDoc(page, d.no)
  await expect(page.getByTestId('einv-doc-ready')).toBeVisible()
  await expect(page.getByTestId('einv-docs').getByRole('row', { name: new RegExp(d.no) }).first()).toContainText('0235:1555555555')
  await shot(page, 'einv-01-mixed-rate-ready')
  const xml = await download(page)
  const cats = [...xml.matchAll(/<cac:TaxCategory><cbc:ID>([A-Z]+)<\/cbc:ID>/g)].map(x => x[1]).sort()
  expect(cats).toEqual(['E', 'O', 'S', 'Z'])
  expect(xml).toContain('<cbc:TaxExemptionReason>Exempt from VAT</cbc:TaxExemptionReason>')
  expect(xml).toContain('<cbc:TaxExemptionReason>Not subject to VAT</cbc:TaxExemptionReason>')
  // the customer's own address, Emirate field and stored Peppol ID
  expect(xml).toContain('<cbc:StreetName>Shop 4, Al Wahda Street</cbc:StreetName>')
  expect(xml).toContain('<cbc:AdditionalStreetName>Block B, Al Nahda 2</cbc:AdditionalStreetName>')
  expect(xml).toMatch(/<cbc:CityName>Dubai<\/cbc:CityName>\s*<cbc:CountrySubentity>SHJ<\/cbc:CountrySubentity>/)
  expect(xml).toContain('<cbc:EndpointID schemeID="0235">1555555555</cbc:EndpointID>')
  const r = await page.request.get(`/api/einvoicing/invoice/${d.id}/xml`)
  expect(r.headers()['x-pint-ae-check']).toBe('passed')
})

test('Finance: the USD invoice is written in USD with its VAT in AED too; the credit note names the invoice date', async ({ page }) => {
  await signIn(page, 'arjun')
  const all = await docs(page)
  const u = all.find(x => x.no === usd)!
  expect(u.ready, JSON.stringify(u.issues)).toBe(true)
  await openEinv(page)
  await openDoc(page, usd)
  await expect(page.getByTestId('einv-doc-ready')).toBeVisible()
  const xml = await download(page)
  expect(xml).toContain('<cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode>')
  expect(xml).toMatch(/<cac:TaxTotal>\s*<cbc:TaxAmount currencyID="AED">[\d.]+<\/cbc:TaxAmount>\s*<\/cac:TaxTotal>/)
  expect(xml).toMatch(/<cbc:PayableAmount currencyID="USD">/)
  await shot(page, 'einv-02-usd-invoice-ready')
  const c = all.find(x => x.kind === 'credit-note' && x.ready && x.endpoint === '0235:1555555555')
  expect(c, 'the credit note on the mixed-rate invoice').toBeTruthy()
  await openDoc(page, c!.no)
  await expect(page.getByTestId('einv-doc-ready')).toBeVisible()
  const cx = await download(page)
  expect(cx).toMatch(/<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-[\d-]+<\/cbc:ID><cbc:IssueDate>\d{4}-\d{2}-\d{2}<\/cbc:IssueDate>/)
  await shot(page, 'einv-03-credit-note-ready')
  void crn
})

test('Finance: a malformed Peppol ID on the customer is shown with its fix; the Customers tab shows the Emirate field and stored ID', async ({ page }) => {
  await signIn(page, 'arjun')
  await openEinv(page)
  await openDoc(page, bad)
  await expect(page.getByTestId('einv-issues')).toContainText('BT-49 Buyer electronic address')
  await expect(page.getByTestId('einv-issues')).toContainText('correct the Peppol ID')
  await shot(page, 'einv-04-bad-peppol-id')
  await page.getByTestId('einv-tab-customers').click()
  const row = page.getByTestId('einv-customers').getByRole('row', { name: new RegExp(names.good) }).first()
  await expect(row).toContainText('SHJ'); await expect(row).toContainText('0235:1555555555'); await expect(row).toContainText('Ready')
  await shot(page, 'einv-05-customers-emirate-peppol')
})

test('Finance: the invoice\'s own panel shows the check as Ready, with no Send button', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices'); await settle(page)
  await page.getByRole('cell', { name: mixed, exact: true }).first().click()
  await expect(page.locator('.drawer').last()).toContainText(mixed)
  await expect(page.getByTestId('einv-panel')).toBeVisible()
  await expect(page.locator('.drawer').last().getByTestId('einv-send')).toHaveCount(0)
  await page.getByTestId('einv-panel').scrollIntoViewIfNeeded()
  await shot(page, 'einv-06-invoice-panel')
})

for (const who of ['aisha', 'yousuf', 'mariam']) test(`${who} gets no e-invoicing and no XML`, async ({ page }) => {
  await signIn(page, 'arjun')
  const id = (await docs(page)).find(x => x.no === mixed)!.id
  await signIn(page, who)
  expect((await page.request.get('/api/einvoicing')).status()).toBe(403)
  expect((await page.request.get(`/api/einvoicing/invoice/${id}/xml`)).status()).toBe(403)
  await page.goto('/#/finance/einvoicing'); await settle(page)
  await expect(page.getByTestId('einv-docs')).toHaveCount(0)
  await shot(page, `einv-07-${who}-no-access`)
})

const phone = async (browser: import('@playwright/test').Browser, dev: typeof IPHONE, name: string) => {
  const ctx: BrowserContext = await browser.newContext({ ...dev, timezoneId: 'Asia/Dubai', baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'arjun')
  await openEinv(page)
  await openDoc(page, bad)
  await expect(page.getByTestId('einv-issues')).toContainText('BT-49')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(wide, 'the page is no wider than the phone').toBeLessThanOrEqual(1)
  await page.getByTestId('einv-issues').scrollIntoViewIfNeeded()
  await shot(page, `einv-08-${name}`)
  await ctx.close()
}
test('iPhone size: the documents and a problem with its fix fit the screen', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the documents and a problem with its fix fit the screen', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: E-Invoicing reads right to left, and the mixed-rate invoice is still Ready', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill('arjun@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openEinv(page)
  await openDoc(page, mixed)
  await expect(page.getByTestId('einv-doc-ready')).toBeVisible()
  await shot(page, 'einv-09-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
