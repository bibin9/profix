import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BR-105 (20 Dec): Edit on a posted invoice (called Amend until 27 Dec). The Owner saves an invoice and submits it. the Owner sees Edit at the top (Finance not, as the goods went out with it and Finance cannot deliver),
   gives the reason, the same form opens filled, the price is changed and saved: the invoice keeps its number and date,
   the total and the customer's balance change by the difference only, and History shows the amend with its reason.
   Sales sees no Edit. Process Setup can let only the Owner amend receipts: then Finance sees neither Edit nor Delete on them. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts'))
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const openInvoice = async (page: Page, no: string) => {
  await page.goto('/#/sales/invoices'); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  // every branch the user works in (a document lands in the branch its store belongs to)
  if (await b.isVisible().catch(() => false)) {
    const values = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    await b.selectOption(values.includes('all') ? 'all' : { label: 'Dubai' })
  }
  const f = page.getByPlaceholder(/Filter this list|Search|Filter/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}
let inv: Row

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('the Owner saves an invoice and submits it', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices'); await ready(page)
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN') // Dubai, where Sales (Aisha) works
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('2')
  await page.getByTestId('inv-save').click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  const d = ((await get(page, '/posting-drafts?status=submitted')).drafts as Row[]).find(x => x.docType === 'invoice')!
  inv = await get(page, `/sales-invoices/${d.submittedDocId}`)
  expect(inv.docNo).toMatch(/^INV-/)
})

test('Sales sees no Edit on a posted invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await openInvoice(page, inv.docNo)
  await expect(page.getByTestId('posted-amend')).toHaveCount(0)
})

test('Finance cannot edit it: its goods went out with it and Finance cannot deliver; no Edit, and the reason is said', async ({ page }) => {
  await signIn(page, 'arjun')
  await openInvoice(page, inv.docNo)
  await expect(page.getByTestId('posted-delete')).toHaveCount(0) // the delivery made with it comes first
  await expect(page.getByTestId('posted-amend')).toHaveCount(0)
  await expect(page.getByTestId('posted-edit-why')).toContainText('your role cannot deliver goods')
  await shot(page, 'amend-00-finance-delivered-invoice-no-amend')
})

test('the Owner amends the price: same number and date, the total changes, History has the reason', async ({ page }) => {
  await signIn(page, 'layla')
  await openInvoice(page, inv.docNo)
  await expect(page.getByTestId('posted-amend')).toBeVisible()
  await shot(page, 'amend-01-amend-at-the-top')
  await page.getByTestId('posted-amend').click()
  await expect(page.getByTestId('posted-amend-go')).toBeDisabled()
  await page.getByTestId('posted-amend-reason').fill('The price agreed was lower')
  await shot(page, 'amend-02-reason')
  await page.getByTestId('posted-amend-go').click()
  // the same form, filled with what was posted
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('2')
  // the form settles (prices are looked up as it opens) before the price is changed
  await page.waitForLoadState('networkidle')
  await page.getByTestId('amt-LED-12').fill('30')
  await page.getByTestId('amt-LED-12').blur()
  await expect(page.getByTestId('amt-LED-12')).toHaveValue('30')
  await shot(page, 'amend-03-form-filled')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(inv.docNo)
  const now = ((await get(page, '/sales-invoices')) as unknown as Row[]).find(x => x.docNo === inv.docNo)!
  expect(now.id).not.toBe(inv.id)
  expect(now.date ?? now.docDate).toBe(inv.date ?? inv.docDate)
  expect(Number(now.total)).toBeLessThan(Number(inv.total))
  await openInvoice(page, inv.docNo)
  await shot(page, 'amend-04-amended-invoice')
  const h = await get(page, `/history/sales_invoice/${now.id}`)
  expect(JSON.stringify(h)).toContain('The price agreed was lower')
})

test('Process Setup: only the Owner may amend or delete invoices, then receipts; Finance then sees neither', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/process'); await ready(page)
  await page.getByTestId('ps-flow-sales').click()
  const chip = page.getByTestId('ps-posted-invoice')
  await expect(chip).toHaveAttribute('data-value', 'owner_finance')
  await chip.click()
  await expect(chip).toHaveAttribute('data-value', 'owner')
  await shot(page, 'amend-05-process-setup-owner-only')
  await page.getByTestId('ps-save').click()
  await page.getByTestId('ps-publish').click()
  await page.getByTestId('ps-publish-note').fill('Only the Owner amends posted invoices')
  await page.getByTestId('ps-publish-save').click()
  await expect(toast(page)).toContainText(/publish/i)
  // a receipt Finance enters through Save and Submit: Amend shows for Finance by default; only the Owner after the switch on receipts
  const day = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
  const due = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c1', wh: 'WH-DXB-MAIN', date: day, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] } })).json() as Row
  await signIn(page, 'arjun')
  const r = await page.request.post('/api/posting-drafts', { data: { docType: 'receipt', path: '/customer-receipts', payload: { customerId: 'c1', date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), bankAccount: '1110', amount: '25', branchId: 'BR-DXB', allocations: [{ invoiceId: due.id, amount: '25' }] }, form: {}, summary: { party: 'Gulf Spark', amount: '25', date: null, text: '' } } })
  expect(r.status(), await r.text()).toBe(200)
  const sr = await page.request.post(`/api/posting-drafts/${(await r.json()).draft.id}/submit`, { data: {} })
  expect(sr.status(), await sr.text()).toBe(200)
  const sub = await sr.json() as Row
  expect(sub.docNo, JSON.stringify(sub)).toMatch(/^RCT-/)
  const chk = await get(page, `/posted-amend/customer_receipt/${sub.docId}`)
  expect(chk.available, JSON.stringify(chk)).toBe(true)
  await signIn(page, 'layla')
  await page.goto('/#/settings/process'); await ready(page)
  await page.getByTestId('ps-flow-sales').click()
  await page.getByTestId('ps-posted-payment').click()
  await page.getByTestId('ps-save').click()
  await page.getByTestId('ps-publish').click()
  await page.getByTestId('ps-publish-note').fill('Only the Owner amends posted receipts')
  await page.getByTestId('ps-publish-save').click()
  await expect(toast(page)).toContainText(/publish/i)
  await signIn(page, 'arjun')
  expect((await page.request.get(`/api/posted-amend/customer_receipt/${sub.docId}`)).status()).toBe(403)
  await page.goto('/#/finance/receipts'); await page.reload(); await ready(page)
  await page.getByRole('row', { name: new RegExp(sub.docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(sub.docNo)
  await expect(page.getByTestId('posted-amend')).toHaveCount(0)
  await expect(page.getByTestId('posted-delete')).toHaveCount(0)
  await shot(page, 'amend-06-finance-receipt-owner-only')
})
