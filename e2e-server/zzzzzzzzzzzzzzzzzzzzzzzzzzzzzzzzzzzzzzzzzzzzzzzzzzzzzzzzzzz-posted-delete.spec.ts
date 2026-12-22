import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* BR-105 (20 Dec): Delete on a posted document, Owner and Finance only, with a reason. On an invoice with a receipt made
   from it there is no Delete button, and the note names the receipt. Finance deletes the receipt, then the delivery,
   then the invoice: each popup says what goes back and asks for the reason; stock and the customer's balance read as
   before, and Settings › Deleted documents lists them. Sales sees no Delete button on a posted invoice. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const call = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const onHand = async (page: Page, sku: string, wh: string) => Number(((await (await page.request.get('/api/stock')).json()) as Row[]).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const open = async (page: Page, url: string, no: string) => {
  await page.goto(url); await page.reload(); await ready(page)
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
const del = async (page: Page, reason: string, name: string) => {
  await page.getByTestId('posted-delete').click()
  await expect(page.getByTestId('posted-delete-dialog')).toBeVisible()
  await expect(page.getByTestId('posted-delete-yes')).toBeDisabled() // no reason yet
  await page.getByTestId('posted-delete-reason').fill(reason)
  await shot(page, name)
  await page.getByTestId('posted-delete-yes').click()
  await expect(toast(page)).toContainText(/deleted\. Its stock and ledger entries are reversed/)
}
let inv: Row, rct: Row, s0 = 0

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup: the Owner invoices 2 with delivery; Finance receives part', async ({ page }) => {
  await signIn(page, 'layla')
  s0 = await onHand(page, 'LED-12', 'WH-DXB-MAIN')
  inv = await call(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', date: today(), deliver: true, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '45' }] })
  expect(inv.delivery?.docNo).toBeTruthy()
  await signIn(page, 'arjun')
  rct = await call(page, '/customer-receipts', { customerId: 'c1', date: today(), bankAccount: '1110', amount: '10', allocations: [{ invoiceId: inv.id, amount: '10' }] })
})

test('Sales: a posted invoice shows no Delete button', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, '/#/sales/invoices', inv.docNo)
  await expect(page.getByTestId('posted-delete')).toHaveCount(0)
  await expect(page.getByTestId('rec-delete')).toHaveCount(0)
  await shot(page, 'pdel-01-sales-no-delete')
})

test('Finance: the invoice names the receipt and delivery made from it; deletes the receipt, the delivery, then the invoice', async ({ page }) => {
  await signIn(page, 'arjun')
  await open(page, '/#/sales/invoices', inv.docNo)
  await expect(page.getByTestId('posted-delete')).toHaveCount(0)
  await expect(page.getByTestId('posted-delete-why')).toContainText(rct.docNo)
  await shot(page, 'pdel-02-finance-invoice-blocked-names-receipt')
  // the receipt: open it from Receipts
  await open(page, '/#/finance/receipts', rct.docNo)
  await del(page, 'Entered against the wrong invoice', 'pdel-03-receipt-delete-popup')
  // the delivery
  await open(page, '/#/sales/delivery-notes', inv.delivery.docNo)
  await del(page, 'Invoice raised in error', 'pdel-04-delivery-delete-popup')
  expect(await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(s0)
  // the invoice: now Delete shows, and the popup says the customer owes less
  await open(page, '/#/sales/invoices', inv.docNo)
  await page.getByTestId('posted-delete').click()
  await expect(page.getByTestId('posted-delete-impact')).toContainText(/owes AED .* less/)
  await page.getByTestId('posted-delete-keep').click()
  await del(page, 'Invoice raised in error', 'pdel-05-invoice-delete-popup')
  await expect((await page.request.get(`/api/sales-invoices/${inv.id}`)).status()).toBe(404)
  // Settings › Deleted documents (the Owner's settings)
  await signIn(page, 'layla')
  await page.goto('/#/settings/deleted'); await ready(page)
  await expect(page.getByTestId('deleted-docs')).toContainText('Invoice raised in error')
  await shot(page, 'pdel-06-deleted-documents')
})
