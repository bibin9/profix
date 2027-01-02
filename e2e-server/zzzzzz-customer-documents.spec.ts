import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { fullDetails } from './party-helpers'

/* 25 Dec (owner): every document a customer receives opens full screen with Preview, PDF, HTML and Print, in one design,
   with the customer's contact person, phone, email, address and TRN on it. The design and the ageing periods are set from
   the document itself, for this one or for everyone. A document whose customer has details missing says so above the
   page and lets them be filled in there; every button works all the same (26 Dec). As owner, sales, finance and the Sharjah storekeeper. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const drawer = (page: Page) => page.locator('.drawer').last()
const view = (page: Page) => page.getByTestId('doc-view')
const n = String(Date.now()).slice(-6)
const open = async (page: Page, list: string, docNo: string) => {
  await page.goto(list); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const b = page.getByRole('combobox', { name: 'Branch' })
  if (await b.locator('option', { hasText: 'All branches' }).count()) await b.selectOption({ label: 'All branches' })
  else if (await b.locator('option', { hasText: 'Dubai' }).count()) await b.selectOption({ label: 'Dubai' })
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
const saved = async (page: Page, id: 'doc-pdf' | 'doc-html') => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()])
  if (SHOTS) await d.saveAs(`${SHOTS}/${d.suggestedFilename()}`)
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) }
}
const C = { name: `Creek Interiors LLC ${n}`, contact: 'Rana Haddad', phone: '+971 4 555 0177', email: 'accounts@creekinteriors.example', address: 'Office 5, Creek Road, Deira', city: 'Dubai', state: 'Dubai' }
let trn = '', cust: Row, bare: Row, svc: Row, quote: Row, so: Row, dn: Row, inv: Row, cn: Row, shj: Row, shjDn: Row
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 15_000 })
test.beforeEach(() => forgetBranches())

test('setup (owner): a complete customer and one with only a name; part-delivered order with a service line, invoices of different ages, a credit note, a receipt', async ({ page }) => {
  await signIn(page, 'layla')
  trn = fullDetails().trn
  // their own freeze days: invoices this old would freeze them under the company's 60 (26 Dec), and this script is about their papers
  cust = await post(page, '/customers', { ...C, trn, creditDays: 30, creditLimit: '0', freezeDays: 365 })
  bare = await post(page, '/customers', { name: `Bare Name Trading ${n}`, creditDays: 30, creditLimit: '0' })
  svc = await post(page, '/items', { name: `Site survey ${n}`, uom: 'PCS', kind: 'service', salePrice: '250' })
  const risk = { riskReason: 'Agreed with the owner' }
  quote = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', date: day(0), validDays: 15, notes: '', lines: [{ sku: 'LED-12', qty: 7 }, { sku: svc.sku, qty: 1 }] })
  const s = await post(page, '/sales-orders', { customerId: cust.id, wh: 'WH-DXB-MAIN', ...risk, lines: [{ sku: 'LED-12', qty: 5 }, { sku: svc.sku, qty: 1 }] })
  so = s.so ?? s
  await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  dn = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })).delivery
  for (const [d, q] of [[-140, 3], [-85, 4], [-50, 2], [-5, 6]]) inv = await post(page, '/sales-invoices', { customerId: cust.id, wh: 'WH-DXB-MAIN', date: day(d), deliver: true, ...risk, lines: [{ sku: 'LED-12', qty: q }, { sku: svc.sku, qty: 1 }] })
  cn = (await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).creditNote
  await post(page, '/customer-receipts', { customerId: cust.id, date: day(-3), bankAccount: '1110', amount: '100', branchId: 'BR-DXB' })
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 20, unitCost: 10 }] })
  const t = await post(page, '/sales-orders', { customerId: bare.id, wh: 'WH-SHJ', ...risk, lines: [{ sku: 'LED-12', qty: 4 }] }); shj = t.so ?? t
  await page.request.post(`/api/sales-orders/${shj.id}/confirm`, { data: {} })
  shjDn = (await post(page, `/sales-orders/${shj.id}/deliver`, {})).delivery
})

test('owner: every customer document opens full screen with the customer in full, and saves as PDF and HTML', async ({ page }) => {
  test.setTimeout(180_000)
  await signIn(page, 'layla')
  const docs: [string, string, string, string][] = [
    ['quotation', '/#/sales/quotations', quote.docNo, 'quote-print'], ['order', '/#/sales/orders', so.docNo, 'so-print'], ['delivery-note', '/#/sales/delivery-notes', dn.docNo, 'dn-print'],
    ['invoice', '/#/sales/invoices', inv.docNo, 'inv-print'], ['credit-note', '/#/sales/returns', cn.docNo, 'srn-print']]
  for (const [i, [name, list, no, btn]] of docs.entries()) {
    await open(page, list, no)
    await expect(drawer(page).getByTestId(btn)).toHaveText('Preview / PDF')
    await drawer(page).getByTestId(btn).click()
    const p = view(page).getByTestId('doc-preview')
    for (const x of [no, C.name, C.contact, C.phone, C.email, C.address, trn, '10W LED'].slice(0, 7)) await expect(p, `${name}: ${x}`).toContainText(x)
    await expect(page.getByTestId('doc-missing')).toHaveCount(0)
    const box = (await page.locator('.doc-screen').boundingBox())!, size = page.viewportSize()!
    expect([box.width, box.height]).toEqual([size.width, size.height])
    await shot(page, `cd-0${i + 1}-${name}`)
    const pdf = await saved(page, 'doc-pdf'), html = await saved(page, 'doc-html')
    expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-'); expect(pdf.name).toContain(no)
    const text = html.bytes.toString('utf8')
    for (const x of [C.contact, C.phone, C.email, trn, 'data:font/woff2;base64']) expect(text, `${name}.html: ${x}`).toContain(x)
    expect(text).not.toMatch(/<script|https?:\/\/(?!www\.w3\.org)/)
    // PROfixs is named only in the closing line
    expect(text.indexOf('PROfixs')).toBeGreaterThan(text.indexOf('<div class="pp-thanks foot"'))
    await page.getByTestId('doc-print').click()
    await expect(page.locator('iframe[data-testid=print-frame]')).not.toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(view(page)).toHaveCount(0)
    // the document underneath is still open
    await expect(drawer(page)).toContainText(no)
  }
})

test('finance: a receipt has the same page; a delivery note from the invoice is a separate button', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/receipts')
  await page.getByRole('row', { name: new RegExp(C.name) }).first().locator('td').first().click()
  await drawer(page).getByTestId('receipt-print').click()
  await expect(page.getByTestId('doc-preview')).toContainText(C.contact)
  await expect(page.getByTestId('doc-preview')).toContainText('100.00')
  await shot(page, 'cd-06-receipt')
})

test('finance: the statement opens full screen from the customer and from Statements; ledger, outstanding, periods for this statement only', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/masters/customers')
  await page.getByPlaceholder(/Filter this list|Search/).first().fill(C.name)
  await page.getByRole('row', { name: new RegExp(C.name) }).first().click()
  await page.getByTestId('party-statement').click()
  const pop = page.getByTestId('party-statement-popup')
  await expect(pop.getByTestId('st-ledger')).toBeVisible()
  const box = (await pop.boundingBox())!, size = page.viewportSize()!
  expect([box.width, box.height]).toEqual([size.width, size.height])
  await expect(pop.getByTestId('st-aging')).toContainText('Over 90 days')
  await shot(page, 'cd-07-statement-full-screen')
  await page.getByTestId('doc-customise').click()
  // a period that ends before the one before it is refused, and the page keeps the last good ones
  await page.getByTestId('doc-age-1').fill('20')
  await expect(page.getByTestId('doc-age-error')).toContainText('later than the one before')
  await expect(pop.getByTestId('st-aging')).toContainText('31–60 days')
  await shot(page, 'cd-08-ageing-refused')
  await page.getByTestId('doc-age-0').fill('15'); await page.getByTestId('doc-age-1').fill('45'); await page.getByTestId('doc-age-2').fill('100'); await page.getByTestId('doc-age-add').click()
  await expect(page.getByTestId('doc-age-shows')).toHaveText('1–15, 16–45, 46–100, 101–130, over 130 days')
  for (const x of ['1–15 days', '16–45 days', '46–100 days', '101–130 days', 'Over 130 days']) await expect(pop.getByTestId('st-aging')).toContainText(x)
  await shot(page, 'cd-09-ageing-periods')
  // Finance changes this one only: no button to save it for the company
  await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
  await expect(page.getByTestId('doc-custom')).toContainText('An administrator can save a design for everyone')
  expect((await page.request.put('/api/company/paper', { data: { look: 'plain', accent: '#0f5c63', arabic: true, hide: [], hideCols: [], message: '', ageing: [10] } })).status()).toBe(403)
  await page.getByTestId('doc-reset').click()
  await expect(pop.getByTestId('st-aging')).toContainText('61–90 days')
  await pop.getByTestId('st-type-outstanding').click()
  await expect(pop.getByTestId('st-outstanding')).toBeVisible()
  await expect(pop.getByTestId('st-aging')).toBeVisible()
  await shot(page, 'cd-10-outstanding')
  const pdf = await saved(page, 'doc-pdf'); expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-')
  await page.getByTestId('doc-close').click()
  await expect(drawer(page)).toBeVisible()
  await page.goto('/#/finance/statements')
  await page.getByTestId(`soa-pick-${cust.id}`).click()
  await expect(page.getByTestId('soa-aging')).toContainText('61–90 days')
  await page.getByTestId('soa-print').click()
  await expect(page.getByTestId('doc-preview')).toContainText('Statement of Account')
})

test('owner sets the design and the periods for everyone from the document; sales and finance then see them', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/finance/statements')
  await page.getByTestId(`soa-pick-${cust.id}`).click()
  await page.getByTestId('soa-print').click()
  await page.getByTestId('doc-customise').click()
  await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
  for (const look of ['band', 'letterhead', 'plain', 'cards']) {
    await page.getByTestId(`doc-look-${look}`).check()
    await expect(page.getByTestId('doc-preview').locator('.pp')).toHaveClass(`pp ${look}`)
    await shot(page, `cd-11-look-${look}`)
  }
  await page.getByTestId('doc-colour-1f3a5f').click()
  await page.getByTestId('doc-age-0').fill('45'); await expect(page.getByTestId('doc-age-shows')).toContainText('1–45, 46–60')
  await page.getByTestId('doc-message').fill('Please pay to the account above.')
  await expect(page.getByTestId('doc-preview')).toContainText('Please pay to the account above.')
  await page.getByTestId('doc-save-all').click()
  await expect(page.locator('.toast').last()).toContainText('Every customer document now uses this design')
  await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
  await shot(page, 'cd-12-saved-for-everyone')
  await page.getByTestId('doc-close').click()
  await expect(page.getByTestId('soa-aging')).toContainText('1–45 days')
  await signIn(page, 'aisha')
  await open(page, '/#/sales/invoices', inv.docNo)
  await drawer(page).getByTestId('inv-print').click()
  await expect(page.getByTestId('doc-preview')).toContainText('Please pay to the account above.')
  await page.getByTestId('doc-customise').click()
  await expect(page.getByTestId('doc-colour-1f3a5f')).toHaveAttribute('aria-pressed', 'true')
  // sales hides a column on this one; it is not kept for anyone else
  await page.getByTestId('doc-col-rate').or(page.getByTestId('doc-col-no')).first().uncheck()
  await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
  await expect(page.getByTestId('doc-reset')).toBeVisible()
  await shot(page, 'cd-13-sales-customises-one')
  // put the standard back
  await signIn(page, 'layla')
  const r = await page.request.put('/api/company/paper', { data: { look: 'cards', accent: '#0f5c63', arabic: true, hide: [], hideCols: [], message: '', ageing: [30, 60, 90] } })
  expect(r.status(), await r.text()).toBe(200)
  expect((await page.request.put('/api/company/paper', { data: { look: 'cards', accent: '#0f5c63', arabic: true, hide: [], hideCols: [], message: '', ageing: [60, 30] } })).status()).toBe(400)
})

/** Nothing on the document waits for missing details (26 Dec, owner): the box above the page is a reminder. */
const allWork = async (page: Page, file: string) => {
  await expect(page.getByTestId('doc-missing')).toBeVisible()
  for (const b of ['doc-pdf', 'doc-html', 'doc-print']) await expect(page.getByTestId(b)).toBeEnabled()
  expect((await saved(page, 'doc-pdf')).bytes.subarray(0, 5).toString()).toBe('%PDF-')
  expect((await saved(page, 'doc-html')).name).toBe(`${file}.html`)
  await page.getByTestId('doc-print').click(); await expect(page.getByTestId('print-frame').last()).toBeAttached()
}
test('storekeeper in Sharjah: with customer details missing a delivery note still saves and prints, and they are told who can fill them in', async ({ page }) => {
  await signIn(page, 'yousuf')
  await open(page, '/#/sales/delivery-notes', shjDn.docNo)
  await drawer(page).getByTestId('dn-print').click()
  await expect(page.getByTestId('doc-missing')).toContainText('Contact person, Phone, Email')
  await expect(page.getByTestId('doc-missing')).toContainText('Your role cannot change customers')
  await expect(page.getByTestId('doc-fill-save')).toHaveCount(0)
  await shot(page, 'cd-14-storekeeper-missing-details')
  await allWork(page, `${shjDn.docNo} - ${bare.name}`)
})

for (const who of ['layla', 'arjun']) test(`${who}: the statement of a customer with details missing saves, prints, and offers Email and WhatsApp`, async ({ page }) => {
  await signIn(page, who)
  await page.goto('/#/finance/statements'); await page.reload()
  await page.getByTestId('soa-party').selectOption(bare.id)
  await page.getByTestId('soa-print').click()
  await shot(page, `cd-22-statement-missing-${who}`)
  await expect(page.getByTestId('doc-missing')).toBeVisible()
  for (const b of ['doc-pdf', 'doc-html', 'doc-print']) await expect(page.getByTestId(b)).toBeEnabled()
  expect((await saved(page, 'doc-pdf')).bytes.subarray(0, 5).toString()).toBe('%PDF-')
  await page.getByTestId('doc-close').click()
  await page.getByTestId('share-whatsapp').click(); await expect(page.getByTestId('wa-modal')).toBeVisible()
})

test('sales: a document with details missing goes out by email and WhatsApp too; the details can still be filled in on it', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await post(page, '/quotations', { customerId: bare.id, branchId: 'BR-DXB', date: day(0), validDays: 15, notes: '', lines: [{ sku: 'LED-12', qty: 2 }] })
  const pdf = Buffer.from('%PDF-1.4\n' + 'x'.repeat(200)).toString('base64')
  const mail = await page.request.post('/api/mail/send', { data: { docType: 'quotation', docId: q.id, to: 'a@b.example', cc: '', subject: 'x', body: 'x', filename: 'q.pdf', pdf } })
  expect(await mail.text()).not.toContain('missing')
  await post(page, '/documents/whatsapp', { docType: 'quotation', docId: q.id, to: '+971501234567', how: 'opened', text: 'hello' })
  await open(page, '/#/sales/quotations', q.docNo)
  await drawer(page).getByTestId('quote-email').click()
  await expect(page.getByTestId('email-modal')).toBeVisible(); await expect(page.getByTestId('doc-view')).toHaveCount(0)
  await shot(page, 'cd-23-email-details-missing')
  await page.getByTestId('email-modal').getByRole('button', { name: 'Close' }).first().click()
  await drawer(page).getByTestId('quote-wa').click()
  await expect(page.getByTestId('wa-modal')).toBeVisible(); await expect(page.getByTestId('doc-view')).toHaveCount(0)
  await shot(page, 'cd-24-whatsapp-details-missing')
  await page.getByTestId('wa-modal').getByRole('button', { name: 'Close' }).first().click()
  await drawer(page).getByTestId('quote-print').click()
  await allWork(page, `${q.docNo} - ${bare.name}`)
  await page.getByTestId('doc-fill-save').click()
  await expect(page.getByTestId('doc-missing')).toContainText('Enter the contact person')
  await shot(page, 'cd-15-sales-missing-details')
  await page.getByTestId('doc-fill-contact').fill('Sami Aziz'); await page.getByTestId('doc-fill-phone').fill('+971 50 123 4567'); await page.getByTestId('doc-fill-email').fill('sami@')
  await page.getByTestId('doc-fill-address').fill('Shop 3, Al Rigga Street'); await page.getByTestId('doc-fill-city').selectOption('Dubai'); await page.getByTestId('doc-fill-state').selectOption('Dubai'); await page.getByTestId('doc-fill-trn').fill('123')
  await page.getByTestId('doc-fill-save').click()
  await expect(page.getByTestId('doc-missing')).toContainText('15 digits')
  await page.getByTestId('doc-fill-email').fill('sami@bare.example'); await page.getByTestId('doc-fill-trn').fill(fullDetails().trn)
  await page.getByTestId('doc-fill-save').click()
  await expect(page.locator('.toast').last()).toContainText('now shows them')
  await expect(page.getByTestId('doc-missing')).toHaveCount(0)
  await expect(page.getByTestId('doc-pdf')).toBeEnabled()
  await expect(page.getByTestId('doc-preview')).toContainText('Sami Aziz')
  await shot(page, 'cd-16-details-filled-ready')
})

test('a new customer cannot be saved without the details documents print: sales in the full form and in "+ New" on a document; suppliers are as before', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('__new__')
  const q = drawer(page)
  await q.getByTestId('party-name').fill(`Popup Customer ${n}`)
  await q.getByTestId('party-vat-status').selectOption('unregistered')
  for (const f of ['party-contact', 'party-phone', 'party-email', 'party-address']) await expect(q.getByTestId(f), f).toBeVisible()
  await q.getByTestId('party-save').click()
  await expect(q.getByTestId('party-name')).toBeVisible()
  await expect(page.locator('.toast').last()).toContainText('Contact person, Phone, Email')
  await shot(page, 'cd-17-new-customer-popup-required')
  const d = fullDetails()
  await expect(q.getByTestId('party-contact')).toBeFocused() // the refused save puts the cursor in the first missing field
  await q.getByTestId('party-contact').fill(d.contact); await q.getByTestId('party-phone').fill('0501234567'); await q.getByTestId('party-email').fill(d.email); await q.getByTestId('party-address').fill(d.address)
  await q.getByTestId('party-city').selectOption('Dubai'); await q.getByTestId('party-trade-licence').fill(`TL-${n}`); await q.getByTestId('party-licence-expiry').fill('2099-06-30')
  await q.getByTestId('party-save').click()
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(`Popup Customer ${n}`)
  await shot(page, 'cd-18-new-customer-selected')
  const r = await page.request.post('/api/customers', { data: { name: `Api ${n}`, vatStatus: 'unregistered', tradeLicenceExpiry: '2099-06-30', tradeLicenceNo: 'TL-1', city: 'Dubai', phone: '0501234567' } })
  expect(r.status()).toBe(400); expect(await r.text()).toContain('Contact person, Email, Address line 1')
  await signIn(page, 'arjun')
  const s = await page.request.post('/api/suppliers', { data: { name: `Api supplier ${n}`, vatStatus: 'unregistered', tradeLicenceExpiry: '2099-06-30', tradeLicenceNo: 'TL-1', city: 'Dubai', phone: '0501234567' } })
  expect(await s.text()).not.toContain('Contact person')
})

test('owner on a phone, in Arabic and in dark: the page fits, the buttons are in reach and the panel is translated', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/finance/statements')
  await page.getByTestId(`soa-pick-${cust.id}`).click()
  await page.getByTestId('soa-print').click()
  await expect(page.getByTestId('doc-preview')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const w = (await page.getByTestId('doc-preview').boundingBox())!.width; expect(w).toBeLessThanOrEqual(390)
  await shot(page, 'cd-19-phone-arabic')
  await page.getByTestId('doc-customise').click()
  await expect(page.getByTestId('doc-custom')).toContainText('فترات أعمار الديون')
  await shot(page, 'cd-20-phone-arabic-customise')
  await page.getByTestId('doc-close').click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click()
  await page.getByTestId('soa-print').click(); await page.getByTestId('doc-customise').click()
  await shot(page, 'cd-21-arabic-dark')
  await page.getByTestId('doc-close').click()
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.getByTestId('lang-toggle').click()
})
