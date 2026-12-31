import { readFileSync } from 'node:fs'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { addBlock, newTemplate, type PaperLayout } from '../src/lib/paperTemplate'
import { forgetBranches } from './branch-memory'

/* 31 Dec (client): documents on the company's own print templates, as each role sees them: sales in Dubai, finance, the Sharjah
   storekeeper and HR, with a service line, part quantities and another branch, on a computer and a phone, on the printer page, in
   the PDF and in the web page. A type without a template keeps the standard design, nobody without the settings right can change a
   template, and deleting one takes its documents back to the standard design. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const LOGO = `data:image/png;base64,${readFileSync(new URL('../server/assets/delmon-logo.png', import.meta.url)).toString('base64')}`
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) { await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 9000 }).catch(() => {}); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const send = async (page: Page, method: 'post' | 'put', path: string, data: object = {}) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const n = String(Date.now()).slice(-6)
const record = async (page: Page, route: string, spec: Row) => {
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${route}`)
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 20_000 })
}
const view = (page: Page) => page.getByTestId('doc-view')
const paper = (page: Page) => view(page).getByTestId('doc-preview')
const box = async (l: Locator) => (await l.boundingBox())!
/** Nothing on the page is wider than the paper, and no part lies over another. */
const neat = async (sheet: Locator, what = '') => {
  const wrong = await sheet.evaluate(h => { const r = h.shadowRoot!, pp = r.querySelector('.pp')!.getBoundingClientRect(), all = Array.from(r.querySelectorAll<HTMLElement>('[data-b]')).filter(e => e.getClientRects().length).map(e => ({ id: e.dataset.b!, b: e.getBoundingClientRect() }))
    const out = all.filter(x => x.b.right > pp.right + 1 || x.b.left < pp.left - 1).map(x => `${x.id} leaves the page`)
    for (const e of Array.from(r.querySelectorAll<HTMLElement>('.pt-b, .pt-b td, .pt-b dd'))) if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth) out.push(`${e.className || e.tagName} spills: ${e.textContent!.slice(0, 40)}`)
    for (const [i, a] of all.entries()) for (const c of all.slice(i + 1)) if (Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left) > 1 && Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top) > 1) out.push(`${a.id} over ${c.id}`)
    return out })
  expect.soft(wrong, what).toEqual([])
}
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)

let quote: Row, so: Row, dn: Row, inv: Row, cn: Row, po: Row, trf: Row, pick: Row, shjDn: Row, rec: Row
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 10_000 })
test.beforeEach(({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })

test('setup (owner): a logo, and documents with a service line, part quantities and the Sharjah branch', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await get(page, '/company'), risk = { riskReason: 'Agreed with the owner' }
  await send(page, 'put', '/company', { version: c.version, name: c.name, legalName: c.legalName, trn: c.trn, address: 'Warehouse 12, Al Quoz Industrial 3, Dubai', phone: '+971 4 555 0100', email: 'accounts@marwacoast.example', printBank: 'Emirates NBD\nIBAN AE07 0331 2345 6789 0123 456', printNotes: 'Goods sold are not taken back after 7 days.', logoUrl: LOGO })
  const svc = await send(page, 'post', '/items', { name: `Site survey ${n}`, uom: 'PCS', kind: 'service', salePrice: '250' })
  quote = await send(page, 'post', '/quotations', { customerId: 'c5', branchId: 'BR-DXB', date: day(0), validDays: 15, notes: '', lines: [{ sku: 'LED-12', qty: 7 }, { sku: svc.sku, qty: 1 }] })
  const s = await send(page, 'post', '/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', ...risk, lines: [{ sku: 'LED-12', qty: 5 }, { sku: svc.sku, qty: 1 }] }); so = s.so ?? s
  await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  dn = (await send(page, 'post', `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })).delivery
  inv = await send(page, 'post', '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: day(0), deliver: true, ...risk, lines: [{ sku: 'LED-12', qty: 6 }, { sku: svc.sku, qty: 1 }] })
  cn = (await send(page, 'post', `/sales-invoices/${inv.id}/credit-note`, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).creditNote
  rec = await send(page, 'post', '/customer-receipts', { customerId: 'c5', date: day(0), bankAccount: '1110', amount: '100', branchId: 'BR-DXB' })
  po = await send(page, 'post', '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 10, unitPrice: '140' }] }); await send(page, 'post', `/purchase-orders/${po.id}/confirm`)
  await send(page, 'post', '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 60, unitCost: 7.77 }] })
  trf = await send(page, 'post', '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Site order', vehicle: 'Truck 4471', driver: 'Imran Khan', lines: [{ sku: 'LED-12', qty: 5 }] }); await send(page, 'post', `/transfers/${trf.id}/dispatch`, { vehicle: 'Truck 4471', driver: 'Imran Khan' })
  const t = await send(page, 'post', '/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', ...risk, lines: [{ sku: 'LED-12', qty: 4 }] }), shj = t.so ?? t; await page.request.post(`/api/sales-orders/${shj.id}/confirm`, { data: {} })
  const p = await send(page, 'post', '/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', ...risk, lines: [{ sku: 'LED-12', qty: 3 }] }); await page.request.post(`/api/sales-orders/${(p.so ?? p).id}/confirm`, { data: {} })
  pick = await send(page, 'post', '/pick-lists', { wh: 'WH-SHJ', soIds: [(p.so ?? p).id] })
  shjDn = (await send(page, 'post', `/sales-orders/${shj.id}/deliver`, {})).delivery
  // the templates themselves are made on the screen in zzzzzz-print-templates
  const make = (id: string, name: string, preset: string, use: string[], change: (l: PaperLayout) => Partial<PaperLayout> = () => ({})) => { const t = newTemplate(name, preset); return send(page, 'put', `/company/print-templates/${id}`, { ...t, rev: 0, layout: { ...t.layout, ...change(t.layout) }, use }) }
  await make('invoice-right', 'Invoice, logo on the right', 'logo-right', ['tax-invoice', 'credit-note'], l => ({ font: 'roboto', labels: { 'party:label': 'Sold to', 'facts:Due date': 'Pay by', 'col:qty': 'Quantity' }, texts: { text1: 'Quote {Number} when you pay.' }, rows: addBlock(l.rows, 'text1') }))
  await make('quotation-centre', 'Quotation, centred', 'centre', ['quotation', 'statement'])
  await make('store-boxed', 'Store and buying', 'boxed', ['delivery-note', 'pick-list', 'transfer-note', 'purchase-order', 'payslip', 'receipt'])
})

for (const phone of [false, true]) {
  const at = phone ? 'phone' : 'desktop', size = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const opens = async (page: Page, button: string, name: string, template: string | null, texts: string[]) => {
    await page.getByTestId(button).last().click(); const p = paper(page); await expect(p).toBeVisible()
    if (template) await expect(p.locator('.pp.tpl')).toHaveCount(1); else await expect(p.locator('.pp.tpl')).toHaveCount(0)
    for (const x of texts) await expect(p).toContainText(x)
    if (template) await neat(p)
    await noSideScroll(page); await shot(page, `${at}-${name}`)
  }
  test(`sales (Dubai), ${at}: quotation and invoice on their own templates, the order on the standard design; no way to change them`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'aisha')
    await record(page, 'sales/quotations', { kind: 'quote', id: quote.id }); await opens(page, 'quote-print', '20-sales-quotation', 'centre', [quote.docNo, `Site survey ${n}`, '7'])
    const p = paper(page), logo = await box(p.locator('.pt-logo img')), sheet = await box(p); expect(Math.abs(logo.x + logo.width / 2 - sheet.x - sheet.width / 2)).toBeLessThan(6)
    await page.getByTestId('doc-customise').click(); await expect(page.getByTestId('doc-template')).toBeVisible(); await expect(page.getByTestId('doc-template-edit')).toHaveCount(0); await expect(page.getByTestId('doc-save-all')).toHaveCount(0); await shot(page, `${at}-21-customise-one-document`)
    // another template for this one document only
    await page.getByTestId('doc-template').selectOption(''); await expect(p.locator('.pp.tpl')).toHaveCount(0); await page.getByTestId('doc-reset').click(); await expect(p.locator('.pp.tpl')).toHaveCount(1); await page.getByTestId('doc-close').click()
    await record(page, 'sales/orders', { kind: 'so', id: so.id }); await opens(page, 'so-print', '22-sales-order-standard', null, [so.docNo]); await page.getByTestId('doc-close').click()
    await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await opens(page, 'inv-print', '23-sales-invoice', 'right', [inv.docNo, 'Sold to', 'Pay by', 'Quantity', `Quote ${inv.docNo} when you pay.`, 'IBAN AE07', 'not taken back after 7 days'])
    const l2 = await box(paper(page).locator('.pt-logo img')), s2 = await box(paper(page)); expect(l2.x).toBeGreaterThan(s2.x + s2.width / 2)
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('doc-pdf').click()]); expect(readFileSync((await d.path())!).subarray(0, 5).toString()).toBe('%PDF-'); expect(readFileSync((await d.path())!, 'latin1').match(/\/Type \/Page\b/g)).toHaveLength(1); if (SHOTS && !phone) await d.saveAs(`${SHOTS}/invoice.pdf`)
    const [h] = await Promise.all([page.waitForEvent('download'), page.getByTestId('doc-html').click()]); const html = readFileSync((await h.path())!, 'utf8'); expect(html).toContain('data:font/woff2'); expect(html).toMatch(/@font-face[^}]*Roboto/)
    await page.getByTestId('doc-close').click()
  })
  test(`finance, ${at}: credit note, receipt, statement and purchase order on their templates`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'arjun')
    // two of the five ordered
    await page.goto('/#/sales/delivery-notes'); await page.locator('main tbody tr', { hasText: dn.docNo }).first().locator('td').first().click(); await opens(page, 'dn-print', '29-finance-part-delivery', 'boxed', [dn.docNo, '2 PCS']); await page.getByTestId('doc-close').click()
    await record(page, 'sales/returns', { kind: 'srn', id: cn.id }); await opens(page, 'srn-print', '30-finance-credit-note', 'right', [cn.docNo, 'Tax Credit Note']); await page.getByTestId('doc-close').click()
    await record(page, 'finance/receipts', { kind: 'payment', id: rec.id }); await opens(page, 'receipt-print', '31-finance-receipt', 'boxed', [rec.docNo, '100.00']); await page.getByTestId('doc-close').click()
    await record(page, 'crm/customers', { kind: 'profile', of: { type: 'customers', id: 'c5' } }); const st = page.getByTestId('party-statement'); if (!(await st.isVisible())) await page.locator('.drawer').last().getByRole('button', { name: /^More/ }).first().click(); await st.click()
    const p = page.getByTestId('party-statement-popup').getByTestId('doc-preview'); await expect(p.locator('.pp.tpl')).toHaveCount(1); await neat(p); await noSideScroll(page); await shot(page, `${at}-32-finance-statement`)
    await page.getByTestId('st-type-outstanding').click(); await expect(p.locator('.pp[data-doc=outstanding]')).toHaveCount(1); await expect(p.locator('.pp.tpl')).toHaveCount(0); await page.getByTestId('doc-close').click()
    await record(page, 'procurement/orders', { kind: 'po', id: po.id }); await printed(page, 'po-print', 'purchase-order', `${at}-33-finance-purchase-order`, [po.docNo, '1,470.00', 'Total including VAT'])
  })
  test(`stock (Sharjah storekeeper), ${at}: delivery note, transfer note and pick list, quantities only`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'yousuf')
    await page.goto('/#/sales/delivery-notes'); await page.locator('main tbody tr', { hasText: shjDn.docNo }).first().locator('td').first().click(); await opens(page, 'dn-print', '40-store-delivery-note', 'boxed', [shjDn.docNo, 'Delivery Note']); await expect(paper(page)).not.toContainText('AED'); await page.getByTestId('doc-close').click()
    await record(page, 'inventory/transfers', { kind: 'transfer', id: trf.id }); await printed(page, 'trq-print', 'transfer-note', `${at}-41-store-transfer-note`, [trf.docNo, 'Truck 4471', 'Imran Khan'])
    await page.goto('/#/inventory/pick-lists'); await page.locator('main tbody tr', { hasText: pick.docNo }).first().click(); await printed(page, 'pick-print', 'pick-list', `${at}-42-store-pick-list`, [pick.docNo, 'To pick'])
  })
}
/** A page that goes straight to the printer: what the printer gets, on the template. */
async function printed(page: Page, button: string, kind: string, name: string, texts: string[]) {
  await page.getByTestId(button).last().click()
  const f = page.getByTestId('print-frame').last(); await expect(f).toHaveAttribute('data-doc', kind)
  const html = await f.evaluate(x => (x as HTMLIFrameElement).contentDocument!.documentElement.outerHTML)
  const p2 = await page.context().newPage(); await p2.setViewportSize({ width: 794, height: 1123 }); await p2.setContent(`<!doctype html>${html}`)
  await expect(p2.locator('.pp.tpl')).toHaveCount(1); await expect(p2.locator('.pt-logo img')).toHaveCount(1); for (const t of texts) await expect(p2.locator('body')).toContainText(t)
  expect(await p2.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(794); await shot(p2, name); await p2.close()
}

test('the other roles see the templates at most: nobody without the settings right can make, change or choose one', async ({ page }) => {
  test.setTimeout(120_000)
  for (const who of ['aisha', 'arjun', 'yousuf', 'mariam']) {
    await signIn(page, who); await page.goto('/#/settings/print-templates'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(600)
    await expect(page.getByTestId('tp-new'), who).toHaveCount(0); await expect(page.locator('[data-testid^=tp-edit-], [data-testid^=tp-delete-]'), who).toHaveCount(0)
    for (const s of await page.locator('[data-testid^=tp-use-]').all()) await expect(s).toBeDisabled()
    await shot(page, `50-${who}-print-templates`)
  }
})

test('owner: from a document to its template; deleting it takes the documents back to the standard design', async ({ page }) => {
  await signIn(page, 'layla')
  await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await page.getByTestId('inv-print').last().click(); await page.getByTestId('doc-customise').click(); await page.getByTestId('doc-template-edit').click()
  await expect(page.getByTestId('td-name')).toHaveValue('Invoice, logo on the right'); await shot(page, '80-from-the-document'); await page.getByTestId('doc-close').click()
  const card = page.locator('.tp-card', { hasText: 'Invoice, logo on the right' }); await card.getByRole('button', { name: /^Delete/ }).click(); await expect(page.getByTestId('tp-delete')).toContainText('Tax Invoice and Tax Credit Note will print on the standard design again.'); await shot(page, '81-delete-asks'); await page.getByTestId('tp-delete-keep').click(); await expect(card).toHaveCount(1)
  await card.getByRole('button', { name: /^Delete/ }).click(); await page.getByTestId('tp-delete-yes').click(); await expect(card).toHaveCount(0); await expect(page.getByTestId('tp-use-tax-invoice')).toHaveValue('')
  await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await page.getByTestId('inv-print').last().click(); await expect(paper(page).locator('.pp')).toHaveCount(1); await expect(paper(page).locator('.pp.tpl')).toHaveCount(0); await shot(page, '82-standard-again')
})
