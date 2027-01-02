import { test, expect, type Page, type Download } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync } from 'node:fs'
import { addItem } from './add-item'
import { fullDetails } from './party-helpers'

/* 13 Dec: WhatsApp on a document sends its PDF together with the message, not only the text. Every WhatsApp share on
   the server screens: the tax invoice, the quotation, the payment reminder letter and the reports. On a computer
   WhatsApp opens on the customer's chat with the message and the PDF is downloaded beside it; on a phone the share
   sheet carries the PDF and the message together. Each role sees WhatsApp only where it did before. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const day = (n: number) => { const d = new Date(Date.now() + 4 * 3600000); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** The PDF is a real one: PDF header, pages, and a picture of the document on each page. Saves page 1 as a picture. */
async function checkPdf(dl: Download, name: string, shotName: string) {
  expect(dl.suggestedFilename()).toBe(name)
  const path = await dl.path()
  const bytes = readFileSync(path)
  expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
  const text = bytes.toString('latin1')
  expect(text).toMatch(/\/Type \/Pages .* \/Count [1-9]/)
  expect(text).toMatch(/\/Filter \/DCTDecode/)
  expect(bytes.length).toBeGreaterThan(10_000)
  // page 1 of the PDF as a picture, for the evidence folder (and pdftoppm opening it proves it is readable)
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); execFileSync('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', '1', '-singlefile', path, `${SHOTS}/${shotName}`]) }
  else execFileSync('pdftoppm', ['-png', '-r', '20', '-f', '1', '-l', '1', '-singlefile', path, '/tmp/wa-pdf-check'])
}
/** wa.me is outside the test network: answer it with a blank page and keep the link. */
const catchWhatsApp = async (page: Page) => {
  const opened: string[] = []
  await page.context().route(/https:\/\/(wa\.me|web\.whatsapp\.com)\//, r => { opened.push(r.request().url()); return r.fulfill({ body: 'WhatsApp', contentType: 'text/html' }) })
  return opened
}

let cust: Row, inv: Row
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { ...fullDetails(), name: `Al Noor Fit-Out ${Date.now() % 100000}`, creditDays: 30, creditLimit: '0', phone: '+971 50 765 4321', email: 'accounts@alnoor.example', contact: 'Hamad', branchId: 'BR-DXB' })
  inv = await post(page, '/sales-invoices', { customerId: cust.id, wh: 'WH-DXB-MAIN', date: day(-60), lines: [{ sku: 'LED-12', qty: 12 }, { sku: 'SWT-1G', qty: 30 }] })
  await page.close()
})

const openInvoice = async (page: Page, no: string) => {
  await page.goto('/#/sales/invoices')
  // the list follows the active branch: the invoice is in Dubai
  const branch = page.getByRole('combobox', { name: 'Branch' })
  if (await branch.waitFor({ timeout: 5000 }).then(() => true, () => false)) { await branch.selectOption({ label: 'Dubai' }); await expect(branch).toHaveValue('BR-DXB') }
  // with many invoices the list pages: filter it to this one
  await page.getByPlaceholder('Filter this list…').first().fill(no)
  const open = page.getByRole('button', { name: `Open ${no}`, exact: true })
  if (await open.isVisible().catch(() => false)) await open.click() // on a phone the row has an Open button
  else await page.getByRole('row', { name: new RegExp(no) }).first().getByText(no, { exact: true }).click()
  await expect(page.getByTestId('inv-wa')).toBeVisible()
}

test('invoice, Sales on a computer: the popup makes the PDF; Open in WhatsApp opens the chat with the message and downloads the PDF', async ({ page }) => {
  await signIn(page, 'aisha')
  const opened = await catchWhatsApp(page)
  await openInvoice(page, inv.docNo)
  await page.getByTestId('inv-wa').click()
  await expect(page.getByTestId('wa-modal')).toBeVisible()
  await expect(page.getByTestId('wa-attach-manual')).toContainText(`${inv.docNo} - ${cust.name}.pdf`)
  await expect(page.getByTestId('wa-attach-pdf')).toBeChecked()
  await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('wa-pdf-how')).toContainText('downloaded')
  await expect(page.getByTestId('wa-to')).toHaveValue(/50 765 4321/)
  await shot(page, 'wa-pdf-01-invoice-popup-pdf-ready')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('wa-send').click()])
  await checkPdf(dl, `${inv.docNo} - ${cust.name}.pdf`, 'wa-pdf-02-invoice-pdf-page-1')
  await expect(page.getByTestId('wa-sent')).toBeVisible()
  await expect(page.getByTestId('wa-sent-pdf')).toContainText(`${inv.docNo} - ${cust.name}.pdf`)
  await expect.poll(() => opened.length).toBeGreaterThan(0)
  expect(opened[0]).toMatch(/wa\.me\/971507654321\?text=/)
  expect(decodeURIComponent(opened[0]!)).toContain(inv.docNo)
  await expect(page.locator('.toast').last()).toContainText(`${inv.docNo} - ${cust.name}.pdf is downloaded`)
  await shot(page, 'wa-pdf-03-invoice-sent-with-pdf')
  // the button is the same as before after sending: the popup closes with Done
  await page.getByTestId('wa-close').click()
  await expect(page.getByTestId('wa-modal')).toHaveCount(0)
})

test('invoice: with the tick off only the text goes, as before (no download)', async ({ page }) => {
  await signIn(page, 'arjun')
  const opened = await catchWhatsApp(page)
  await openInvoice(page, inv.docNo)
  await page.getByTestId('inv-wa').click()
  await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('wa-attach-pdf').uncheck()
  await expect(page.getByTestId('wa-pdf-how')).toHaveCount(0)
  let downloads = 0; page.on('download', () => { downloads++ })
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toBeVisible()
  await expect.poll(() => opened.length).toBeGreaterThan(0)
  await expect(page.getByTestId('wa-sent-pdf')).toHaveCount(0)
  expect(downloads).toBe(0)
  await shot(page, 'wa-pdf-04-invoice-text-only-finance')
})

test('invoice on a phone: the share sheet gets the PDF file and the message together, no download', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce' })
  await ctx.addInitScript(() => {
    const w = window as unknown as { __shared: unknown[] }
    w.__shared = []
    Object.defineProperty(navigator, 'canShare', { value: (x: { files?: File[] }) => !!x.files?.length, configurable: true })
    Object.defineProperty(navigator, 'share', { value: async (x: { files: File[]; text: string }) => { const f = x.files[0]!; const head = new TextDecoder().decode((await f.arrayBuffer()).slice(0, 8)); w.__shared.push({ name: f.name, type: f.type, size: f.size, head, text: x.text }) }, configurable: true })
  })
  const page = await ctx.newPage()
  await signIn(page, 'aisha')
  const opened = await catchWhatsApp(page)
  await openInvoice(page, inv.docNo)
  // 16 Dec: the next steps sit at the top of the panel; on a phone the rest go under More only when they do not fit on one row
  const more = page.locator('.drawer').last().getByRole('button', { name: 'More', exact: true })
  if (!(await page.getByTestId('inv-wa').isVisible()) && await more.count()) await more.click()
  await page.getByTestId('inv-wa').click()
  await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('wa-pdf-how')).toContainText('PDF and the message together')
  await shot(page, 'wa-pdf-05-phone-invoice-popup')
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toBeVisible()
  const shared = await page.evaluate(() => (window as unknown as { __shared: Row[] }).__shared)
  expect(shared).toHaveLength(1)
  expect(shared[0]).toMatchObject({ name: `${inv.docNo} - ${cust.name}.pdf`, type: 'application/pdf', head: '%PDF-1.4' })
  expect(shared[0]!.size).toBeGreaterThan(10_000)
  expect(shared[0]!.text).toContain(inv.docNo)
  expect(opened).toHaveLength(0)
  await expect(page.getByTestId('wa-sent-pdf')).toContainText('The PDF went into WhatsApp with the message')
  await shot(page, 'wa-pdf-06-phone-shared-pdf-and-text')
  await ctx.close()
})

test('quotation, Sales: the quotation PDF goes with the message', async ({ page }) => {
  await signIn(page, 'aisha')
  const opened = await catchWhatsApp(page)
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: cust.name })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('8')
  await page.getByTestId('qn-save').click()
  await page.getByTestId('quote-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ submitted/)
  const q = (await apiGet<Row[]>(page, '/quotations')).find(x => x.customerId === cust.id || x.customerName === cust.name)!
  await expect(page.getByTestId('quote-wa')).toBeVisible()
  await page.getByTestId('quote-wa').click()
  await expect(page.getByTestId('wa-attach-manual')).toContainText(`${q.docNo} - ${cust.name}.pdf`)
  await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 20_000 })
  await shot(page, 'wa-pdf-07-quotation-popup')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('wa-send').click()])
  await checkPdf(dl, `${q.docNo} - ${cust.name}.pdf`, 'wa-pdf-08-quotation-pdf-page-1')
  await expect.poll(() => opened.length).toBeGreaterThan(0)
  await expect(page.getByTestId('wa-sent-pdf')).toBeVisible()
  await shot(page, 'wa-pdf-09-quotation-sent')
})

test('payment reminder, Finance: Open in WhatsApp sends the letter as a PDF; the link still opens WhatsApp with the text', async ({ page }) => {
  await signIn(page, 'arjun')
  const opened = await catchWhatsApp(page)
  await page.goto('/#/finance/reminders')
  await page.getByTestId(`rem-open-${cust.id}`).click()
  await expect(page.getByTestId('rem-preview')).toBeVisible()
  await page.getByTestId('rem-channel').selectOption('WhatsApp')
  await expect(page.getByTestId('rem-open-wa')).toHaveAttribute('href', /wa\.me/)
  await expect(page.getByTestId('rem-open-wa-pdf-view')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('rem-open-wa').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('rem-open-wa-pdf')).toContainText('.pdf')
  await shot(page, 'wa-pdf-10-reminder-with-pdf')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rem-open-wa').click()])
  const name = dl.suggestedFilename()
  expect(name).toMatch(/^Reminder-[\w-]+-\d{4}-\d{2}-\d{2} - Al Noor Fit-Out \d+\.pdf$/)
  await checkPdf(dl, name, 'wa-pdf-11-reminder-pdf-page-1')
  await expect.poll(() => opened.length).toBeGreaterThan(0)
  expect(decodeURIComponent(opened[0]!)).toMatch(/reminder/i)
  await expect(page.locator('.toast').last()).toContainText('is downloaded')
  // Record as sent is still the next step, as before
  await expect(page.getByTestId('rem-send')).toBeVisible()
  await page.getByTestId('rem-send').scrollIntoViewIfNeeded()
  await shot(page, 'wa-pdf-12-reminder-whatsapp-opened')
})

test('reports: WhatsApp can attach the report as a PDF; both are ticked from the start (28 Dec), Excel can be left out', async ({ page }) => {
  await signIn(page, 'arjun')
  const opened = await catchWhatsApp(page)
  await page.goto('/#/reports/sales-performance')
  await expect(page.locator('main table tbody tr').first()).toBeVisible()
  await expect(page.getByTestId('share-whatsapp')).toBeVisible()
  await page.getByTestId('share-whatsapp').click()
  await expect(page.getByTestId('wa-attach')).toBeChecked()
  await expect(page.getByTestId('wa-attach-pdf')).toBeChecked()
  await expect(page.getByTestId('wa-pdf-making')).toHaveCount(0, { timeout: 20_000 })
  await page.getByTestId('wa-attach').uncheck()
  await page.getByTestId('wa-attach-pdf').check()
  await shot(page, 'wa-pdf-13-report-popup-pdf-ticked')
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('wa-send').click()])
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/)
  await checkPdf(pdf, pdf.suggestedFilename(), 'wa-pdf-14-report-pdf-page-1')
  await expect.poll(() => opened.length).toBeGreaterThan(0)
  await expect(page.locator('.toast').last()).toContainText('.pdf is downloaded')
  await shot(page, 'wa-pdf-15-report-sent')
})

test('roles: WhatsApp shows where it did before; the storekeeper and HR get no invoice WhatsApp or reminder WhatsApp', async ({ page }) => {
  // the owner has it on the invoice
  await signIn(page, 'layla')
  await openInvoice(page, inv.docNo)
  await shot(page, 'wa-pdf-16-owner-invoice-has-whatsapp')
  // the storekeeper: no invoice WhatsApp (as before)
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('inv-wa')).toHaveCount(0)
  await page.goto('/#/finance/reminders')
  await expect(page.getByTestId('rem-open-wa')).toHaveCount(0)
  await shot(page, 'wa-pdf-17-warehouse-no-whatsapp')
  // HR: no invoice WhatsApp
  await signIn(page, 'mariam')
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('inv-wa')).toHaveCount(0)
  await shot(page, 'wa-pdf-18-hr-no-whatsapp')
})
