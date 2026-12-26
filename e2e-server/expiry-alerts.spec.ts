import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, list, post, shot, signIn, toast, uniq, type Row } from './acceptance-helpers'

/* 26 Dec: every expiry date is required on the forms and popups that ask for it, and alerted ahead of the day to the role
   that can act on it. Each step is on the screen, as that role. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const trn = (k: number) => `1${n.padStart(9, '6').slice(-9)}${String(k).padStart(5, '0')}`
const fillCompany = async (page: Page, name: string, k: number) => {
  const d = drawer(page)
  await d.getByTestId('party-name').fill(name); await d.getByTestId('party-phone').fill('501112255'); await d.getByTestId('party-contact').fill('Rana Aziz'); await d.getByTestId('party-email').fill('rana@marina.example')
  await d.getByTestId('party-state').selectOption('Dubai'); await d.getByTestId('party-city').selectOption('Dubai'); await d.getByTestId('party-address').fill('Marina Walk 3'); await d.getByTestId('party-trn').fill(trn(k))
}
const assist = async (page: Page) => { await go(page, '/#/reports/assist'); await expect(page.getByTestId('sa-loading')).toHaveCount(0); await expect(page.getByTestId('sa-refresh')).toBeVisible() }
let sku = '', quote: Row, po: Row

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  const r = await page.request.put('/api/settings/batches', { data: { batchTracking: true } }); expect(r.status()).toBe(200)
  sku = (await post(page, '/items', { sku: `EXP-${n}`, brand: 'Generic', name: `Sealant ${n}`, uom: 'PCS', salePrice: '18', stdCost: '9', batchTracked: true, hasExpiry: true })).sku
  const shj = 'WH-SHJ'
  const put = (wh: string, batchNo: string, expiryDate: string) => post(page, '/adjustments', { wh, reason: 'found', lines: [{ sku, qty: 10, unitCost: '9', batches: [{ batchNo, qty: 10, expiryDate }] }] })
  await put('WH-DXB-MAIN', `D-${n}`, day(-2)); await put(shj, `S-${n}`, day(12))
  await post(page, '/suppliers', { name: `Lapsing Supplies ${n}`, city: 'Dubai', state: 'Dubai', country: 'AE', vatStatus: 'registered', trn: trn(90), address: 'Deira 5', phone: '501112244', tradeLicenceExpiry: day(-3) })
  await post(page, '/customers', { name: `Renewal Due ${n}`, contact: 'Sami', email: 's@due.example', city: 'Dubai', state: 'Dubai', country: 'AE', vatStatus: 'registered', trn: trn(91), address: 'Deira 6', phone: '501112245', tradeLicenceExpiry: day(20) })
  quote = await post(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(0), validDays: 2, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '60' }] })
  po = await post(page, '/purchase-orders', { supplierId: 's4', wh: shj, lines: [{ sku, qty: 20, unitPrice: '9' }] }); await post(page, `/purchase-orders/${po.id}/confirm`)
  await page.close()
})

test('Sales: a new customer company is not saved without its trade licence expiry; a person is not asked for one', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/crm/customers'); await page.getByRole('button', { name: /New customer/ }).first().click()
  await fillCompany(page, `Marina Fitout ${n}`, 1)
  const d = drawer(page), exp = d.getByTestId('party-licence-expiry')
  await d.getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Trade licence expiry'); await expect(exp).toHaveClass(/input-bad/); await exp.scrollIntoViewIfNeeded()
  await shot(page, '01-sales-customer-refused-without-licence-expiry')
  await exp.fill(day(15)); await expect(d.getByTestId('party-licence-expiry-note')).toContainText('expires in 15 days'); await shot(page, '02-sales-customer-warned-15-days')
  await d.getByTestId('party-save').click(); await expect(d.getByTestId('party-save')).toHaveCount(0)
  expect((await list(page, `/customers?q=${encodeURIComponent(`Marina Fitout ${n}`)}`))[0]!.tradeLicenceExpiry).toBe(day(15))
  await page.getByRole('button', { name: /New customer/ }).first().click(); await drawer(page).getByTestId('party-type-individual').click()
  await expect(drawer(page).getByTestId('party-licence-expiry')).toHaveCount(0); await shot(page, '03-sales-individual-not-asked')
})

test('Sales: "+ New customer" on a quotation asks for it in the popup, keeps the quotation and picks the customer', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/quotations'); await page.getByRole('button', { name: /New quotation/ }).first().click()
  await page.getByTestId('line-add-item').first().selectOption('LED-12')
  await page.getByTestId('so-customer').or(page.getByTestId('qn-customer')).first().selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last(); await expect(pop.getByTestId('party-licence-expiry')).toBeVisible()
  await fillCompany(page, `Popup Trading ${n}`, 2); await pop.getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Trade licence expiry'); await expect(pop).toBeVisible(); await shot(page, '04-sales-popup-asks-licence-expiry')
  await pop.getByTestId('party-licence-expiry').fill(day(300)); await pop.getByTestId('party-save').click(); await expect(pop).toHaveCount(0)
  await expect(page.getByTestId('so-customer').or(page.getByTestId('qn-customer')).first().locator('option:checked')).toContainText(`Popup Trading ${n}`)
  await expect(drawer(page)).toContainText('LED-12'); await shot(page, '05-sales-popup-customer-picked')
})

test('Owner: a supplier needs it too; a supplier abroad does not', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/procurement/suppliers'); await page.getByRole('button', { name: /New supplier/ }).first().click()
  await fillCompany(page, `Gulf Supplies ${n}`, 3); await drawer(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Trade licence expiry'); await drawer(page).getByTestId('party-licence-expiry').scrollIntoViewIfNeeded(); await shot(page, '06-owner-supplier-refused')
  await drawer(page).getByTestId('party-country').selectOption('SA'); await expect(drawer(page).getByTestId('party-licence-expiry').locator('xpath=ancestor::label[1]')).not.toContainText('*')
})

test('HR: an employee needs the three dates; a document not issued yet is ticked, listed as Date missing and filled in from the list', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, '/#/hr/employees'); await page.getByTestId('emp-new').click()
  const f = page.getByTestId('emp-form')
  await f.getByTestId('emp-name').fill(`Nadia Joiner ${n}`.replace(/\d/g, x => 'abcdefghij'[Number(x)]!)); await f.getByTestId('emp-basic').fill('4000'); await f.getByTestId('emp-pay-method').selectOption('cash')
  await f.getByTestId('emp-save').click(); await expect(f.getByTestId('emp-docs-missing')).toContainText('Visa, Emirates ID, Passport')
  await f.getByTestId('emp-docs-missing').scrollIntoViewIfNeeded(); await shot(page, '07-hr-employee-refused')
  await f.getByTestId('emp-visa-type').selectOption('National'); await expect(f.getByTestId('emp-docs-missing')).not.toContainText('Visa'); await f.getByTestId('emp-visa-type').selectOption('Employment')
  await f.getByTestId('emp-passport-expiry').fill(day(900)); await f.getByTestId('emp-docs-later').check(); await shot(page, '08-hr-documents-not-issued-yet')
  await f.getByTestId('emp-save').click(); await expect(f).toHaveCount(0)
  await expect(page.getByTestId('emp-doc-missing-Visa')).toContainText('Date missing'); await expect(page.getByTestId('emp-doc-missing-Emirates-ID')).toBeVisible(); await expect(page.getByTestId('emp-doc-missing-Passport')).toHaveCount(0)
  await shot(page, '09-hr-employee-date-missing')
  const e = (await list(page, '/employees')).find(x => x.missingDocs.length)!
  await go(page, '/#/hr/documents'); await expect(page.getByTestId('doc-list')).toContainText('Date missing'); await shot(page, '10-hr-documents-list-date-missing')
  await page.getByTestId(`doc-renew-${e.empNo}-Visa`).click(); await expect(page.getByTestId('doc-renew-save')).toHaveCount(0)
  await page.getByTestId('doc-renew-expiry').fill(day(700)); await shot(page, '11-hr-add-visa-date'); await page.getByTestId('doc-renew-save').click(); await expect(toast(page)).toContainText('saved')
  await expect(page.getByTestId(`doc-renew-${e.empNo}-Visa`)).toHaveCount(0); await expect(page.getByTestId(`doc-renew-${e.empNo}-Emirates-ID`)).toHaveText('Add date')
})

test('HR: the bell and Smart alerts show staff documents only, and open Visas & Documents', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, '/#/hr/employees'); await page.locator('.notif-btn').click()
  await expect(page.locator('.notif-head')).toBeVisible(); await expect(page.getByRole('button', { name: /staff document/ })).toBeVisible(); await shot(page, '12-hr-bell')
  await page.getByRole('button', { name: /staff document/ }).click(); await expect(page.getByTestId('sa-staffDocs')).toBeVisible(); await expect(page.getByTestId('sa-missingExpiry')).toBeVisible()
  for (const id of ['licenceExpiry', 'batchExpiry', 'quoteExpiry', 'lcExpiry']) await expect(page.getByTestId(`sa-${id}`), id).toHaveCount(0)
  await shot(page, '13-hr-smart-alerts'); await page.getByTestId('sa-row-staffDocs').first().click(); await expect(page.getByTestId('doc-list')).toBeVisible()
})

test('Sharjah warehouse: only its own batch is alerted; a receipt says the batch expiry is missing', async ({ page }) => {
  await signIn(page, 'yousuf'); await assist(page)
  await expect(page.getByTestId('sa-batchExpiry')).toContainText(`S-${n}`); await expect(page.getByTestId('sa-batchExpiry')).not.toContainText(`D-${n}`)
  await expect(page.getByTestId('sa-staffDocs')).toHaveCount(0); await shot(page, '14-sharjah-warehouse-batch-alert')
  await go(page, `/#/procurement/orders`); await page.getByRole('row', { name: new RegExp(po.docNo) }).first().locator('td').first().click()
  await page.getByTestId(`po-batch-${sku}`).fill(`N-${n}`); await expect(page.getByTestId(`po-exp-missing-${sku}`)).toContainText('Enter the expiry date'); await page.getByTestId(`po-exp-${sku}`).scrollIntoViewIfNeeded(); await shot(page, '15-warehouse-receipt-expiry-missing')
  await page.getByTestId(`po-receive-${sku}`).fill('5'); await page.getByTestId(`po-exp-${sku}`).fill(day(25)); await expect(page.getByTestId(`po-exp-missing-${sku}`)).toHaveCount(0)
})

test('Finance: a letter of credit is not opened without its expiry, and is alerted 14 days ahead', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/procurement/lcs'); await page.getByTestId('lc-new').click()
  await page.getByTestId('lcf-supplier').selectOption('s4'); await page.getByTestId('lcf-ref').fill(`LC/${n}`); await page.getByTestId('lcf-amount').fill('10000')
  await page.getByTestId('lcf-ship').fill(day(5)); await page.getByTestId('lcf-expiry').fill(''); await expect(page.getByTestId('lcf-save')).toBeDisabled(); await shot(page, '16-finance-lc-needs-expiry')
  await page.getByTestId('lcf-expiry').fill(day(10)); const rate = page.getByTestId('lcf-rate'); if (await rate.isVisible()) await rate.fill('3.6725')
  await page.getByTestId('lcf-save').click(); await expect(page.getByTestId('lc-form')).toHaveCount(0)
  await assist(page); await expect(page.getByTestId('sa-lcExpiry')).toContainText('expiring within 14 days'); await page.getByTestId('sa-lcExpiry').scrollIntoViewIfNeeded(); await shot(page, '17-finance-lc-alert')
  await page.getByTestId('sa-row-lcExpiry').first().click(); await expect(page.getByTestId('lc-new')).toBeVisible()
})

test('Sales: licences and quotations ending are alerted; a line opens the quotation and the customer', async ({ page }) => {
  await signIn(page, 'aisha'); await assist(page)
  await expect(page.getByTestId('sa-quoteExpiry')).toContainText(quote.docNo); await expect(page.getByTestId('sa-licenceExpiry')).toContainText(`Renewal Due ${n}`); await expect(page.getByTestId('sa-lcExpiry')).toHaveCount(0); await expect(page.getByTestId('sa-staffDocs')).toHaveCount(0)
  await shot(page, '18-sales-expiry-alerts')
  await page.getByTestId('sa-row-quoteExpiry').filter({ hasText: quote.docNo }).click(); await expect(drawer(page)).toContainText(quote.docNo); await shot(page, '19-sales-quotation-from-alert')
  await assist(page); await page.getByTestId('sa-row-licenceExpiry').filter({ hasText: `Renewal Due ${n}` }).click(); await expect(drawer(page)).toContainText(`Renewal Due ${n}`)
})

test('Owner: every kind in one place, and the days are a setting; on a phone and in Arabic too', async ({ page }) => {
  await signIn(page, 'layla'); await assist(page); await page.getByTestId('sa-area-expiry').click()
  for (const id of ['licenceExpiry', 'staffDocs', 'batchExpiry', 'quoteExpiry', 'lcExpiry', 'missingExpiry']) await expect(page.getByTestId(`sa-${id}`), id).toBeVisible()
  await expect(page.getByTestId('sa-licenceExpiry')).toContainText('expired'); await shot(page, '20-owner-all-expiry-alerts')
  await go(page, '/#/settings/assist'); const days = page.getByTestId('as-licenceExpiry-days'); await days.fill('10'); await page.getByTestId('as-missingExpiry').scrollIntoViewIfNeeded(); await shot(page, '21-owner-alert-settings')
  await page.getByTestId('as-save').click(); await expect(page.getByTestId('as-msg')).toContainText('saved')
  await assist(page); await expect(page.getByTestId('sa-licenceExpiry')).not.toContainText(`Renewal Due ${n}`); await expect(page.getByTestId('sa-licenceExpiry')).toContainText(`Lapsing Supplies ${n}`)
  await page.setViewportSize({ width: 390, height: 844 }); await page.getByTestId('sa-area-expiry').click(); await shot(page, '22-owner-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect((await get(page, '/settings/alerts')).settings.licenceExpiry.days).toBe(10)
  await page.setViewportSize({ width: 1440, height: 900 }); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await go(page, '/#/hr/employees'); await page.getByTestId('emp-new').click(); const f = page.getByTestId('emp-form')
  for (const w of ['انتهاء التأشيرة', 'انتهاء الهوية الإماراتية', 'بعض المستندات لم تصدر بعد']) await expect(f).toContainText(w)
  await page.getByTestId('emp-visa').scrollIntoViewIfNeeded(); await shot(page, '23-owner-employee-form-arabic')
})
