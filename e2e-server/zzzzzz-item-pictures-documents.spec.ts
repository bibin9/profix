import { readFileSync, writeFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { newTemplate } from '../src/lib/paperTemplate'
import { forgetBranches } from './branch-memory'

/* 31 Dec (client): "while sending a quote or sales order the item picture is needed", and not in the line item. The pictures stand
   beside the document on the screen, and in a part of their own above the signatures on paper, in the PDF and in the web page, as
   sales, finance and the Sharjah storekeeper see them, on a computer and a phone: many items, a service, an item
   without a picture, part quantities and another branch. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 9000 }).catch(() => {}); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const send = async (page: Page, method: 'post' | 'put', path: string, data: object = {}) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const n = String(Date.now()).slice(-6)
const record = async (page: Page, route: string, spec: Row) => {
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${route}`)
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 20_000 })
}
const paper = (page: Page) => page.getByTestId('doc-view').getByTestId('doc-preview')
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
/** Drawn products, as photos of the real size. */
const photo = (page: Page, i: number) => page.evaluate(i => {
  const make = (px: number) => { const c = document.createElement('canvas'), tall = i % 3 === 2; c.width = tall ? px * .5 : px; c.height = i % 3 === 1 ? px * .6 : px; const g = c.getContext('2d')!, w = c.width, h = c.height
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = `hsl(${i * 47} 35% 45%)`; g.fillRect(w * .12, h * .12, w * .76, h * .76); g.fillStyle = '#fffbe8'; g.fillRect(w * .2, h * .2, w * .6, h * .6); g.fillStyle = `hsl(${i * 47} 45% 30%)`; g.beginPath(); g.arc(w / 2, h / 2, Math.min(w, h) * .15, 0, 7); g.fill()
    return c.toDataURL('image/jpeg', .85) }
  return { fileName: `item-${i}.jpg`, picture: make(1000), thumb: make(160) } }, i)

let quote: Row, plain: Row, so: Row, inv: Row, po: Row, trf: Row, dn: Row, ste: Row, grn: Row, enq: Row
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 10_000 })
test.beforeEach(({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })

test('setup (owner): pictures on the items, and documents with them', async ({ page }) => {
  await signIn(page, 'layla')
  const risk = { riskReason: 'Agreed with the owner' }, names = ['Panel light 60 x 60 cm, 4000K', 'Track spotlight 20 W, black', 'Emergency exit sign, double sided, with battery', 'Outdoor bollard 90 cm', 'Cable tray 300 mm, hot dip galvanised', 'Wall switch 2 gang'], mine: string[] = []
  // its own items: the sample items keep no picture, as the item picture tests need them
  const own = async (name: string, i: number, more: object = {}) => { const it = await send(page, 'post', '/items', { name: `${name} ${n}`, uom: 'PCS', salePrice: '45', ...more }); if (i < 7) await send(page, 'post', `/items/${it.sku}/picture`, await photo(page, i)); return it.sku as string }
  const LED = await own('LED panel light 12 W, round', 0), DB = await own('Distribution board, 12 way', 1)
  for (const wh of ['WH-SHJ', 'WH-DXB-MAIN']) await send(page, 'post', '/adjustments', { wh, reason: 'found', lines: [{ sku: LED, qty: 60, unitCost: 7.77 }, { sku: DB, qty: 20, unitCost: 90 }] })
  for (const [i, name] of names.entries()) mine.push(await own(name, i + 2))
  const svc = await send(page, 'post', '/items', { name: `Site survey ${n}`, uom: 'PCS', kind: 'service', salePrice: '250' })
  const lines = [{ sku: LED, qty: 7 }, { sku: DB, qty: 2 }, ...mine.map(sku => ({ sku, qty: 3 })), { sku: svc.sku, qty: 1 }]
  quote = await send(page, 'post', '/quotations', { customerId: 'c5', branchId: 'BR-DXB', date: day(0), validDays: 15, notes: 'Prices are valid for 15 days.', lines })
  plain = await send(page, 'post', '/quotations', { customerId: 'c5', branchId: 'BR-DXB', date: day(0), validDays: 15, notes: '', lines: [{ sku: mine[5], qty: 4 }, { sku: svc.sku, qty: 1 }] })
  enq = await send(page, 'post', '/enquiries', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(0), subject: 'Site lighting', lines: [{ sku: LED, qty: 7 }] })
  const s = await send(page, 'post', '/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', ...risk, lines: [{ sku: LED, qty: 5 }, { sku: DB, qty: 1 }, { sku: svc.sku, qty: 1 }] }); so = s.so ?? s
  await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  dn = (await send(page, 'post', `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })).delivery
  ste = await send(page, 'post', '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: DB, qty: 2, unitCost: 90 }] })
  const g = await send(page, 'post', '/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', date: day(0), deliveryNote: 'DN-77', lines: [{ sku: DB, qty: 4, unitCost: '90', unitPrice: '90' }] }); grn = g.receipt ?? g
  inv = await send(page, 'post', '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: day(0), deliver: true, ...risk, lines: [{ sku: LED, qty: 6 }] })
  po = await send(page, 'post', '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: DB, qty: 10, unitPrice: '140' }] })
  trf = await send(page, 'post', '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Site order', lines: [{ sku: LED, qty: 5 }] })
})

for (const phone of [false, true]) {
  const at = phone ? 'phone' : 'desktop', size = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  /** The pictures beside the open document: this many, all loaded, and none in the lines. */
  const beside = async (page: Page, count: number, name: string) => {
    const pics = page.locator('.drawer').last().getByTestId('doc-pics'); await expect(pics.locator('img')).toHaveCount(count, { timeout: 15_000 })
    await pics.scrollIntoViewIfNeeded(); await expect.poll(() => pics.locator('img').evaluateAll(l => l.every(i => (i as HTMLImageElement).naturalWidth > 0))).toBe(true)
    expect(await pics.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    await expect(page.locator('.drawer').last().locator('table img')).toHaveCount(0); await noSideScroll(page); await shot(page, `${at}-${name}`)
  }
  const onPaper = async (page: Page, button: string, captions: string[], name: string) => {
    await page.getByTestId(button).last().click(); const p = paper(page); await expect(p).toBeVisible(); const part = p.getByTestId('paper-pictures')
    await expect(part.locator('figcaption')).toHaveText(captions.map(c => new RegExp(c))); await expect(p.locator('table img')).toHaveCount(0)
    await expect.poll(() => part.locator('img').evaluateAll(l => l.every(i => (i as HTMLImageElement).naturalWidth > 0))).toBe(true)
    if (await p.locator('.pp-sign').count()) expect((await part.boundingBox())!.y).toBeLessThan((await p.locator('.pp-sign').boundingBox())!.y)
    await part.scrollIntoViewIfNeeded(); await noSideScroll(page); await shot(page, `${at}-${name}`)
  }
  test(`sales (Dubai), ${at}: enquiry, quotation and sales order, the PDF and the web page; nothing where no item has a picture`, async ({ page }) => {
    test.setTimeout(150_000); await page.setViewportSize(size); await signIn(page, 'aisha')
    await record(page, 'sales/enquiries', { kind: 'enquiry', id: enq.id }); await beside(page, 1, '01-enquiry')
    await record(page, 'sales/quotations', { kind: 'quote', id: quote.id }); await beside(page, 7, '02-quotation')
    await page.locator('.drawer').last().getByTestId('doc-pics').getByRole('button').first().click(); await expect(page.locator('.pic-preview img')).toBeVisible(); await shot(page, `${at}-03-larger-picture`); await page.keyboard.press('Escape'); await expect(page.locator('.pic-preview')).toHaveCount(0)
    await onPaper(page, 'quote-print', ['^1\\. ', '^2\\. ', '^3\\. Panel', '^4\\. Track', '^5\\. Emergency', '^6\\. Outdoor', '^7\\. Cable'], '04-quotation-preview')
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('doc-pdf').click()]); const pdf = readFileSync((await d.path())!); expect(pdf.subarray(0, 5).toString()).toBe('%PDF-'); if (SHOTS) writeFileSync(`${SHOTS}/${at}-quotation.pdf`, pdf)
    const [h] = await Promise.all([page.waitForEvent('download'), page.getByTestId('doc-html').click()]); const html = readFileSync((await h.path())!, 'utf8'); expect(html.match(/<figure><span><img src="data:image\/jpeg;base64,/g)).toHaveLength(7); expect(html).not.toContain('/api/item-pictures')
    // for this one document only: without them, then back
    await page.getByTestId('doc-customise').click(); const tick = page.getByTestId('doc-pictures'); await expect(tick).toBeChecked(); await tick.scrollIntoViewIfNeeded(); await shot(page, `${at}-05-customise`)
    await tick.uncheck(); await expect(paper(page).getByTestId('paper-pictures')).toHaveCount(0); await page.getByTestId('doc-reset').click(); await expect(paper(page).getByTestId('paper-pictures')).toHaveCount(1); await expect(page.getByTestId('doc-save-all')).toHaveCount(0)
    await record(page, 'sales/quotations', { kind: 'quote', id: plain.id }); await expect(page.getByTestId('quote-print').last()).toBeVisible(); await expect(page.getByTestId('doc-pics')).toHaveCount(0)
    await page.getByTestId('quote-print').last().click(); await expect(paper(page)).toContainText(plain.docNo); await expect(paper(page).getByTestId('paper-pictures')).toHaveCount(0)
    await page.getByTestId('doc-customise').click(); await expect(page.getByTestId('doc-pictures')).toHaveCount(0)
  })
  test(`finance, ${at}: sales order prints them; the invoice shows them beside it and prints them only when ticked; purchase order`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'arjun')
    await record(page, 'sales/orders', { kind: 'so', id: so.id }); await beside(page, 2, '10-sales-order'); await onPaper(page, 'so-print', ['^1\\. ', '^2\\. '], '11-sales-order-preview')
    await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await beside(page, 1, '12-invoice')
    await page.getByTestId('inv-print').last().click(); await expect(paper(page)).toContainText(inv.docNo); await expect(paper(page).getByTestId('paper-pictures')).toHaveCount(0)
    await page.getByTestId('doc-customise').click(); await page.getByTestId('doc-pictures').check(); await expect(paper(page).getByTestId('paper-pictures').locator('img')).toHaveCount(1)
    await record(page, 'procurement/orders', { kind: 'po', id: po.id }); await beside(page, 1, '13-purchase-order')
  })
  test(`stock (Sharjah storekeeper), ${at}: delivery note, transfer, stock entry and goods receipt show them beside the lines`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'yousuf')
    await page.goto('/#/sales/delivery-notes'); await page.locator('main tbody tr', { hasText: dn.docNo }).first().locator('td').first().click(); await beside(page, 1, '20-delivery-note')
    await record(page, 'inventory/transfers', { kind: 'transfer', id: trf.id }); await beside(page, 1, '21-transfer')
    await record(page, 'inventory/adjustments', { kind: 'ste', id: ste.id }); await beside(page, 1, '22-stock-entry')
    await record(page, 'procurement/goods-receipts', { kind: 'grn', id: grn.id }); await beside(page, 1, '23-goods-receipt')
  })
}

test('owner: saves another document type with pictures for everyone; the designer has its own tick', async ({ page }) => {
  test.setTimeout(120_000); await page.setViewportSize({ width: 1440, height: 900 }); await signIn(page, 'layla')
  await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await page.getByTestId('inv-print').last().click(); await page.getByTestId('doc-customise').click(); await page.getByTestId('doc-pictures').check(); await page.getByTestId('doc-save-all').click()
  await expect.poll(async () => (await (await page.request.get('/api/company')).json()).features.paper?.pictures).toEqual(['quotation', 'sales-order', 'tax-invoice'])
  await signIn(page, 'aisha'); await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await page.getByTestId('inv-print').last().click(); await expect(paper(page).getByTestId('paper-pictures').locator('img')).toHaveCount(1)
  await signIn(page, 'layla'); const c = (await (await page.request.get('/api/company')).json()).features.paper
  await send(page, 'put', '/company/paper', { ...c, pictures: ['quotation', 'sales-order'] })
  await send(page, 'put', '/company/print-templates/t-pics', { ...newTemplate('Quotation with pictures', 'logo-right'), rev: 0 }); await send(page, 'put', '/company/print-template-use', { use: { quotation: 't-pics' } })
  await page.goto('/#/settings/print-templates'); await page.reload(); await page.getByTestId('tp-edit-t-pics').click(); await page.getByTestId('td-kind').selectOption('quotation')
  await page.getByTestId('td-tab-columns').click(); const tick = page.getByTestId('td-pictures'); await tick.scrollIntoViewIfNeeded(); await shot(page, 'desktop-30-designer')
  await expect(page.getByTestId('td').locator('.pp-pics figure')).toHaveCount(2); await tick.uncheck(); await expect(page.getByTestId('td').locator('.pp-pics figure')).toHaveCount(0); await tick.check(); await page.getByTestId('td-save').click(); await expect.poll(async () => (await (await page.request.get('/api/company')).json()).features.paperTemplates.find((t: Row) => t.id === 't-pics').layout.pictures).toBe(true)
  // a real quotation on the template
  await record(page, 'sales/quotations', { kind: 'quote', id: quote.id }); await page.getByTestId('quote-print').last().click(); await expect(paper(page).locator('.pp.tpl')).toHaveCount(1); await expect(paper(page).getByTestId('paper-pictures').locator('img')).toHaveCount(7)
  await paper(page).getByTestId('paper-pictures').scrollIntoViewIfNeeded(); await shot(page, 'desktop-31-quotation-on-template')
  await page.request.delete('/api/company/print-templates/t-pics')
})
