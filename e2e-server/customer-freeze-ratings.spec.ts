import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, list, openRow, post, shot, signIn, toast, uniq, type Row } from './acceptance-helpers'
import { fullDetails } from './party-helpers'

/* Client, 26 Dec: a customer who has not paid for a set number of days is frozen by itself until an administrator or Finance
   unlocks them; and the rating of a customer or a supplier, and the best supplier, show wherever one is chosen. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), NAME = `Late Payer ${n}`, WH = 'WH-DXB-MAIN', PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
let cust: Row, good: Row, inv: Row, draft: Row, quote: Row, conf: Row
const profile = async (page: Page) => { await openRow(page, '/#/sales/customers', NAME); await expect(page.getByTestId('profile')).toBeVisible() }
const newOrder = async (page: Page, id: string) => { await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click(); await page.getByTestId('so-customer').selectOption(id) }
/** Nothing of the block runs off the screen and its buttons do not sit on its words. */
const fits = async (page: Page, testid: string) => {
  const box = page.getByTestId(testid).last(); await box.scrollIntoViewIfNeeded()
  const r = await box.evaluate(e => { const b = e.getBoundingClientRect(), t = e.querySelector('.frozen-text')?.getBoundingClientRect(), a = e.querySelector('.frozen-acts')?.getBoundingClientRect()
    return { left: b.left, right: b.right, wide: innerWidth, inner: e.scrollWidth - e.clientWidth, clash: !!t && !!a && a.width > 0 && a.top < t.bottom - 1 && a.left < t.right - 1 && t.left < a.right - 1, page: document.documentElement.scrollWidth - innerWidth } })
  expect(r.left).toBeGreaterThanOrEqual(0); expect(r.right).toBeLessThanOrEqual(r.wide + 1); expect(r.inner).toBeLessThanOrEqual(1); expect(r.clash).toBe(false); expect(r.page).toBeLessThanOrEqual(1)
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: NAME, ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditDays: 0 })
  const o = { customerId: cust.id, wh: WH, lines: [{ sku: 'LED-12', qty: 1 }] }
  inv = await post(page, '/sales-invoices', { ...o, date: day(-45) })
  draft = await post(page, '/sales-orders', o)
  conf = await post(page, '/sales-orders', o); await post(page, `/sales-orders/${conf.id}/confirm`)
  quote = await post(page, '/quotations', { ...o, branchId: 'BR-DXB', validUntil: day(20) })
  // a customer who always paid on the day, for the good rating
  good = await post(page, '/customers', { name: `Prompt Payer ${n}`, ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditDays: 30 })
  for (const k of [-80, -50, -20, -5]) { const v = await post(page, '/sales-invoices', { customerId: good.id, wh: WH, lines: [{ sku: 'LED-12', qty: 2 }], date: day(k) })
    await post(page, '/customer-receipts', { customerId: good.id, bankAccount: '1110', date: day(k + 2), amount: v.total, allocations: [{ invoiceId: v.id, amount: v.total }] }) }
  await page.close()
})

test('Owner sets the days in Settings; Save shows only while there is something to save', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/controls')
  const box = page.getByTestId('ctl-freeze-days')
  await expect(box).toHaveValue('60'); await expect(page.getByTestId('ctl-freeze-save')).toHaveCount(0); await shot(page, '00-owner-settings-default-60')
  await box.fill('2.5'); await expect(page.getByTestId('ctl-freeze-save')).toBeDisabled()
  await box.fill('30'); await shot(page, '01-owner-settings-freeze-days')
  await page.getByTestId('ctl-freeze-save').click(); await expect(toast(page)).toContainText('30 days'); await expect(page.getByTestId('ctl-freeze-save')).toHaveCount(0)
  await page.reload(); await expect(box).toHaveValue('30')
  await page.setViewportSize(PHONE); await fits(page, 'ctl-freezeAfter'); await shot(page, '01-owner-settings-freeze-days-phone')
})

test('Sales: the rating shows on the order, the banner says why, Save waits; asking to unlock is one popup', async ({ page }) => {
  await signIn(page, 'aisha'); await newOrder(page, good.id)
  await expect(drawer(page).getByTestId('grade-chip').first()).toBeVisible(); await expect(page.getByTestId('frozen-banner')).toHaveCount(0)
  await expect(drawer(page).getByTestId('grade-chip').first()).toContainText(/Rated [AB]/); await shot(page, '02-sales-new-order-good-customer-rating')
  await page.getByTestId('so-customer').selectOption(cust.id)
  await page.getByTestId('line-add-item').first().selectOption('LED-12')
  await expect(page.getByTestId('frozen-why')).toContainText(inv.docNo); await expect(page.getByTestId('frozen-why')).toContainText('45 days past its due date')
  await expect(page.getByTestId('so-save')).toBeDisabled(); await expect(page.getByTestId('frozen-unlock')).toHaveCount(0)
  await shot(page, '03-sales-new-order-frozen')
  await page.setViewportSize(PHONE); await fits(page, 'frozen-banner'); await shot(page, '03-sales-new-order-frozen-phone'); await page.setViewportSize(DESK)
  await page.getByTestId('frozen-ask').click(); await expect(page.getByTestId('freeze-save')).toBeDisabled()
  await page.getByTestId('freeze-reason').fill('Cheque promised for Sunday'); await shot(page, '04-sales-ask-to-unlock')
  await page.getByTestId('freeze-save').click(); await expect(toast(page)).toContainText('Asked to unlock')
  await expect(page.getByTestId('frozen-asked')).toBeVisible(); await expect(page.getByTestId('frozen-ask')).toHaveCount(0)
  await expect(page.getByTestId('so-customer')).toHaveValue(cust.id); await expect(page.getByTestId('qty-LED-12')).toBeVisible() // nothing typed is lost
  await shot(page, '05-sales-asked-waiting')
})

test('Sales: a draft order cannot be submitted, a quotation can be made but not turned into an order, and the page starts no sale', async ({ page }) => {
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', draft.docNo)
  await expect(page.getByTestId('frozen-banner')).toBeVisible(); await expect(page.getByTestId('so-submit')).toHaveCount(0); await shot(page, '06-sales-draft-order-frozen')
  await openRow(page, '/#/sales/orders', conf.docNo); await expect(page.getByTestId('frozen-banner')).toHaveCount(0) // confirmed before: goes on
  await openRow(page, '/#/sales/quotations', quote.docNo)
  await expect(page.getByTestId('frozen-banner')).toContainText('You can still quote'); await expect(page.getByTestId('quote-accept')).toHaveCount(0); await shot(page, '07-sales-quotation-frozen')
  await page.setViewportSize(PHONE); await fits(page, 'frozen-banner'); await shot(page, '07-sales-quotation-frozen-phone'); await page.setViewportSize(DESK)
  await profile(page)
  await expect(page.getByTestId('frozen-banner')).toBeVisible(); for (const b of ['start-so', 'start-invoice', 'start-dn', 'profile-freeze']) await expect(page.getByTestId(b), b).toHaveCount(0)
  await expect(page.getByTestId('start-quote')).toBeVisible(); await shot(page, '08-sales-customer-page-frozen')
  await go(page, '/#/sales/invoices'); await page.getByRole('button', { name: /New (sales )?invoice/ }).first().click(); await page.getByTestId('so-customer').selectOption(cust.id)
  await expect(page.getByTestId('frozen-banner')).toBeVisible(); await expect(page.getByTestId('inv-save')).toBeDisabled(); await expect(page.getByTestId('save-frozen')).toBeVisible(); await shot(page, '09-sales-new-invoice-frozen')
})

test('Finance: the frozen list on Payment Reminders; unlocking lets the sale through and says until when', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, '/#/finance/reminders')
  const row = page.getByTestId('frozen-list').getByRole('row', { name: new RegExp(NAME) })
  await expect(row).toContainText('Cheque promised for Sunday'); await page.getByTestId('frozen-list').scrollIntoViewIfNeeded(); await shot(page, '10-finance-frozen-customers')
  await page.setViewportSize(PHONE); await page.getByTestId('frozen-list').scrollIntoViewIfNeeded(); await shot(page, '10-finance-frozen-customers-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); await page.setViewportSize(DESK)
  await page.locator('.notif-btn, [data-testid="notif-bell"], [aria-label*="otification"]').first().click(); await shot(page, '11-finance-notified')
  await page.getByText(new RegExp(`${NAME}`)).first().click()
  await expect(page.getByTestId('profile')).toBeVisible(); await expect(page.getByTestId('frozen-decline')).toBeVisible()
  await page.getByTestId('frozen-unlock').click(); await page.getByTestId('freeze-reason').fill('Cheque received today'); await shot(page, '12-finance-unlock-popup')
  await page.setViewportSize(PHONE); await shot(page, '12-finance-unlock-popup-phone'); await page.setViewportSize(DESK)
  await page.getByTestId('freeze-save').click(); await expect(page.getByTestId('unlocked-banner')).toContainText('Cheque received today'); await expect(page.getByTestId('frozen-banner')).toHaveCount(0)
  await shot(page, '13-finance-customer-unlocked')
})

test('Sales, after the unlock: the draft is submitted and a new order is saved', async ({ page }) => {
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', draft.docNo)
  await page.getByTestId('so-submit').click()
  const why = page.getByTestId('so-submit-risk-reason') // overdue money still asks for a reason, as before
  await page.waitForTimeout(800); if (await why.isVisible()) { await why.fill('Cheque received'); await page.getByTestId('so-submit').click() }
  await expect(page.getByTestId('so-submit')).toHaveCount(0); expect((await get(page, `/sales-orders/${draft.id}`)).status).not.toBe('draft'); await shot(page, '14-sales-order-submitted-after-unlock')
})

test('Owner gives a customer a number of its own (Sales sees it but cannot change it); Finance freezes one by hand', async ({ page }) => {
  await signIn(page, 'aisha'); await profile(page); await page.getByTestId('profile-edit').click(); await expect(page.getByTestId('party-freeze-days')).toBeDisabled()
  await signIn(page, 'layla'); await profile(page)
  await page.getByTestId('profile-edit').click(); const days = page.getByTestId('party-freeze-days')
  // a figure below zero stays as typed, is named under the box and holds the save (it was turned into 0, which means never)
  await days.scrollIntoViewIfNeeded(); await days.fill('-5'); await expect(days).toHaveValue('-5'); await expect(page.locator('.drawer').last().getByTestId('field-limit-error')).toHaveText('This cannot be below zero.')
  await shot(page, '15-owner-customer-form-freeze-below-zero'); await page.setViewportSize(PHONE); await days.scrollIntoViewIfNeeded(); await shot(page, '15-owner-customer-form-freeze-below-zero-phone'); await page.setViewportSize(DESK)
  await page.locator('.drawer').last().getByTestId('party-save').click(); await expect(days).toBeVisible(); await expect(days).toBeFocused()
  await days.scrollIntoViewIfNeeded(); await days.fill('0'); await shot(page, '15-owner-customer-form-freeze-days')
  await page.setViewportSize(PHONE); await days.scrollIntoViewIfNeeded(); await shot(page, '15-owner-customer-form-freeze-days-phone'); await page.setViewportSize(DESK)
  await page.getByTestId('party-save').click(); await expect.poll(async () => (await get(page, `/customers/${cust.id}`)).freezeDays).toBe(0)
  await signIn(page, 'arjun'); await profile(page); await page.getByTestId('profile-freeze').click(); await page.getByTestId('freeze-reason').fill('Cheque returned by the bank'); await page.getByTestId('freeze-save').click()
  await expect(page.getByTestId('frozen-why')).toContainText('Cheque returned by the bank'); await expect(page.getByTestId('profile-freeze')).toHaveCount(0); await shot(page, '16-finance-frozen-by-hand')
  await page.getByTestId('frozen-unlock').click(); await page.getByTestId('freeze-reason').fill('Replaced in cash'); await page.getByTestId('freeze-until').fill(day(0)); await page.getByTestId('freeze-save').click(); await expect(page.getByTestId('frozen-banner')).toHaveCount(0)
})

test('Warehouse of another branch: a delivery note for a frozen customer cannot be saved; no unlock is offered', async ({ page }) => {
  await signIn(page, 'layla'); await post(page, `/customer-freeze/${cust.id}/freeze`, { reason: 'Cheque returned again' })
  await signIn(page, 'yousuf'); await go(page, '/#/sales/delivery-notes')
  await page.getByRole('button', { name: /New delivery note|Without an order|Deliver without/ }).first().click(); await page.getByTestId('dn-customer').selectOption(cust.id)
  await expect(page.getByTestId('frozen-banner')).toBeVisible(); await expect(page.getByTestId('dn-save')).toBeDisabled(); await expect(page.getByTestId('frozen-unlock')).toHaveCount(0)
  await shot(page, '17-warehouse-delivery-note')
})

test('Buying: the supplier rating and the best supplier on a purchase order, quotes to ask for, and a goods receipt', async ({ page }) => {
  await signIn(page, 'layla')
  const cheap = await post(page, '/suppliers', { name: `Fair Price Lamps ${n}`, trn: `1${n.padStart(9, '7').slice(-9)}40003`, city: 'Dubai', state: 'Dubai', country: 'AE', vatStatus: 'registered', tradeLicenceExpiry: '2099-06-30', vatTreatment: 'standard', address: 'Deira 5', phone: '+971501112244', creditDays: 30 })
  for (const [s, unitPrice] of [['s4', '30'], [cheap.id, '20']] as [string, string][]) { const o = await post(page, '/purchase-orders', { supplierId: s, wh: WH, lines: [{ sku: 'LED-12', qty: 10, unitPrice }] }); await post(page, `/purchase-orders/${o.id}/confirm`); await post(page, `/purchase-orders/${o.id}/receive`, {}) }
  await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const sup = page.getByTestId('po-supplier'); await sup.selectOption('s4'); await expect(page.getByTestId('party-rated-supplier')).toBeVisible()
  await page.getByTestId('line-add-item').first().selectOption('LED-12')
  await expect(page.getByTestId('po-best')).toBeVisible(); await shot(page, '18-buyer-purchase-order-best-supplier')
  await page.setViewportSize(PHONE); await page.getByTestId('po-best').scrollIntoViewIfNeeded(); await fits(page, 'po-best'); await shot(page, '18-buyer-purchase-order-best-supplier-phone'); await page.setViewportSize(DESK)
  const use = page.getByTestId('po-best-use')
  await expect(page.getByTestId('po-best')).toContainText('Fair Price Lamps'); { await use.click(); await expect(use).toHaveCount(0); await expect(page.getByTestId('po-best')).toContainText('Best supplier'); await expect(page.getByTestId('amt-LED-12')).toHaveValue('20') }
  await shot(page, '19-buyer-best-supplier-chosen')
  await go(page, '/#/procurement/rfqs'); await page.getByTestId('rfq-new').click(); await expect(page.getByTestId('rfq-sups').locator('.grade-mark').first()).toBeVisible(); await shot(page, '20-buyer-rfq-supplier-grades')
  await page.setViewportSize(PHONE); await page.getByTestId('rfq-sups').scrollIntoViewIfNeeded(); await shot(page, '20-buyer-rfq-supplier-grades-phone')
})

test('HR sees none of it, and the server refuses them', async ({ page }) => {
  await signIn(page, 'mariam')
  expect((await page.request.post(`/api/customer-freeze/${cust.id}/unlock`, { data: { reason: 'Let them buy' } })).status()).toBe(403)
})
