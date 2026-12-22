import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* UAT 21 Dec ("after save please be on the same screen for submit button"), replacing the 17 Dec list landing: once
   saved, a transaction stays open as the saved document, in place of its form, with its next step (Submit on a draft)
   right there. Started from another document (Record supplier bill on a PO), the form closes back onto that document,
   whose next step has moved on. These tests run as a new user would: without the older tests' setting that keeps the saved document open. */
// written before Save then Submit (BR-104 stage 3): Save and Submit in one step, as before; no other saved settings
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.submitDrafts', value: '1' }] }] } })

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
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const press = async (page: Page, key: string) => { await expect(async () => { if (!await page.locator('.drawer').count()) await page.keyboard.press(key); await expect(drawer(page)).toBeVisible({ timeout: 1500 }) }).toPass({ timeout: 15_000 }) }
/** The saved document is open in place of its form: one panel, its number in the title, the address unchanged, and its
 *  next step (when it has one) on the screen. */
const onDocument = async (page: Page, hash: RegExp, toastText: RegExp, next?: string) => {
  await expect(toast(page)).toContainText(toastText)
  const no = (await toast(page).innerText()).match(/[A-Z]+-\d{4}-\d{5}/)?.[0] ?? ''
  await expect(page.locator('.drawer')).toHaveCount(1)
  if (no) await expect(drawer(page).locator('h2')).toContainText(no)
  await expect(page).toHaveURL(hash)
  if (next) await expect(drawer(page).getByTestId(next)).toBeVisible()
  return no
}
test('Finance: a journal posted with F7 stays on the posted journal', async ({ page }) => {
  await signIn(page, 'arjun')
  await press(page, 'F7')
  await page.getByTestId('jv-memo').fill(`List landing ${Date.now() % 100000}`)
  await page.getByRole('combobox', { name: 'Account line 1' }).selectOption('6100')
  await page.getByTestId('jv-dr-0').fill('25')
  await page.getByRole('combobox', { name: 'Account line 2' }).selectOption('1110')
  await page.getByTestId('jv-cr-1').fill('25')
  if (await page.getByTestId('jv-branch').count()) await page.getByTestId('jv-branch').selectOption({ label: 'Dubai' })
  await page.getByTestId('jv-save').click()
  await onDocument(page, /#\//, /Journal .+ posted/)
  await shot(page, 'stay-01-journal-saved')
})

test('Owner: a purchase bill with items (F9) stays on the saved bill', async ({ page }) => {
  await signIn(page, 'layla')
  await press(page, 'F9')
  await page.getByTestId('bill-mode-items').click()
  await page.getByTestId('bill-items-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('line-add-item').selectOption('LED-12')
  const ref = `LL-${Date.now() % 100000}`
  await page.getByTestId('bill-ref').fill(ref)
  await page.getByTestId('bill-save').click()
  await onDocument(page, /#\//, /Bill .+ recorded/)
  await expect(drawer(page)).toContainText(ref)
  await shot(page, 'stay-02-bill-saved')
})

test('Sales: a sales invoice from its list stays on the saved invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('inv-save').click()
  const no = await onDocument(page, /#\/sales\/invoices/, /Sales invoice INV-\d{4}-\d{5} raised/)
  expect((await api<Row[]>(page, 'GET', '/sales-invoices')).some(i => i.docNo === no)).toBe(true)
  await shot(page, 'stay-03-invoice-saved')
})

test('Sales: a sales order from its list stays on the saved order', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('so-save').click()
  const no = await onDocument(page, /#\/sales\/orders/, /Sales order SO-\S+/)
  expect((await api<Row[]>(page, 'GET', '/sales-orders')).some(o => o.docNo === no)).toBe(true)
  await shot(page, 'stay-04-so-saved')
})

test('Owner: a purchase order from its list stays on the saved order', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await addItem(page, 'SWT-1G')
  await page.getByTestId('qty-SWT-1G').fill('5')
  await page.getByTestId('po-issue').click()
  // the stock check may ask first: issue it anyway
  const anyway = page.getByTestId('buy-confirm-issue')
  await anyway.waitFor({ timeout: 3000 }).then(() => anyway.click(), () => {})
  await onDocument(page, /#\/procurement\/orders/, /Purchase order/)
  await shot(page, 'stay-05-po-saved')
})

test('Owner: Record supplier bill from a received PO goes back to that PO, where the bill step is done', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'TUB-T8', qty: '3', unitPrice: '11' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'po', id: po.id }))}#/procurement/orders`)
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 })
  await drawer(page).getByTestId('drawer-next').getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  await drawer(page).getByTestId('drawer-next').getByTestId('po-bill').click()
  await drawer(page).getByTestId('bill-ref').fill(`FROMPO-${Date.now() % 100000}`)
  await drawer(page).getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .* recorded/)
  // the bill form closed onto the order it was started from (as before 17 Dec), which no longer offers to record a bill
  await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(drawer(page)).toContainText(po.docNo)
  await expect(drawer(page).getByTestId('po-bill')).toHaveCount(0)
  await shot(page, 'stay-06-bill-from-po-back-on-po')
})

test('Sales: a quotation saved from its list stays open as a Draft with Submit; Submit then offers Mark as sent', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await addItem(page, 'LED-12')
  await page.getByTestId('qn-save').click()
  await onDocument(page, /#\/sales\/quotations/, /Quotation QT-\S+ saved as a draft/, 'quote-submit')
  await expect(drawer(page)).toContainText('Draft')
  await shot(page, 'stay-07-quotation-draft-submit')
  await page.getByTestId('quote-submit').click()
  await expect(drawer(page)).toContainText('Ready to send')
  await expect(drawer(page).getByTestId('quote-mark-sent')).toBeVisible()
  await expect(drawer(page).getByTestId('quote-submit')).toHaveCount(0)
  await shot(page, 'stay-08-quotation-submitted-mark-sent')
})

test('Sales: an enquiry saved from its list stays open as a Draft with Submit', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/enquiries')
  await page.getByRole('button', { name: /New enquiry/ }).first().click()
  await page.getByTestId('enq-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await page.getByTestId('enq-subject').fill(`Stay on document ${Date.now() % 100000}`)
  await addItem(page, 'LED-12')
  await page.getByTestId('enq-save').click()
  await onDocument(page, /#\/sales\/enquiries/, /Enquiry ENQ-\S+ saved as a draft/, 'enq-submit')
  await shot(page, 'stay-09-enquiry-draft-submit')
})

test('Finance: a customer receipt and a supplier payment stay open as the saved document', async ({ page }) => {
  await signIn(page, 'arjun')
  const inv = await api(page, 'POST', '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1' }] })
  await page.goto('/#/finance/receipts')
  await page.getByTestId('rcpt-new').click()
  await page.getByTestId('rcpt-customer').selectOption('c2')
  await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  await page.getByTestId('rcpt-save').click()
  await onDocument(page, /#\/finance\/receipts/, /Receipt \S+ recorded/)
  await shot(page, 'stay-10-receipt-saved')
  await page.keyboard.press('Escape')
  await page.goto('/#/finance/supplier-payments')
  await page.getByTestId('pay-new').click()
  await page.getByTestId('pay-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('pay-amount').fill('10')
  { const od = page.getByTestId('pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await page.getByTestId('pay-save').click()
  await onDocument(page, /#\/finance\/supplier-payments/, /Supplier payment \S+ recorded/)
  await shot(page, 'stay-11-supplier-payment-saved')
})
