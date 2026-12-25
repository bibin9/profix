import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { drawer, get, go, list, post, shot, signIn, toast, uniq, type Row } from './acceptance-helpers'

/* Combined regression of the 25 Dec release: one sale that meets all of its changes at once. An enquiry from a campaign, for a
   customer limited to some currencies, goes to a quotation, an order, a delivery and an invoice, which Finance then sends as an
   e-invoice on the test connection. Each step is taken or looked at by its own role. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), WH = 'WH-DXB-MAIN', NAME = `Corniche Hotels ${n}`, CAMPAIGN = `Winter lighting ${n}`, SUBJECT = `Lobby lighting ${n}`
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const put = async (page: Page, path: string, data: object) => { const r = await page.request.put('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const codes = (page: Page, id: string) => page.getByTestId(id).locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value).filter(v => v !== '__new__'))
const mine = async (page: Page, path: string) => (await list(page, path)).find(x => x.customerId === cust.id || x.customerName === NAME)!
let cust: Row, order: Row, inv: Row

test('Owner: a customer limited to AED and USD', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [currency, rate] of [['USD', '3.6725'], ['EUR', '4']]) await put(page, '/fx-rates', { currency, date: today, rate })
  cust = await post(page, '/customers', { name: NAME, trn: `1${n.padStart(9, '4').slice(-9)}10003`, city: 'Dubai', state: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Corniche Road 5', phone: '+971501112233', creditDays: 30, creditLimit: '100000', allowedCurrencies: ['USD'] })
  expect((await get(page, `/customers/${cust.id}`)).allowedCurrencies).toEqual(['AED', 'USD'])
})

test('Sales: the enquiry keeps its campaign, and its quotation offers only the allowed currencies', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/crm/campaigns'); await page.getByTestId('cmp-new').click()
  await page.getByTestId('cmp-name').fill(CAMPAIGN); await page.getByTestId('cmp-channel').selectOption('Email'); await page.getByTestId('cmp-budget').fill('500'); await page.getByTestId('cmp-message').fill('Offer'); await page.getByTestId('cmp-save').click()
  await expect(toast(page)).toContainText('Campaign created')
  await go(page, '/#/sales/enquiries'); await page.getByRole('button', { name: /New enquiry/ }).first().click()
  await page.getByTestId('enq-customer').selectOption(cust.id); await page.getByTestId('enq-subject').fill(SUBJECT); await page.getByTestId('enq-campaign').selectOption({ label: CAMPAIGN })
  await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('4'); await page.getByTestId('enq-save').click(); await page.getByTestId('enq-submit').click(); await expect(page.getByTestId('enq-submit')).toHaveCount(0)
  await page.getByTestId('enq-quote').click(); await expect(page.getByTestId('qn-currency')).toHaveValue('AED')
  expect((await codes(page, 'qn-currency')).sort()).toEqual(['AED', 'USD'])
  await page.getByTestId('qn-currency').scrollIntoViewIfNeeded(); await shot(page, 'R25-01-sales-quotation-from-campaign-enquiry')
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByTestId('quote-submit')).toBeVisible(); await expect(page.getByTestId('enq-quote')).toHaveCount(0)
  expect((await list(page, '/enquiries')).find(x => x.subject === SUBJECT)!.campaignId).toBeTruthy()
  await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-submit')).toHaveCount(0)
  const q = await mine(page, '/quotations')
  await post(page, `/quotations/${q.id}/sent`, { via: 'email', to: 'x@y.example', note: '' }); await post(page, `/quotations/${q.id}/convert`, { acceptedBy: 'Purchasing', wh: WH, customerRef: 'LPO 25' })
  order = await mine(page, '/sales-orders')
  const bad = await page.request.post('/api/sales-invoices', { data: { customerId: cust.id, wh: WH, lines: [{ sku: 'LED-12', qty: 1 }], fx: { currency: 'EUR', rate: '4' } } })
  expect(bad.status()).toBe(409); expect(await bad.text()).toContain('Allowed currencies: AED, USD')
})

test('the goods are delivered and invoiced, then Finance sends it as an e-invoice (test)', async ({ page }) => {
  await signIn(page, 'layla')
  if (order.status === 'draft') await post(page, `/sales-orders/${order.id}/confirm`)
  await post(page, `/sales-orders/${order.id}/deliver`); await post(page, `/sales-orders/${order.id}/invoice`); inv = await mine(page, '/sales-invoices')
  await signIn(page, 'arjun')
  await go(page, '/#/sales/invoices'); await expect(page.getByTestId(`einv-list-${inv.docNo}`)).toHaveCount(0)
  await put(page, '/einvoicing/settings', { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' })
  await go(page, '/#/finance/einvoicing'); await page.getByTestId('einv-tab-setup').click(); await page.getByTestId('einv-key').fill('sk_test_release_25dec_9X1b'); await page.getByTestId('einv-key-save').click()
  await page.getByTestId('einv-test').click(); await expect(page.getByTestId('einv-test-result')).toContainText('Passed'); await page.getByTestId('einv-sending-on').click(); await expect(page.getByTestId('einv-sending')).toContainText('Sending is on')
  await go(page, '/#/sales/invoices'); await page.getByRole('cell', { name: inv.docNo, exact: true }).first().click()
  const p = drawer(page).getByTestId('einv-panel'); await p.scrollIntoViewIfNeeded(); await shot(page, 'R25-02-finance-invoice-ready-to-send')
  await p.getByTestId('einv-send-btn').click(); await expect(p.getByTestId('einv-send-status')).toContainText('Sent'); await expect(p.getByTestId('einv-send-btn')).toHaveCount(0); await expect(p.getByTestId('einv-send-check')).toBeVisible(); await p.scrollIntoViewIfNeeded(); await shot(page, 'R25-03-finance-invoice-sent')
})

for (const who of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) test(`${who}: the invoice list has the new wording, and the e-invoice status for Finance and the Owner only`, async ({ page }) => {
  await signIn(page, who); await page.goto('/#/sales/invoices'); await page.waitForTimeout(1200); await shot(page, `R25-04-${who}-invoices`)
  if (who === 'yousuf' || who === 'mariam') { expect((await page.request.get('/api/einvoicing')).status()).toBe(403); return }
  await go(page, '/#/sales/invoices')
  // the status is Finance's: Sales sees the list without the column
  if (who === 'aisha') { await expect(page.getByRole('cell', { name: inv.docNo, exact: true }).first()).toBeVisible(); await expect(page.getByTestId(`einv-list-${inv.docNo}`)).toHaveCount(0) }
  else await expect(page.getByTestId(`einv-list-${inv.docNo}`)).toContainText('Sent')
  await expect(page.locator('main')).toContainText('the goods leave at once if you may deliver')
  await expect(page.locator('main')).not.toContainText('demo scope')
  await page.getByRole('cell', { name: inv.docNo, exact: true }).first().click(); await expect(drawer(page)).toContainText(inv.docNo)
  await expect(drawer(page).getByTestId('einv-send-btn')).toHaveCount(0)
  await expect(drawer(page).getByRole('button', { name: /WhatsApp/ }).first()).toBeVisible(); await shot(page, `R25-05-${who}-invoice`)
})
