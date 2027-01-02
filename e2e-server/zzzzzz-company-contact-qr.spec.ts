import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { fullDetails } from './party-helpers'

/* 2 Jan (client): the company's address, phone, email and a QR code stand on its documents where the company wants them: on the
   standard design under Customise, and on a print template as parts of the page. As owner, sales, finance and the Sharjah
   storekeeper, on a computer and a phone, with a part delivery, a service line and another branch. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), path + await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const drawer = (page: Page) => page.locator('.drawer').last()
const sheet = (page: Page) => page.getByTestId('doc-preview')
const openDoc = async (page: Page, list: string, no: string, btn: string) => {
  await page.goto('about:blank'); await page.goto(list); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const b = page.getByRole('combobox', { name: 'Branch' })
  for (const label of ['All branches', 'Dubai']) if (await b.count() && await b.locator('option', { hasText: label }).count()) { await b.selectOption({ label }); break }
  const card = page.getByRole('button', { name: `Open ${no}`, exact: true }), row = page.getByRole('row', { name: new RegExp(no) }).first()
  await expect(card.or(row).first()).toBeVisible(); if (await card.isVisible()) await card.click(); else await row.locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
  const go = drawer(page).getByTestId(btn); if (!await go.isVisible()) await drawer(page).getByRole('button', { name: 'More', exact: true }).click()
  await page.getByTestId(btn).last().click(); await expect(sheet(page)).toBeVisible()
}
const at = async (page: Page, k: string, spot: string) => { await page.getByTestId(`doc-contact-${k}`).selectOption(spot) }
/** Nothing on the page stands outside it, and the code is square and large enough to scan (25 mm of a 210 mm page). */
const neat = async (page: Page, host = 'doc-preview') => expect(await page.getByTestId(host).evaluate(h => { const r = h.shadowRoot!, p = r.querySelector('.pp')!.getBoundingClientRect(), out = [...r.querySelectorAll('.pp *')].filter(x => { const b = x.getBoundingClientRect(); return b.width > 0 && (b.right > p.right + 1 || b.left < p.left - 1) }).length
  const q = r.querySelector('.cq svg')?.getBoundingClientRect(); return { out, code: !q || Math.abs(q.width - q.height) < 2 && q.width / p.width > 24 / 210 } })).toEqual({ out: 0, code: true })
let co: Row, quote: Row, dn: Row, inv: Row, rcpt: Row, jv: Row, grn: Row
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 15_000 })
test.beforeEach(() => forgetBranches())

test('setup (owner): a quotation with a service line, a part delivery from Sharjah, an invoice, a receipt, a goods receipt and a journal', async ({ page }) => {
  await signIn(page, 'layla'); const was = await (await page.request.get('/api/company')).json()
  co = { address: 'Warehouse 12, Al Quoz Industrial Area 3, Dubai', phone: '+971 4 555 0123', email: 'sales@delmon.example' }
  const put = await page.request.put('/api/company', { data: { version: was.version, name: was.name, legalName: was.legalName, trn: was.trn, logoUrl: was.logoUrl, ...co } }); expect(put.status(), await put.text()).toBe(200)
  const risk = { riskReason: 'Agreed' }, c = await post(page, '/customers', { ...fullDetails(), name: 'Creek Marina Interiors LLC', creditDays: 30, creditLimit: '0' }), s = await post(page, '/suppliers', { ...fullDetails(), name: 'Deira Lamps Co.', creditDays: 30 })
  quote = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', date: today(), validDays: 15, notes: '', lines: [{ sku: 'LED-12', qty: 2 }, { sku: 'DB-12W', qty: 1 }] })
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 20, unitCost: 10 }] })
  const o = await post(page, '/sales-orders', { customerId: c.id, wh: 'WH-SHJ', ...risk, lines: [{ sku: 'LED-12', qty: 5 }] }), so = o.so ?? o; await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  dn = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })).delivery
  inv = await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', deliver: true, ...risk, lines: [{ sku: 'LED-12', qty: 2 }] })
  rcpt = await post(page, '/customer-receipts', { customerId: c.id, bankAccount: '1110', amount: '10', branchId: 'BR-DXB' })
  grn = await post(page, '/goods-receipts', { supplierId: s.id, wh: 'WH-DXB-MAIN', deliveryNote: 'D-1', lines: [{ sku: 'LED-12', qty: '3', unitCost: '20' }] })
  jv = await post(page, '/journals', { branchId: 'BR-DXB', date: today(), narration: 'Office rent', lines: [{ account: '6100', debit: '90', credit: '0' }, { account: '1110', debit: '0', credit: '90' }] })
})

test('owner: each detail and the code go where they are put, on an invoice; the address cannot leave a tax invoice; saved for everyone', async ({ page }) => {
  await signIn(page, 'layla'); await openDoc(page, '/#/sales/invoices', inv.docNo, 'inv-print')
  await expect(sheet(page).locator('.cq')).toHaveCount(0); await expect(sheet(page).locator('.cq-foot')).toHaveCount(0); await page.getByTestId('doc-customise').click(); await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
  await page.getByTestId('doc-contact').scrollIntoViewIfNeeded(); await shot(page, '01-owner-invoice-as-today')
  await at(page, 'qr', 'top'); await expect(sheet(page).locator('.cq-top .cq')).toHaveAttribute('data-contact-qr', /BEGIN:VCARD/); await expect(sheet(page).locator('[data-qr]')).toHaveCount(1); await neat(page); await shot(page, '02-owner-code-beside-the-name')
  await at(page, 'qr', 'side'); await at(page, 'phone', 'side'); await at(page, 'email', 'side'); await neat(page); await expect(sheet(page).locator('.cq-side')).toContainText(co.email); await shot(page, '03-owner-top-other-side')
  await at(page, 'address', 'off'); await expect(page.getByTestId('doc-contact-law')).toContainText('keeps your address'); await expect(sheet(page).locator('.pp-co')).toContainText(co.address)
  await at(page, 'address', 'left'); await at(page, 'phone', 'center'); await at(page, 'email', 'center'); await at(page, 'qr', 'right')
  await page.getByTestId('doc-qr-opens').selectOption('link'); await expect(page.getByTestId('doc-qr-problem')).toBeVisible(); await expect(sheet(page).locator('.cq')).toHaveCount(0)
  await page.getByTestId('doc-qr-to').fill('not a link'); await expect(page.getByTestId('doc-qr-problem')).toContainText('not a web address')
  await page.getByTestId('doc-qr-to').fill('www.delmon.example/pay'); await expect(page.getByTestId('doc-qr-problem')).toHaveCount(0); await page.getByTestId('doc-qr-words').fill('Scan to visit our shop')
  await expect(sheet(page).locator('.cq-foot .right .cq')).toHaveAttribute('data-contact-qr', 'https://www.delmon.example/pay'); await neat(page)
  await sheet(page).locator('.cq-foot').scrollIntoViewIfNeeded(); await shot(page, '04-owner-bottom-of-the-page')
  for (const look of ['band', 'letterhead', 'plain', 'cards']) { await page.getByTestId(`doc-look-${look}`).check(); await at(page, 'qr', 'side'); await neat(page); await at(page, 'qr', 'top'); await neat(page); if (look === 'band') { await sheet(page).locator('.pp-head').scrollIntoViewIfNeeded(); await shot(page, '05-owner-colour-header') } await at(page, 'qr', 'right') }
  await page.getByTestId('doc-save-all').click(); await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('doc-pdf').click()]); if (SHOTS) await d.saveAs(`${SHOTS}/invoice.pdf`)
})

for (const [who, role, docs] of [
  ['aisha', 'sales', () => [['/#/sales/quotations', quote.docNo, 'quote-print', 'quotation']]],
  ['arjun', 'finance', () => [['/#/finance/receipts', rcpt.docNo, 'receipt-print', 'receipt'], ['/#/procurement/receipts', grn.docNo, 'grn-print', 'goods-receipt'], ['/#/finance/journal', jv.docNo ?? jv.no, 'journal-print', 'journal']]],
  ['yousuf', 'storekeeper', () => [['/#/sales/delivery-notes', dn.docNo, 'dn-print', 'delivery-note']]],
] as [string, string, () => string[][]][]) test(`${role}: the documents follow it; only an administrator saves a change for everyone`, async ({ page }) => {
  await signIn(page, who)
  for (const [list, no, btn, name] of docs()) {
    await openDoc(page, list!, no!, btn!); const foot = sheet(page).locator('.cq-foot')
    await expect(foot.locator('.left')).toContainText(co.address); await expect(foot.locator('.center')).toContainText(co.phone); await expect(foot.locator('.right')).toContainText('Scan to visit our shop'); await expect(sheet(page).locator('.pp-head')).not.toContainText(co.email); await neat(page)
    await foot.scrollIntoViewIfNeeded(); await shot(page, `06-${role}-${name}`)
  }
  await page.getByTestId('doc-customise').click(); await at(page, 'qr', 'off'); await expect(sheet(page).locator('.cq')).toHaveCount(0); await expect(page.getByTestId('doc-reset')).toBeVisible(); await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
})

test('owner, phone: the same choices without anything cut or spilling; a WhatsApp code', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); await openDoc(page, '/#/sales/quotations', quote.docNo, 'quote-print')
  await sheet(page).locator('.cq-foot').scrollIntoViewIfNeeded(); await shot(page, '07-phone-document'); await neat(page)
  await page.getByTestId('doc-customise').click(); await page.getByTestId('doc-qr-opens').selectOption('whatsapp'); await page.getByTestId('doc-qr-to').fill('050 123 4567'); await expect(sheet(page).locator('.cq')).toHaveAttribute('data-contact-qr', 'https://wa.me/971501234567')
  await page.getByTestId('doc-contact').evaluate(e => e.scrollIntoView({ block: 'start' })); await shot(page, '08-phone-choices'); await page.getByTestId('doc-qr-to').evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, '09-phone-code')
  const box = page.getByTestId('doc-custom'); expect(await box.evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(1); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test('owner: a template has them as parts to place, each printed once, with a code of its own; the invoice uses it', async ({ page }) => {
  test.setTimeout(120_000); await signIn(page, 'layla'); await page.goto('/#/settings/print-templates'); await page.getByTestId('tp-new').click(); await page.getByTestId('tp-new-name').fill('Invoice with our QR'); await page.getByTestId('tp-kind-tax-invoice').check(); await page.getByTestId('tp-new-save').click()
  const p = page.getByTestId('td-page'); await expect(p).toBeVisible()
  for (const k of ['address', 'phone', 'email', 'contactqr']) { await page.getByTestId(`td-add-${k}`).click(); await expect(page.getByTestId('td-part')).toBeVisible(); if (k !== 'contactqr') { if (k !== 'address') await page.getByTestId('td-move-beside').click(); await page.getByTestId('td-back').click() } }
  await expect(p.locator('.pt-company')).not.toContainText(co.email); await expect(p.locator('.pt-email')).toContainText(co.email); await expect(page.getByTestId('td-tax')).toHaveCount(0)
  await page.getByTestId('td-align-right').click(); await page.getByTestId('td-size').fill('130'); await page.getByTestId('td-qr-opens').selectOption('whatsapp'); await page.getByTestId('td-qr-to').fill('+971 50 765 4321'); await neat(page, 'td-page')
  await p.locator('.pt-contactqr').scrollIntoViewIfNeeded(); await shot(page, '10-owner-template-designer')
  // dragged up beside the title
  const from = (await p.locator('.cq').boundingBox())!; await page.mouse.move(from.x + 20, from.y + 20); await page.mouse.down(); await p.locator('.pt-number').evaluate(e => e.scrollIntoView({ block: 'center' })); const to = (await p.locator('.pt-number').boundingBox())!
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 2, { steps: 12 }); await page.mouse.up(); expect(await p.evaluate(h => h.shadowRoot!.querySelector('.pt-number')!.closest('.pt-row') === h.shadowRoot!.querySelector('.pt-contactqr')!.closest('.pt-row'))).toBe(true); await neat(page, 'td-page'); await shot(page, '11-owner-template-dragged')
  await page.getByTestId('td-save').click(); await expect(page.locator('.toast').last()).toContainText('saved'); await page.getByTestId('doc-close').click()
  await openDoc(page, '/#/sales/invoices', inv.docNo, 'inv-print'); await expect(sheet(page).locator('.cq')).toHaveAttribute('data-contact-qr', 'https://wa.me/971507654321'); await neat(page)
  await page.getByTestId('doc-customise').click(); await expect(page.getByTestId('doc-contact')).toHaveCount(0); await shot(page, '12-owner-invoice-on-template')
  await openDoc(page, '/#/sales/quotations', quote.docNo, 'quote-print'); await expect(sheet(page).locator('.cq')).toHaveAttribute('data-contact-qr', 'https://www.delmon.example/pay')
})

test('sales: a till receipt ends with the code', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/settings/company'); await page.getByTestId('industry-retail').click(); await expect(page.getByTestId('industry-retail')).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/#/sales/pos'); await page.getByTestId('pos-till-name').fill('Showroom till'); await page.getByTestId('pos-till-wh').selectOption('WH-DXB-AQZ'); await page.getByTestId('pos-till-add').click(); await expect(page.getByTestId('pos-newtill')).toHaveCount(0)
  await signIn(page, 'aisha'); await page.goto('/#/sales/pos'); await page.getByTestId('pos-float').fill('100'); await page.getByTestId('pos-open').click(); await page.getByTestId('pos-scan').fill('BLB-09'); await page.getByTestId('pos-scan').press('Enter'); await page.getByTestId('pos-cash').fill('100'); await page.getByTestId('pos-charge').click()
  await page.getByTestId('pos-last').getByRole('button', { name: 'Receipt' }).click()
  const html = await page.getByTestId('print-frame').last().evaluate(x => (x as HTMLIFrameElement).contentDocument!.documentElement.outerHTML), slip = await page.context().newPage(); await slip.setViewportSize({ width: 340, height: 620 }); await slip.setContent(html)
  await expect(slip.locator('[data-contact-qr]')).toHaveCount(1); await expect(slip.locator('[data-contact-qr]')).toHaveAttribute('data-contact-qr', 'https://www.delmon.example/pay'); expect(await slip.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); await shot(slip, '15-sales-till-receipt'); await slip.close()
})

test('owner: the designer on a phone, and the choices in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); await page.goto('/#/settings/print-templates'); await page.locator('[data-testid^="tp-edit-"]').first().click(); await page.getByTestId('td-part-contactqr').click(); await page.getByTestId('td-qr-opens').scrollIntoViewIfNeeded(); await shot(page, '13-phone-designer')
  const box = page.getByTestId('td-panel'); expect(await box.evaluate(b => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(1)
  await page.evaluate(() => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') ?? '{}'), lang: 'ar' })))
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('about:blank'); await page.goto('/?panel=' + encodeURIComponent(JSON.stringify({ kind: 'quote', id: quote.id })) + '#/sales/quotations'); await page.getByTestId('quote-print').last().click()
  await page.getByTestId('doc-customise').click(); await page.getByTestId('doc-contact').scrollIntoViewIfNeeded(); await expect(page.getByTestId('doc-contact')).toContainText('بيانات الاتصال ورمز QR'); await shot(page, '14-owner-arabic')
  // the other files find the standard design again
  const c = await (await page.request.get('/api/company')).json(); for (const t of c.features.paperTemplates ?? []) await page.request.delete(`/api/company/print-templates/${t.id}`)
  const { contact: _, ...paper } = c.features.paper; expect((await page.request.put('/api/company/paper', { data: paper })).status()).toBe(200)
})
