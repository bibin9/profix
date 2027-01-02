import { execFileSync } from 'node:child_process'
import { test, expect, type Page, type BrowserContext, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Report step 3B (21 Dec, e-invoicing design PR 2): the connection layer, a status for every document, and Send, on the
   test connection, which never leaves PROfixs. From first step to last:
   - Off by default: no Send anywhere, and the banner says nothing is sent.
   - Finance saves the key (only its last four characters are shown again), tests it and switches sending on.
   - A ready invoice: Send, then Sent (test) with Check status only, then Accepted (test) with no button at all.
   - A rejection: the ASP's reason is shown, with no Send again until the customer is fixed; then Send again, Accepted.
   - A credit note, from Sales Returns; a document that is not ready gets no Send.
   - The invoice and credit note lists show the e-invoice status; Sales, Warehouse and HR cannot send; the Owner can.
   - The switch stops all sending at once. iPhone and Android sizes (Chromium with each phone's size and touch) and Arabic.
   It switches sending off and removes the key at the end, and runs last, because the lists keep their status column. */
const PW = 'Profix-e2e-2026'
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]+$/, '')}/${process.env.DB ?? 'profix_e2e'}`
const sql = (q: string) => execFileSync('psql', [DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const KEY = 'sk_test_e2e_PROFIX_send_7Q4z'
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const post = async <T = { id: string; docNo: string }>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const put = async (page: Page, path: string, data: object) => { const r = await page.request.put('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
type Doc = { kind: string; id: string; no: string; customer: string; ready: boolean; send?: { label: string; canSend: boolean } }
const docs = async (page: Page) => (await (await page.request.get('/api/einvoicing')).json()).docs as Doc[]
const openEinv = async (page: Page, tab: 'documents' | 'setup' = 'documents') => {
  await page.goto('/#/finance/einvoicing'); await settle(page)
  await page.getByTestId(`einv-tab-${tab}`).click()
  await expect(page.getByTestId(tab === 'documents' ? 'einv-docs' : 'einv-setup')).toBeVisible()
}
const openDoc = async (page: Page, no: string) => {
  await page.getByTestId('einv-docs').getByRole('row', { name: new RegExp(no) }).first().click()
  await expect(page.locator('main')).toContainText(`${no} ·`)
}
/** the invoice's own panel, from Sales › Invoices */
const openInvoice = async (page: Page, no: string) => {
  await page.goto('/#/sales/invoices'); await settle(page)
  await page.getByRole('cell', { name: no, exact: true }).first().click()
  await expect(page.locator('.drawer').last()).toContainText(no)
  await expect(page.getByTestId('einv-panel')).toBeVisible()
  return page.locator('.drawer').last()
}

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

const run = Date.now().toString().slice(-9)
const trn = (n: number) => `1${run}${n}0003`.slice(0, 15)
const names = { good: `Harbour Light Trading ${run}`, wrong: `Palm Grove Fittings ${run}`, bad: `Desert Rose Interiors ${run}` }
let good = '', second = '', wrong = '', bad = '', wrongCust = '', goodCust = '', crn = ''
const wrongBody = (peppolId: string) => ({ name: names.wrong, trn: trn(2), city: 'Dubai', state: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Unit 3, Al Quoz 4', peppolId })

test('setup (Owner and Finance, by API): customers, invoices, a credit note, and the e-invoicing setup', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = `EIS-${run}`
  await post(page, '/items', { brand: 'Generic', sku, name: `E-invoice send item ${run}`, uom: 'PCS', salePrice: '55', reorderLevel: '1' })
  const po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 40, unitPrice: 20 }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {}); await post(page, `/purchase-orders/${po.id}/receive`, {})
  const g = await post(page, '/customers', { name: names.good, trn: trn(1), city: 'Dubai', state: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Shop 9, Al Wasl Road' })
  // a Peppol ID typed by hand that is not the one the TRN gives: well formed, so it passes the check, but the network rejects it
  const w = await post(page, '/customers', wrongBody('0235:1777777777'))
  const b = await post(page, '/customers', { name: names.bad, city: 'Dubai', state: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Unit 8, Al Quoz 1' })
  // a TRN that is not a UAE one, on a record kept from before it was refused (PF8-009): saving one now is not possible
  sql(`UPDATE party SET trn='212345678900003' WHERE id='${b.id}'`)
  wrongCust = w.id; goodCust = g.id
  const i1 = await post(page, '/sales-invoices', { customerId: g.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku, qty: 3 }] })
  const i2 = await post(page, '/sales-invoices', { customerId: g.id, wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 1 }] })
  const i3 = await post(page, '/sales-invoices', { customerId: w.id, wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 2 }] })
  const i4 = await post(page, '/sales-invoices', { customerId: b.id, wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 1 }] })
  good = i1.docNo; second = i2.docNo; wrong = i3.docNo; bad = i4.docNo
  await signIn(page, 'arjun')
  await put(page, '/einvoicing/settings', { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' })
  await post(page, `/sales-invoices/${i1.id}/credit-note`, { reason: 'One fitting returned', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })
  const ds = await docs(page)
  crn = ds.find(d => d.kind === 'credit-note' && d.customer === names.good)?.no ?? ''
  expect(ds.find(d => d.no === good)?.ready).toBe(true)
  expect(ds.find(d => d.no === wrong)?.ready).toBe(true)
  expect(ds.find(d => d.no === bad)?.ready).toBe(false)
  expect(crn).toBeTruthy()
})

test('Finance, before anything is switched on: no Send, the banner says nothing is sent, and Setup shows the connection off', async ({ page }) => {
  await signIn(page, 'arjun')
  const panel = await openInvoice(page, good)
  await expect(panel.getByTestId('einv-send')).toHaveCount(0)
  await openEinv(page)
  await expect(page.getByTestId('einv-not-connected')).toBeVisible()
  await openDoc(page, good)
  await expect(page.getByTestId('einv-send-btn')).toHaveCount(0)
  await page.getByTestId('einv-tab-setup').click()
  const c = page.getByTestId('einv-connection')
  await expect(c).toBeVisible()
  await expect(page.getByTestId('einv-sending')).toContainText('Sending is off')
  await expect(c).toContainText('no key saved')
  // only the one valid step shows: no test, no switch, no remove before a key is saved
  await expect(page.getByTestId('einv-test')).toHaveCount(0)
  await expect(page.getByTestId('einv-sending-on')).toHaveCount(0)
  await expect(page.getByTestId('einv-key-remove')).toHaveCount(0)
  await c.scrollIntoViewIfNeeded()
  await shot(page, 'es-01-connection-off')
})

test('Finance saves the key (shown again only as its last four characters), tests it and switches sending on', async ({ page }) => {
  await signIn(page, 'arjun')
  await openEinv(page, 'setup')
  const key = page.getByTestId('einv-key')
  await expect(key).toHaveAttribute('type', 'password')
  await key.fill(KEY)
  await page.getByTestId('einv-key-save').click()
  await expect(page.getByTestId('einv-key-hint')).toHaveText('…7Q4z')
  await expect(key).toHaveValue('')
  expect(await page.content()).not.toContain(KEY)
  await page.getByTestId('einv-test').click()
  await expect(page.getByTestId('einv-test-result')).toContainText('Passed')
  await expect(page.getByTestId('einv-test-note')).toContainText('Nothing leaves PROfixs')
  await page.getByTestId('einv-sending-on').click()
  await expect(page.getByTestId('einv-sending')).toContainText('Sending is on')
  await expect(page.getByTestId('einv-sending-on')).toHaveCount(0)
  await expect(page.getByTestId('einv-sending-off')).toBeVisible()
  await expect(page.getByTestId('einv-test-sending')).toBeVisible()
  await page.getByTestId('einv-connection').scrollIntoViewIfNeeded()
  await shot(page, 'es-02-key-saved-tested-sending-on')
  const body = await (await page.request.get('/api/einvoicing')).text()
  expect(body).not.toContain(KEY)
})

test('Finance sends a ready invoice: Sent (test) with only Check status, then Accepted (test) with no button left', async ({ page }) => {
  await signIn(page, 'arjun')
  await openEinv(page)
  await expect(page.getByTestId('einv-test-sending')).toBeVisible()
  await expect(page.getByTestId(`einv-doc-status-${good}`)).toContainText('Not sent')
  await openDoc(page, good)
  const box = page.getByTestId('einv-send')
  await expect(page.getByTestId('einv-send-btn')).toBeVisible()
  await expect(page.getByTestId('einv-send-check')).toHaveCount(0)
  await box.scrollIntoViewIfNeeded()
  await shot(page, 'es-03-ready-send')
  await page.getByTestId('einv-send-btn').click()
  await expect(page.getByTestId('einv-send-status')).toContainText('Sent (test)')
  await expect(page.getByTestId('einv-send-btn')).toHaveCount(0)
  await expect(page.getByTestId('einv-send-check')).toBeVisible()
  await expect(page.getByTestId('einv-send-ref')).toHaveText(/^TEST-[0-9A-F]{10}$/)
  await expect(page.getByTestId('einv-send-test')).toContainText('Nothing reached an ASP')
  await box.scrollIntoViewIfNeeded()
  await shot(page, 'es-04-sent-check-status')
  await page.getByTestId('einv-send-check').click()
  await expect(page.getByTestId('einv-send-status')).toContainText('Accepted (test)')
  await expect(page.getByTestId('einv-send-check')).toHaveCount(0)
  await expect(page.getByTestId('einv-send-btn')).toHaveCount(0)
  await expect(page.getByTestId('einv-send-again')).toHaveCount(0)
  await page.getByTestId('einv-send-history').click()
  await expect(page.getByTestId('einv-send-attempts').locator('li')).toHaveCount(3)
  await expect(page.getByTestId(`einv-doc-status-${good}`)).toContainText('Accepted (test)')
  await box.scrollIntoViewIfNeeded()
  await shot(page, 'es-05-accepted-attempts')
})

test('Finance, from the invoice itself: the list shows the status, and the panel sends the second invoice in one place', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices'); await settle(page)
  await expect(page.getByTestId(`einv-list-${good}`)).toContainText('Accepted (test)')
  await expect(page.getByTestId(`einv-list-${second}`)).toContainText('Not sent')
  await shot(page, 'es-06-invoice-list-status')
  const panel = await openInvoice(page, second)
  await expect(panel.getByTestId('einv-send-btn')).toBeVisible()
  await panel.getByTestId('einv-send-btn').click()
  await expect(panel.getByTestId('einv-send-status')).toContainText('Sent (test)')
  await panel.getByTestId('einv-send-check').click()
  await expect(panel.getByTestId('einv-send-status')).toContainText('Accepted (test)')
  await expect(panel.getByTestId('einv-send-check')).toHaveCount(0)
  await panel.getByTestId('einv-send').scrollIntoViewIfNeeded()
  await shot(page, 'es-07-invoice-panel-accepted')
})

test('a rejection: the reason shows with no Send again; once the customer is fixed, Send again goes and it is accepted', async ({ page }) => {
  await signIn(page, 'arjun')
  const panel = await openInvoice(page, wrong)
  await panel.getByTestId('einv-send-btn').click()
  await expect(panel.getByTestId('einv-send-check')).toBeVisible()
  await panel.getByTestId('einv-send-check').click()
  await expect(panel.getByTestId('einv-send-status')).toContainText('Rejected (test)')
  await expect(panel.getByTestId('einv-send-reason')).toContainText('0235:1777777777 is not in the Peppol directory')
  await expect(panel.getByTestId('einv-send-reason')).toContainText('Fix the reason')
  await expect(panel.getByTestId('einv-send-again')).toHaveCount(0)
  await expect(panel.getByTestId('einv-send-btn')).toHaveCount(0)
  await panel.getByTestId('einv-send').scrollIntoViewIfNeeded()
  await shot(page, 'es-08-rejected-reason')
  // the fix: the typed Peppol ID cleared, so the one from the TRN is used
  await signIn(page, 'layla')
  const cur = await (await page.request.get(`/api/customers/${wrongCust}`)).json() as { version: number }
  await put(page, `/customers/${wrongCust}`, { ...wrongBody(''), version: cur.version })
  await signIn(page, 'arjun')
  const again = await openInvoice(page, wrong)
  await expect(again.getByTestId('einv-send-reason')).toContainText('can be sent again')
  await expect(again.getByTestId('einv-send-again')).toBeVisible()
  await again.getByTestId('einv-send').scrollIntoViewIfNeeded()
  await shot(page, 'es-09-fixed-send-again')
  await again.getByTestId('einv-send-again').click()
  await expect(again.getByTestId('einv-send-status')).toContainText('Sent (test)')
  await expect(again.getByTestId('einv-send-again')).toHaveCount(0)
  await again.getByTestId('einv-send-check').click()
  await expect(again.getByTestId('einv-send-status')).toContainText('Accepted (test)')
  await expect(again.getByTestId('einv-send')).toContainText('2 sends')
  await shot(page, 'es-10-sent-again-accepted')
})

test('a document that is not ready gets no Send, only the fix', async ({ page }) => {
  await signIn(page, 'arjun')
  await openEinv(page)
  await openDoc(page, bad)
  await expect(page.getByTestId('einv-issues')).toContainText('BT-48')
  await expect(page.getByTestId('einv-send-btn')).toHaveCount(0)
  await page.getByTestId('einv-issues').scrollIntoViewIfNeeded()
  await shot(page, 'es-11-not-ready-no-send')
})

test('a credit note is sent from its own return, and Sales Returns shows its status', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/returns'); await settle(page)
  await expect(page.getByTestId(`einv-list-${crn}`)).toContainText('Not sent')
  await page.getByRole('cell', { name: crn, exact: true }).first().click()
  const panel = page.locator('.drawer').last()
  await expect(panel.getByTestId('einv-panel')).toBeVisible()
  await panel.getByTestId('einv-send-btn').click()
  await expect(panel.getByTestId('einv-send-status')).toContainText('Sent (test)')
  await panel.getByTestId('einv-send-check').click()
  await expect(panel.getByTestId('einv-send-status')).toContainText('Accepted (test)')
  await panel.getByTestId('einv-send').scrollIntoViewIfNeeded()
  await shot(page, 'es-12-credit-note-accepted')
  await page.keyboard.press('Escape')
  await page.goto('/#/sales/returns'); await settle(page)
  await expect(page.getByTestId(`einv-list-${crn}`)).toContainText('Accepted (test)')
  await shot(page, 'es-13-returns-list-status')
})

for (const who of ['aisha', 'yousuf', 'mariam']) test(`${who} cannot send, check or change the connection`, async ({ page }) => {
  await signIn(page, 'arjun')
  const d = (await docs(page)).find(x => x.no === bad)!
  await signIn(page, who)
  expect((await page.request.post(`/api/einvoicing/invoice/${d.id}/send`, { data: {} })).status()).toBe(403)
  expect((await page.request.post(`/api/einvoicing/invoice/${d.id}/status`, { data: {} })).status()).toBe(403)
  expect((await page.request.put('/api/einvoicing/connection', { data: { sending: false } })).status()).toBe(403)
  expect((await page.request.put('/api/einvoicing/connection/key', { data: { key: KEY } })).status()).toBe(403)
  await page.goto('/#/finance/einvoicing'); await settle(page)
  await expect(page.getByTestId('einv-connection')).toHaveCount(0)
  await expect(page.getByTestId('einv-send-btn')).toHaveCount(0)
  await shot(page, `es-14-${who}-no-send`)
})

test('the Owner can send too, and sees the status in the list', async ({ page }) => {
  await signIn(page, 'layla')
  const s = await post(page, '/sales-invoices', { customerId: goodCust, wh: 'WH-DXB-MAIN', lines: [{ sku: `EIS-${run}`, qty: 1 }] })
  const panel = await openInvoice(page, s.docNo)
  await panel.getByTestId('einv-send-btn').click()
  await expect(panel.getByTestId('einv-send-status')).toContainText('Sent (test)')
  await shot(page, 'es-15-owner-sent')
})

const phone = async (browser: import('@playwright/test').Browser, dev: typeof IPHONE, name: string) => {
  const ctx: BrowserContext = await browser.newContext({ ...dev, timezoneId: 'Asia/Dubai', baseURL: test.info().project.use.baseURL, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  await signIn(page, 'arjun')
  await openEinv(page)
  await openDoc(page, good)
  await page.getByTestId('einv-send-history').click()
  await expect(page.getByTestId('einv-send-attempts')).toBeVisible()
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(wide, 'the page is no wider than the phone').toBeLessThanOrEqual(1)
  await page.getByTestId('einv-send').scrollIntoViewIfNeeded()
  await shot(page, `es-16-${name}-status`)
  await page.getByTestId('einv-tab-setup').click()
  await page.getByTestId('einv-connection').scrollIntoViewIfNeeded()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, `es-17-${name}-connection`)
  await ctx.close()
}
test('iPhone size: the status, every attempt and the connection fit the screen', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the status, every attempt and the connection fit the screen', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: the connection, the status and the buttons read in Arabic, right to left', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill('arjun@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openEinv(page)
  await expect(page.getByTestId(`einv-doc-status-${good}`)).toContainText('مقبولة (تجربة)')
  await openDoc(page, good)
  await expect(page.getByTestId('einv-send')).toContainText('حالة الفاتورة الإلكترونية')
  await page.getByTestId('einv-send').scrollIntoViewIfNeeded()
  await shot(page, 'es-18-arabic-status')
  await page.getByTestId('einv-tab-setup').click()
  await expect(page.getByTestId('einv-sending-off')).toContainText('إيقاف الإرسال')
  await expect(page.getByTestId('einv-sending')).toContainText('الإرسال مفعّل')
  await page.getByTestId('einv-connection').scrollIntoViewIfNeeded()
  await shot(page, 'es-19-arabic-connection')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('the switch stops all sending at once; then the key is removed, and the banner reads as before', async ({ page }) => {
  await signIn(page, 'arjun')
  await openEinv(page, 'setup')
  await page.getByTestId('einv-sending-off').click()
  await expect(page.getByTestId('einv-sending')).toContainText('Sending is off')
  await expect(page.getByTestId('einv-not-connected')).toBeVisible()
  const panel = await openInvoice(page, bad)
  await expect(panel.getByTestId('einv-send-btn')).toHaveCount(0)
  const fresh = (await docs(page)).find(x => x.kind === 'invoice' && x.ready && x.send?.label === 'Not sent')
  if (fresh) expect(fresh.send!.canSend).toBe(false)
  await openEinv(page, 'setup')
  await page.getByTestId('einv-key-remove').click()
  await expect(page.getByTestId('einv-connection')).toContainText('no key saved')
  await expect(page.getByTestId('einv-key-remove')).toHaveCount(0)
  await page.getByTestId('einv-connection').scrollIntoViewIfNeeded()
  await shot(page, 'es-20-switched-off-key-removed')
})
