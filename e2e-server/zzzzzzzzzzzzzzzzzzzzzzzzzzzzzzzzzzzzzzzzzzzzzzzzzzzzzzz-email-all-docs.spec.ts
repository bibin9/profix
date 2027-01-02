import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { startSmtpSink } from '../server/tests/smtp-sink'

/* BR-108 (20 Dec, client: "wherever WhatsApp is, there should be an email option too", with the PDF attached, from a PC
   too): Email on the sales order, delivery note, credit note and purchase order, sent from PROfixs through the company's
   mail account with the PDF attached and copies (Cc) when wanted; the popup lists who it was emailed to before. Each
   role sends what it sees; others are refused. A stand-in mail server receives the mail. The mail account is switched
   off again at the end. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const post = async (page: Page, path: string, data: object, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const openDoc = async (page: Page, list: string, docNo: string) => {
  await page.goto(list); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const b = page.getByRole('combobox', { name: 'Branch' })
  if (await b.locator('option', { hasText: 'Dubai' }).count()) await b.selectOption({ label: 'Dubai' })
  const f = page.getByPlaceholder(/Filter this list|Search/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(docNo)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
const SMTP = 4129
/** A long header goes on to the next line: back to one line. */
const unfold = (s: string) => s.replace(/\r?\n[ \t]+/g, ' ')
let sink: Awaited<ReturnType<typeof startSmtpSink>>
let so: Row, dn: Row, cn: Row, po: Row

test.describe.configure({ mode: 'serial' })
test.beforeAll(async () => { sink = await startSmtpSink(SMTP) })
test.afterAll(async () => { await sink?.close() })
test.beforeEach(() => forgetBranches())

test('setup (owner): the mail account on, and an order delivered, a credit note and a purchase order in Dubai', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/settings/mail', { enabled: true, host: '127.0.0.1', port: SMTP, secure: false, username: 'sales@marwacoast.example', password: 'app-password-1',
    fromName: 'Marwa Coast Trading', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: '' }, 'put')
  const s = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 3 }] })
  so = s.so ?? s
  await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  dn = (await post(page, `/sales-orders/${so.id}/deliver`, { date: String(so.date ?? so.docDate ?? '').slice(0, 10) || undefined })).delivery
  const inv = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 2 }] })
  cn = (await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).creditNote
  po = await post(page, '/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '20' }] })
})

test('sales emails the sales order with its PDF and a copy; the popup then lists it as emailed before', async ({ page }) => {
  await signIn(page, 'aisha')
  await openDoc(page, '/#/sales/orders', so.docNo)
  await drawer(page).getByTestId('so-email').click()
  await expect(page.getByTestId('email-subject')).toHaveValue(`Sales order ${so.docNo}`)
  await expect(page.getByTestId('email-from')).toContainText('sales@marwacoast.example')
  await page.getByTestId('email-to').fill('buyer@gulfspark.example')
  await page.getByTestId('email-cc').fill('not an address')
  await expect(page.getByTestId('email-send-direct')).toBeDisabled()
  await page.getByTestId('email-cc').fill('manager@gulfspark.example')
  await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
  await shot(page, 'em-01-sales-order-email-popup')
  const n0 = sink.mails.length
  await page.getByTestId('email-send-direct').click()
  await expect(page.getByTestId('email-sent-direct')).toContainText('buyer@gulfspark.example')
  expect(sink.mails.length).toBe(n0 + 1)
  const m = sink.mails.at(-1)!
  expect(m.to.sort()).toEqual(['buyer@gulfspark.example', 'manager@gulfspark.example'])
  expect(m.data).toContain('Cc: manager@gulfspark.example')
  expect(unfold(m.data)).toMatch(new RegExp(`filename=.?${so.docNo} - [^"]+\\.pdf`))
  expect(m.data).toContain('Content-Type: application/pdf')
  await page.getByTestId('email-done').click()
  await drawer(page).getByTestId('so-email').click()
  await page.getByTestId('email-history').locator('summary').click()
  await expect(page.getByTestId('email-history-0')).toContainText('buyer@gulfspark.example (Cc manager@gulfspark.example)')
  await shot(page, 'em-02-sales-order-emailed-before')
})

test('owner emails the delivery note; finance the credit note and the purchase order', async ({ page }) => {
  await signIn(page, 'layla')
  await openDoc(page, '/#/sales/delivery-notes', dn.docNo)
  await drawer(page).getByTestId('dn-email').click()
  await expect(page.getByTestId('email-to')).toHaveValue(/@/)
  await page.getByTestId('email-to').fill('stores@gulfspark.example')
  await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('email-send-direct').click()
  await expect(page.getByTestId('email-sent-direct')).toContainText('stores@gulfspark.example')
  expect(unfold(sink.mails.at(-1)!.data)).toMatch(new RegExp(`filename=.?${dn.docNo} - [^"]+\\.pdf`))
  await shot(page, 'em-03-delivery-note-emailed')

  await signIn(page, 'arjun')
  await openDoc(page, '/#/sales/returns', cn.docNo)
  await drawer(page).getByTestId('srn-email').click()
  await expect(page.getByTestId('email-subject')).toHaveValue(`Credit note ${cn.docNo}`)
  await page.getByTestId('email-to').fill('accounts@gulfspark.example')
  await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('email-send-direct').click()
  await expect(page.getByTestId('email-sent-direct')).toContainText('accounts@gulfspark.example')
  expect(unfold(sink.mails.at(-1)!.data)).toMatch(new RegExp(`filename=.?${cn.docNo} - [^"]+\\.pdf`))
  await shot(page, 'em-04-credit-note-emailed')

  await openDoc(page, '/#/procurement/orders', po.docNo)
  await drawer(page).getByTestId('po-email').click()
  await expect(page.getByTestId('email-subject')).toHaveValue(`Purchase order ${po.docNo}`)
  await page.getByTestId('email-to').fill('orders@supplier.example')
  await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('email-send-direct').click()
  await expect(page.getByTestId('email-sent-direct')).toContainText('orders@supplier.example')
  expect(unfold(sink.mails.at(-1)!.data)).toMatch(new RegExp(`filename=.?${po.docNo} - [^"]+\\.pdf`))
  await shot(page, 'em-05-purchase-order-emailed')
})

test('sales on a phone: the email popup fits; HR and the Sharjah storekeeper cannot email these documents', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await openDoc(page, '/#/sales/orders', so.docNo)
  await drawer(page).getByTestId('so-email').click()
  await expect(page.getByTestId('email-cc')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392)
  await shot(page, 'em-06-phone-email-popup')
  const body = (t: string, x: Row) => ({ docType: t, docId: x.id, to: 'x@y.example', subject: 's', body: 'b', filename: `${x.docNo}.pdf`, pdf: Buffer.from('%PDF-1.4\n' + 'x'.repeat(200)).toString('base64') })
  await signIn(page, 'mariam')
  expect((await page.request.post('/api/mail/send', { data: body('sales_order', so) })).status()).toBe(403)
  expect((await page.request.post('/api/mail/send', { data: body('purchase_order', po) })).status()).toBe(403)
  await signIn(page, 'yousuf')
  expect((await page.request.post('/api/mail/send', { data: body('delivery_note', dn) })).status()).toBe(404)
})

test('cleanup (owner): the mail account off again', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/settings/mail', { enabled: false, host: '', port: 587, secure: false, username: '', clearPassword: true, fromName: '', fromEmail: '', replyTo: '', bcc: '' }, 'put')
})
