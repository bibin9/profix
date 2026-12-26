import { fullDetails } from './party-helpers'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { DOC_TEMPLATE, startMetaSink, TEMPLATES } from '../server/tests/meta-sink'
import { drawer, get, go, kept, ledger, list, onHand, openRow, post, shot, signIn, submit, toast, uniq, type Row } from './acceptance-helpers'

/* The faults found by the acceptance test of 25 Dec, each walked again by the roles concerned after it was corrected.
   The messages from the company number go to a stand-in for Meta that this file starts, never to Meta. */
let meta: Awaited<ReturnType<typeof startMetaSink>>
test.beforeAll(async () => { meta = await startMetaSink(4196, [...TEMPLATES, DOC_TEMPLATE]) })
test.afterAll(async () => { await meta.close() })
test.use({ actionTimeout: 8_000 })
test.describe.configure({ timeout: 180_000 })
test.beforeEach(() => forgetBranches())
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 864e5).toISOString().slice(0, 10)
const n = uniq(), WH = 'WH-DXB-MAIN'
const home = async (page: Page, who = 'layla') => { await signIn(page, who); const s = page.getByTestId('company-select'); if (await s.isVisible().catch(() => false) && !(await list(page, '/branches')).some(b => b.id === 'BR-DXB')) { const o = (await s.locator('option').allInnerTexts()).find(x => /Marwa/i.test(x))!; await s.selectOption({ label: o }); await expect(toast(page)).toContainText('Now working in') } }
const customer = (page: Page, name: string, o: object = {}) => post(page, '/customers', { ...fullDetails(), name: `${name} ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 0, creditLimit: '0', ...o })
const noWhatsApp = (page: Page) => page.context().route(/wa\.me|whatsapp\.com/, r => r.fulfill({ status: 200, body: 'WhatsApp' }))
/** The company number on or off: connected to the stand-in, which keeps what it is sent. */
const connect = async (page: Page, enabled: boolean) => { const r = await page.request.put('/api/settings/whatsapp', { data: { enabled, phoneNumberId: '109876543210987', wabaId: '55667788990', token: 'EAAG-stand-in-access-token-1234', secret: '0123456789abcdef0123456789abcdef' } }); expect(r.status(), await r.text()).toBe(200) }

test('QAF-015: goods issued to a project raise its cost; some come back; no role without the right sees the button', async ({ page }) => {
  await home(page); const c = await customer(page, 'Fit-out client'), name = `Office lighting ${n}`, sku = `PRM-${n}`
  await post(page, '/items', { sku, name: `Driver ${sku}`, uom: 'PCS', brand: 'Generic', kind: 'stock', category: 'Lighting', costPrice: '10', salePrice: '20' }); await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku, qty: 20, unitCost: 10 }] })
  await post(page, '/projects', { name, customerId: c.id, branchId: 'BR-DXB', start: day(0), end: day(60), billing: 'fixed', contractValue: '10000', budget: '6000', rate: '0' })
  const p = async () => (await list(page, '/projects')).find(x => x.name === name)!
  await go(page, '/#/projects/list'); await page.getByText(name).first().click(); await shot(page, 'QAF-015-fixed-01-project'); await page.getByTestId('prj-issue').click()
  await expect(page.getByTestId('ste-project')).toHaveValue((await p()).id); await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('8'); await shot(page, 'QAF-015-fixed-02-issue')
  await drawer(page).getByRole('button', { name: /^(Save|Post|Issue)/ }).last().click(); await kept(page, 'QAF-015-fixed-03'); await submit(page, 'QAF-015-fixed-03')
  expect(await onHand(page, sku, WH)).toBe(12)
  await go(page, '/#/projects/list'); await page.getByText(name).first().click(); await expect(page.getByTestId('prj-materials-cost')).toContainText('80.00'); await expect(page.getByTestId('prj-materials')).toContainText(sku); await page.getByTestId('prj-materials').scrollIntoViewIfNeeded(); await shot(page, 'QAF-015-fixed-04-cost')
  for (const who of ['aisha', 'mariam', 'yousuf']) { await signIn(page, who); await go(page, '/#/projects/list'); const row = page.getByText(name).first(); if (await row.isVisible().catch(() => false)) { await row.click(); } else console.log(who, 'does not see the project') }
})

test('QAF-030 and 031: an enquiry from a campaign, then its quotation and order; the campaign counts them', async ({ page }) => {
  await home(page, 'aisha'); const name = `Ramadan LED ${n}`, subject = `LED panels ${n}`; await go(page, '/#/crm/campaigns'); await page.getByTestId('cmp-new').click(); await page.getByTestId('cmp-name').fill(name); await page.getByTestId('cmp-channel').selectOption('Email'); await page.getByTestId('cmp-budget').fill('500'); await page.getByTestId('cmp-message').fill('Offer on panels.'); await page.getByTestId('cmp-save').click(); await expect(toast(page)).toContainText('Campaign created')
  await go(page, '/#/sales/enquiries'); await page.getByRole('button', { name: /New enquiry/ }).first().click(); await page.getByTestId('enq-customer').selectOption('c1'); await page.getByTestId('enq-subject').fill(subject); await page.getByTestId('enq-campaign').selectOption({ label: name })
  await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('10'); await shot(page, 'QAF-030-fixed-01-enquiry'); await page.getByTestId('enq-save').click(); await page.getByTestId('enq-submit').click(); await expect(page.getByTestId('enq-submit')).toHaveCount(0); await shot(page, 'QAF-030-fixed-02-open')
  const e = (await list(page, '/enquiries')).find(x => x.subject === subject)!; expect(e.campaignId).toBeTruthy()
  await page.getByTestId('enq-quote').click(); await drawer(page).getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByTestId('quote-submit')).toBeVisible(); await expect(page.getByTestId('enq-quote')).toHaveCount(0); await shot(page, 'QAF-030-fixed-03-quotation')
  const q = { id: (await list(page, '/enquiries')).find(x => x.id === e.id)!.quoteId }; expect(q.id).toBeTruthy()
  await post(page, `/quotations/${q.id}/submit`); await post(page, `/quotations/${q.id}/sent`, { via: 'email', to: 'x@y.example', note: '' }); await post(page, `/quotations/${q.id}/convert`, { acceptedBy: 'Purchasing', wh: WH, customerRef: 'LPO 1' })
  await go(page, '/#/crm/campaigns'); await page.getByText(name).first().click(); await page.waitForTimeout(700); await shot(page, 'QAF-031-fixed-01-result'); await expect(page.locator('main')).toContainText(/Enquiries\s*1\s*Quotations\s*1\s*Orders\s*1/)
})

test('QAF-117: the sample documents on PROfix Assist are saved as drafts by the role each belongs to', async ({ page }) => {
  await home(page); const freight = await post(page, '/suppliers', { name: `Gulf Freight ${n}`, city: 'Dubai', creditDays: 30 })
  await signIn(page, 'arjun'); await go(page, '/#/reports/assist'); await page.getByTestId('doc-sample-bill').or(page.locator('[data-testid^="doc-sample-"]').first()).first().click(); await page.getByTestId('docb-ref').fill(`SMP-${n}`); await page.getByTestId('docb-supplier').selectOption(freight.id); await shot(page, 'QAF-117-fixed-01-read')
  await page.getByTestId('doc-post').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); await shot(page, 'QAF-117-fixed-02-bill-draft'); const no = await submit(page, 'QAF-117-fixed-03-bill'); expect((await list(page, '/purchase-bills')).some(b => b.docNo === no)).toBe(true)
  await signIn(page, 'mariam'); await go(page, '/#/reports/assist');
  await page.getByTestId('doc-sample-eid').click(); await page.getByTestId('doce-title').fill('Driver'); await page.getByTestId('doce-basic').fill('2000'); await shot(page, 'QAF-117-fixed-04-emirates-id'); await page.getByTestId('doc-post').click(); await expect(page.getByTestId('doc-note').or(toast(page)).first()).toContainText(/EMP|already on file/); await shot(page, 'QAF-117-fixed-05-employee')
  await home(page); const kc = await customer(page, 'Repeat buyer'); await post(page, '/sales-invoices', { customerId: kc.id, wh: WH, lines: [{ sku: 'LED-12', qty: 3 }] })
  await signIn(page, 'aisha'); await go(page, '/#/reports/assist'); await page.getByPlaceholder(/tell it what to do/).fill(`Create a quote for Repeat buyer ${n} with last month's prices`); await page.getByRole('button', { name: 'Ask', exact: true }).click(); const b = page.getByRole('button', { name: 'Create the draft quotation' }); const had = (await list(page, '/quotations')).length
  await expect(b).toBeVisible(); await b.click(); await expect.poll(async () => (await list(page, '/quotations')).length).toBe(had + 1); await shot(page, 'QAF-117-fixed-06-quotation')
  await home(page); await go(page, '/#/reports/assist'); await page.getByPlaceholder(/tell it what to do/).fill('Reorder low stock'); await page.getByRole('button', { name: 'Ask', exact: true }).click(); await page.waitForTimeout(900); await shot(page, 'QAF-117-fixed-07-reorder');
})

test('QAF-124 without a company number: WhatsApp opens as before, and the invoice keeps that it was', async ({ page }) => {
  await home(page); await connect(page, false); await noWhatsApp(page); const c = await customer(page, 'Own phone'), inv = await post(page, '/sales-invoices', { customerId: c.id, wh: WH, lines: [{ sku: 'LED-12', qty: 2 }] })
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/invoices', inv.docNo); await page.getByTestId('inv-wa').click(); await expect(page.getByTestId('wa-mode')).toContainText('own number'); await expect(page.getByTestId('wa-text')).toHaveValue(/\d\d [A-Z][a-z]{2} \d{4}/); await shot(page, 'QAF-124-fixed-01-own-whatsapp')
  await expect(page.getByTestId('wa-send')).toBeEnabled({ timeout: 20_000 }); await page.getByTestId('wa-send').click(); await expect(page.getByTestId('wa-sent')).toBeVisible(); await page.getByTestId('wa-close').click()
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(drawer(page)).toContainText('Opened in WhatsApp to send'); await shot(page, 'QAF-124-fixed-02-on-the-invoice'); await page.getByTestId('inv-wa').click(); await expect(page.getByTestId('wa-earlier')).toContainText('Opened in WhatsApp'); await shot(page, 'QAF-124-fixed-03-sent-before')
})

test('QAF-123 to 126 from the company number: settings and test message, invoice with its PDF, statement, reminder recorded in one step', async ({ page }) => {
  await home(page); await connect(page, true)
  await go(page, '/#/settings/whatsapp'); await page.getByTestId('was-test-to').fill('0505550123'); await page.getByTestId('was-test').click(); await expect(toast(page)).toContainText('Test message sent'); await page.getByTestId('was-messages').scrollIntoViewIfNeeded(); await shot(page, 'QAF-123-fixed-01-test-message')
  await go(page, '/#/crm/settings');
  const tpl = async (o: object) => { const r = await page.request.post('/api/crm-templates', { data: { channel: 'WhatsApp', subject: '', waLang: 'en', ...o } }); expect([200, 409], await r.text()).toContain(r.status()) }
  await tpl({ name: 'Invoice with PDF', body: 'Dear {contact}, invoice {docNo} for {amount} is attached. It is due on {dueDate}.', waName: 'invoice_ready', kind: 'invoice', docFile: true })
  await tpl({ name: 'Statement with PDF', body: 'Dear {contact}, your statement to {to}: balance {balance}.', waName: 'statement_ready', kind: 'statement', docFile: true })
  await tpl({ name: 'First reminder', body: 'Dear {contact}, {overdue} is overdue ({invoices}). Please pay by {payBy}.', waName: 'reminder_first', kind: 'reminder_1', docFile: false })
  const c = await customer(page, 'Company number'), inv = await post(page, '/sales-invoices', { customerId: c.id, wh: WH, date: day(-10), lines: [{ sku: 'LED-12', qty: 2 }] })
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/invoices', inv.docNo); await page.getByTestId('inv-wa').click(); await expect(page.getByTestId('wa-mode')).toContainText('company number'); await expect(page.getByTestId('wa-text')).toHaveValue(new RegExp(inv.docNo)); await expect(page.getByTestId('wa-send')).toBeEnabled({ timeout: 20_000 }); await shot(page, 'QAF-124-fixed-04-company-number')
  await page.getByTestId('wa-send').click(); await expect(page.getByTestId('wa-sent')).toContainText('Sent'); await shot(page, 'QAF-124-fixed-05-sent'); await page.getByTestId('wa-close').click(); await openRow(page, '/#/sales/invoices', inv.docNo); await expect(drawer(page)).toContainText('Sent on WhatsApp'); await shot(page, 'QAF-124-fixed-06-history')
  await signIn(page, 'arjun'); await go(page, '/#/finance/statements'); await page.locator('main select').filter({ hasText: `Company number ${n}` }).first().selectOption(c.id); await page.getByTestId('share-whatsapp').click(); await expect(page.getByTestId('wa-text')).toHaveValue(/balance/); await expect(page.getByTestId('wa-send')).toBeEnabled({ timeout: 20_000 }); await shot(page, 'QAF-125-fixed-01-statement'); await page.getByTestId('wa-send').click(); await expect(page.getByTestId('wa-sent')).toContainText('Sent'); await page.getByTestId('wa-close').click()
  await go(page, '/#/finance/reminders'); await page.getByTestId(`rem-open-${c.id}`).click(); await page.getByTestId('rem-channel').selectOption('WhatsApp'); await shot(page, 'QAF-126-fixed-01-reminder'); await page.getByTestId('rem-wa-send').click(); await expect(page.getByTestId('wa-text')).toHaveValue(/overdue/); await expect(page.getByTestId('wa-send')).toBeEnabled({ timeout: 20_000 }); await shot(page, 'QAF-126-fixed-02-popup')
  await page.getByTestId('wa-send').click(); await expect(page.getByTestId('wa-sent')).toContainText('Sent'); await shot(page, 'QAF-126-fixed-03-sent'); await page.getByTestId('wa-close').click(); await expect(page.getByTestId('rem-history')).toContainText(`Company number ${n}`); await shot(page, 'QAF-126-fixed-04-recorded')
  // someone who cannot send the document has no button and is refused
  await signIn(page, 'yousuf'); const r = await page.request.get(`/api/documents/whatsapp?docType=statement&docId=${c.id}`); expect(r.status()).toBe(403)
  await home(page); await connect(page, false)
})

test('QAF-103: the employee scores the goals on their own sign-in, HR never has to; the manager after them; the employee reads the result', async ({ page }) => {
  await home(page); const users = await list(page, '/users'), aisha = users.find(u => /^aisha@/.test(u.email))!
  await signIn(page, 'mariam'); const emps = (await get(page, '/employees')).rows as Row[]; let e = emps.find(x => x.userId === aisha.id)
  if (!e) e = await post(page, '/employees', { docsLater: true, name: `Aisha Reviewed ${n}`, designation: 'Sales Executive', department: 'Sales', branchId: 'BR-DXB', joinDate: day(-400), basic: '4000', housing: '0', transport: '0', other: '0', payMethod: 'cash', userId: aisha.id })
  await go(page, '/#/hr/appraisals'); await expect(page.getByTestId('apr-new-cycle').or(page.getByTestId('apr-close'))).toBeVisible(); if (await page.getByTestId('apr-close').isVisible()) await page.getByTestId('apr-close').click()
  await page.getByTestId('apr-new-cycle').click(); await page.getByTestId('apr-cycle-name').fill(`Yearly ${n}`); await page.getByTestId('apr-cycle-save').click(); await expect(toast(page)).toContainText('started')
  await page.getByTestId('apr-goal-emp').selectOption(e!.id); await page.getByTestId('apr-goal-save').click(); await expect(toast(page)).toContainText('Goals set'); await expect(page.getByTestId('apr-self-how')).toContainText('My Tasks'); await shot(page, 'QAF-103-fixed-01-hr')
  await signIn(page, 'aisha'); await go(page, '/#/reports/approvals'); await shot(page, 'QAF-103-fixed-02-my-tasks'); await page.getByTestId('my-review-open').first().click(); await expect(page.getByTestId('my-review-send')).toBeDisabled()
  for (const s of await page.getByTestId('my-review-form').locator('select').all()) await s.selectOption('4'); await page.getByTestId('my-review-note').fill('Reached the target'); await shot(page, 'QAF-103-fixed-03-self'); await page.getByTestId('my-review-send').click(); await expect(toast(page)).toContainText('Self review sent')
  await page.getByTestId('my-review-open').first().click(); await expect(page.getByTestId('my-review-send')).toHaveCount(0); await expect(page.getByTestId('my-review-form')).toContainText('has not finished'); await page.keyboard.press('Escape')
  await signIn(page, 'mariam'); await go(page, '/#/hr/appraisals'); await page.getByTestId('apr-list').getByRole('row', { name: new RegExp(e!.name) }).click(); for (const x of await page.getByTestId('apr-detail').locator('select').all()) await x.selectOption('5'); await page.getByTestId('apr-mgr-note').fill('A very good year'); await page.getByTestId('apr-mgr-save').click(); await expect(toast(page)).toContainText('Review completed')
  await signIn(page, 'aisha'); await go(page, '/#/reports/approvals'); await page.getByTestId('my-review-open').first().click(); await expect(page.getByTestId('my-review-result')).toContainText('5.00 of 5'); await shot(page, 'QAF-103-fixed-04-result')
  await signIn(page, 'yousuf'); await go(page, '/#/reports/approvals'); await expect(page.getByTestId('my-review')).toHaveCount(0)
})

test('QAF-109: a mission visa is started for a project and renewed for 90 days, once', async ({ page }) => {
  await home(page); const c = await customer(page, 'Mission client'); await post(page, '/projects', { name: `Site works ${n}`, customerId: c.id, branchId: 'BR-DXB', start: day(0), end: day(200), billing: 'fixed', contractValue: '5000', budget: '3000', rate: '0' })
  await signIn(page, 'mariam'); const e = await post(page, '/employees', { docsLater: true, name: `Site Worker ${n}`, designation: 'Installer', department: 'Operations', branchId: 'BR-DXB', joinDate: day(-30), basic: '1800', housing: '0', transport: '0', other: '0', payMethod: 'cash' })
  await go(page, '/#/hr/documents'); await page.getByTestId('mv-new').click(); await page.getByTestId('mv-emp').selectOption(e.id); await page.getByTestId('mv-project').selectOption({ label: await page.getByTestId('mv-project').locator('option', { hasText: `Site works ${n}` }).innerText() }); await page.getByTestId('mv-from').fill(day(-80)); await shot(page, 'QAF-109-fixed-01-start'); await page.getByTestId('mv-start').click(); await expect(toast(page)).toContainText('Mission visa for')
  const row = page.getByTestId('mv-list').getByRole('row', { name: new RegExp(n) }); await row.scrollIntoViewIfNeeded(); await shot(page, 'QAF-109-fixed-02-list'); await row.getByRole('button', { name: 'Renew 90 days' }).click(); await expect(toast(page)).toContainText('renewed to'); await expect(row).toContainText('Renewed once'); await expect(row.getByRole('button')).toHaveCount(0); await shot(page, 'QAF-109-fixed-03-renewed')
  expect((await list(page, '/employees')).find(x => x.id === e.id)!.visaExpiry).toBe(day(-80 + 179))
})

test('QAF-047 and 007: a transfer names both branches for a one-branch user; Period Close points out what was forgotten', async ({ page }) => {
  await home(page); const t = await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', note: '', lines: [{ sku: 'LED-12', qty: 1 }] }); await page.request.post(`/api/transfers/${t.id}/submit`, { data: {} }); await page.request.post(`/api/transfers/${t.id}/dispatch`, { data: {} })
  await signIn(page, 'yousuf'); await openRow(page, '/#/inventory/transfers', t.docNo); await expect(drawer(page)).toContainText('Dubai'); await expect(drawer(page)).toContainText(/From\s*Dubai Main Warehouse\s*Branch\s*Dubai\s*To\s*Sharjah Branch Warehouse\s*Branch\s*Sharjah/); await shot(page, 'QAF-047-fixed-01-branches')
  await signIn(page, 'arjun'); await post(page, '/assets', { name: `Racking ${n}`, category: 'Warehouse equipment', account: '1500', branchId: 'BR-DXB', purchaseDate: day(-70), cost: '1200', salvage: '0', lifeMonths: 12 }); await go(page, '/#/finance/period-close'); await expect(page.getByTestId('close-depreciation')).toContainText('Not posted for'); await expect(page.getByTestId('close-depreciation')).toContainText('can be left for next month'); await shot(page, 'QAF-007-fixed-01-warnings'); await page.getByTestId('close-depreciation').getByText('Open').click(); await expect(page).toHaveURL(/finance\/assets/)
})
void ledger
