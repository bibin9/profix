import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 26 Dec ("we can add company logo in every documents to"): the logo saved in Company Profile is on every document that is
   printed, saved as PDF or exported: buying, stock, books, people's profiles, pick lists, transfer notes and printed reports.
   As owner, finance, purchase and the Sharjah storekeeper, on a computer and a phone; with a line that is no stock item, part quantities
   and another branch; and the same pages in good order when no logo is set. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const LOGO = `data:image/png;base64,${readFileSync(new URL('../server/assets/delmon-logo.png', import.meta.url)).toString('base64')}`
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }) }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const send = async (page: Page, method: 'post' | 'put', path: string, data: object = {}) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const setLogo = async (page: Page, logoUrl: string) => { const c = await get(page, '/company'); await send(page, 'put', '/company', { version: c.version, name: 'Delmon Trading LLC', legalName: 'Delmon Trading LLC', trn: c.trn, address: c.address, phone: c.phone, email: c.email, logoUrl }) }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const n = String(Date.now()).slice(-6)
/** Open one record's panel by its own address. */
const record = async (page: Page, route: string, spec: Row) => {
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${route}`)
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 20_000 })
}
const view = (page: Page) => page.getByTestId('doc-view')
/** The document opens in the viewer with the logo, one time, and what it must say; nothing is wider than a phone. */
const paper = async (page: Page, button: string, name: string, texts: (string | RegExp)[], logo = true) => {
  await page.getByTestId(button).last().click()
  const v = view(page); await expect(v).toBeVisible()
  const logoImg = v.locator('img.pp-logo'); await expect(logoImg).toHaveCount(logo ? 1 : 0)
  if (logo) expect(await logoImg.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().height > 0)).toBe(true)
  for (const t of texts) await expect(v).toContainText(t)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, name)
  await page.getByTestId('doc-close').click()
}
/** A page that goes straight to the printer: what the printer gets. */
const printed = async (page: Page, kind: string, name: string, texts: string[], logo = true) => {
  const f = page.getByTestId('print-frame').last(); await expect(f).toHaveAttribute('data-doc', kind)
  const html = await f.evaluate(x => (x as HTMLIFrameElement).contentDocument!.documentElement.outerHTML)
  const p2 = await page.context().newPage(); await p2.setViewportSize({ width: 794, height: 900 }); await p2.setContent(html)
  await expect(p2.locator('img.lh-logo')).toHaveCount(logo ? 1 : 0)
  if (logo) expect(await p2.locator('img.lh-logo').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)
  for (const t of texts) await expect(p2.locator('body')).toContainText(t)
  await shot(p2, name); await p2.close()
}

let mr: Row, rfq: Row, po: Row, grn: Row, bill: Row, fbill: Row, pay: Row, ret: Row, jv: Row, ste: Row, cnt: Row, pdcIn: Row, pdcOut: Row, trf: Row, pick: Row, cAdv: Row, sAdv: Row
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 10_000 })
test.beforeEach(({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })

test('setup (owner): the logo, and one of every document at Sharjah, with a line that is no stock item and part quantities', async ({ page }) => {
  await signIn(page, 'layla'); await setLogo(page, LOGO)
  await send(page, 'put', '/company/paper', { look: 'cards', accent: '#006838', arabic: true, hide: [], hideCols: [], message: '', ageing: [30, 60, 90] })
  const risk = { riskReason: 'Agreed with the owner' }
  mr = await send(page, 'post', '/material-requests', { wh: 'WH-SHJ', neededBy: day(4), purpose: `Site store ${n}`, lines: [{ sku: 'LED-12', qty: 12, description: 'Warm white only' }, { sku: 'DB-12W', qty: 2 }] })
  rfq = await send(page, 'post', '/rfqs', { wh: 'WH-SHJ', dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 40 }, { sku: 'DB-12W', qty: 5 }] })
  po = await send(page, 'post', '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 10, unitPrice: '140' }] })
  await send(page, 'post', `/purchase-orders/${po.id}/confirm`)
  await send(page, 'post', `/purchase-orders/${po.id}/receive`, { deliveryNote: `SDN-${n}`, lines: [{ lineNo: 1, qty: 6 }] })
  grn = ((await get(page, '/goods-receipts')) as unknown as Row[]).find(g => JSON.stringify(g).includes(`SDN-${n}`))!
  bill = await send(page, 'post', '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `INV-${n}`, poId: po.id, lines: [{ poLineNo: 1, qty: '6' }, { account: '6200', description: 'Crane hire to unload', unitPrice: '300' }] })
  pay = await send(page, 'post', '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '500', ref: `TT-${n}`, allocations: [{ billId: bill.id, amount: '450' }] })
  ret = await send(page, 'post', '/purchase-returns', { poId: po.id, reason: 'Two boards cracked', lines: [{ lineNo: 1, qty: 2 }] })
  const gbp = await send(page, 'post', '/suppliers', { name: `Leeds Freight ${n}`, allowedCurrencies: ['GBP'] })
  fbill = await send(page, 'post', '/purchase-bills', { supplierId: gbp.id, supplierInvoiceNo: `GBP-${n}`, branchId: 'BR-DXB', fx: { currency: 'GBP', rate: '4.60', pricesIn: 'currency' }, lines: [{ account: '6200', description: 'Freight from Leeds', unitPrice: '300' }] })
  jv = await send(page, 'post', '/journals', { date: day(0), narration: `Accrued rent ${n}`, branchId: 'BR-SHJ', lines: [{ account: '6100', debit: '1250.50', credit: '0' }, { account: '2300', debit: '0', credit: '1250.50' }] })
  await send(page, 'post', '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 60, unitCost: 7.77 }] })
  ste = await send(page, 'post', '/adjustments', { wh: 'WH-SHJ', reason: 'damage', purpose: 'damage', damageType: 'Broken', notes: 'Dropped from the rack', lines: [{ sku: 'LED-12', qty: -3 }] })
  cnt = await send(page, 'post', '/stock-counts', { wh: 'WH-SHJ', date: day(0), notes: 'Aisle 4', counts: [{ sku: 'LED-12', qty: '41' }] })
  await send(page, 'post', '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: day(0), deliver: true, ...risk, lines: [{ sku: 'LED-12', qty: 10 }] })
  pdcIn = await send(page, 'post', '/pdcs/receive', { customerId: 'c5', chequeNo: `7${n}`, bankName: 'Creek Bank', chequeDate: day(40), amount: '50', date: day(0) })
  pdcOut = await send(page, 'post', '/pdcs/issue', { supplierId: 's3', chequeNo: `8${n}`, chequeDate: day(30), amount: '200', date: day(0) })
  cAdv = await send(page, 'post', '/customer-advances', { partyId: 'c5', amount: '300', bankAccount: '1110', branchId: 'BR-DXB', ref: `CA-${n}` })
  sAdv = await send(page, 'post', '/supplier-advances', { partyId: 's3', branchId: 'BR-SHJ', amount: '400', bankAccount: '1110', recoveryPct: 100 })
  trf = await send(page, 'post', '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Site order', vehicle: 'Truck 4471', driver: 'Imran Khan', lines: [{ sku: 'LED-12', qty: 5 }] })
  await send(page, 'post', `/transfers/${trf.id}/dispatch`, { vehicle: 'Truck 4471', driver: 'Imran Khan' })
  const so = await send(page, 'post', '/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', ...risk, lines: [{ sku: 'LED-12', qty: 4 }] })
  await page.request.post(`/api/sales-orders/${(so.so ?? so).id}/confirm`, { data: {} })
  pick = await send(page, 'post', '/pick-lists', { wh: 'WH-SHJ', soIds: [(so.so ?? so).id] })
})

for (const phone of [false, true]) {
  const at = phone ? 'phone' : 'desktop', size = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  test(`buying and books (owner), ${at}`, async ({ page }) => {
    test.setTimeout(180_000); await page.setViewportSize(size); await signIn(page, 'layla')
    await record(page, 'procurement/requests', { kind: 'mr', id: mr.id }); await paper(page, 'mr-print', `${at}-material-request`, ['Material Request', mr.docNo, '12', 'Warm white only'])
    await page.goto('/#/procurement/rfqs'); await page.getByTestId('rfq-list').getByText(rfq.docNo).click(); await paper(page, 'rfq-print', `${at}-rfq`, ['Request for Quotation', rfq.docNo, 'Your unit price'])
    await record(page, 'procurement/receipts', { kind: 'grn', id: grn.id }); await paper(page, 'grn-print', `${at}-goods-receipt`, ['Goods Receipt Note', grn.docNo, `SDN-${n}`, '6'])
    await record(page, 'finance/bills', { kind: 'bill', id: bill.id }); await paper(page, 'bill-print', `${at}-bill`, ['Purchase Bill', bill.docNo, '840.00', 'Crane hire to unload'])
    await record(page, 'finance/bills', { kind: 'bill', id: fbill.id }); await paper(page, 'bill-print', `${at}-bill-foreign`, ['Freight', 'GBP 315.00', '1,449.00'])
    await record(page, 'finance/supplier-payments', { kind: 'payment', id: pay.id }); await paper(page, 'payment-print', `${at}-supplier-payment`, ['Payment Voucher', pay.docNo, '450.00', 'Paid in advance'])
    await record(page, 'procurement/returns', { kind: 'prn', id: ret.id }); await paper(page, 'prn-print', `${at}-debit-note`, ['Debit Note', ret.debitNoteNo, '294.00', 'Two boards cracked'])
    await page.goto('/#/finance/journal'); await page.getByRole('row', { name: new RegExp(`Accrued rent ${n}`) }).first().locator('td').first().click(); await paper(page, 'journal-print', `${at}-journal`, ['Journal Voucher', `Accrued rent ${n}`, '1,250.50'])
    await record(page, 'finance/cheques', { kind: 'pdc', id: pdcIn.id }); await paper(page, 'pdc-print', `${at}-cheque-received`, ['Cheque Receipt', `7${n}`, 'Creek Bank'])
    await record(page, 'finance/cheques', { kind: 'pdc', id: pdcOut.id }); await paper(page, 'pdc-print', `${at}-cheque-issued`, ['Cheque Payment Voucher', `8${n}`])
    for (const [route, name, text] of [['finance/customer-advances', 'customer-advance', 'Advance Receipt'], ['procurement/advances', 'supplier-advance', 'Advance Payment Voucher']] as const) {
      await page.goto(`/#/${route}`); await page.locator('main tbody tr', { hasText: route.startsWith('finance') ? cAdv.docNo : sAdv.docNo }).first().locator('td').first().click(); await paper(page, 'deposit-print', `${at}-${name}`, [text])
    }
  })

  test(`stock documents (Sharjah storekeeper), ${at}: quantities, no costs`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'yousuf')
    await record(page, 'inventory/entries', { kind: 'ste', id: ste.id }); await paper(page, 'ste-print', `${at}-storekeeper-damage-note`, ['Damaged Stock Note', ste.docNo, 'Dropped from the rack', '3'])
    await record(page, 'inventory/entries', { kind: 'ste', id: cnt.id }); await paper(page, 'ste-print', `${at}-storekeeper-stock-count`, ['Stock Count Sheet', cnt.docNo, '41'])
    await record(page, 'inventory/transfers', { kind: 'transfer', id: trf.id }); await page.getByTestId('trq-print').click(); await printed(page, 'transfer-note', `${at}-storekeeper-transfer-note`, [trf.docNo, 'Truck 4471'])
    await page.goto('/#/inventory/pick-lists'); await page.locator('main tbody tr', { hasText: pick.docNo }).first().click(); await page.getByTestId('pick-print').click(); await printed(page, 'pick-list', `${at}-storekeeper-pick-list`, [pick.docNo])
    await expect(page.getByTestId('bill-print')).toHaveCount(0)
  })
}

test('purchase order, and the pages of a customer, a supplier and an item (owner)', async ({ page }) => {
  await signIn(page, 'layla')
  await record(page, 'procurement/orders', { kind: 'po', id: po.id }); await page.getByTestId('po-print').click(); await printed(page, 'purchase-order', 'desktop-purchase-order', [po.docNo])
  for (const [type, id, route] of [['customers', 'c5', 'crm/customers'], ['suppliers', 's3', 'crm/suppliers'], ['items', 'LED-12', 'inventory/items']] as const) {
    await record(page, route, { kind: 'profile', of: { type, id } }); await page.getByTestId('profile-print').click(); await printed(page, 'profile', `desktop-profile-${type}`, ['TRN'])
  }
})

test('printed screens carry the logo once: reports, count sheet, VAT return, statements, management report; a page the role may not open carries none', async ({ page }) => {
  test.setTimeout(120_000); await signIn(page, 'layla')
  for (const [route, name] of [['inventory/count', 'stock-count-sheet'], ['finance/vat', 'vat-return'], ['finance/financial-statements', 'financial-statements'], ['finance/trial-balance', 'trial-balance'], ['reports/stock-valuation', 'report'], ['reports/sales-performance', 'sales-performance'], ['reports/mis', 'management-report'], ['finance/period-close', 'period-close'], ['inventory/items', 'items-list']] as const) {
    await page.goto(`/#/${route}`); await page.waitForLoadState('networkidle')
    await expect(page.locator('main .print-logo').first()).toBeHidden()
    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('main .print-logo').filter({ visible: true })).toHaveCount(1)
    await shot(page, `print-${name}`)
    await page.emulateMedia({ media: 'screen' })
  }
  await signIn(page, 'yousuf'); await page.goto('/#/finance/vat'); await page.waitForLoadState('networkidle')
  await expect(page.locator('.share-print-head')).toHaveCount(0)
})

test('another company, another logo: its main colour is offered for its documents and saved with the profile; unticked, the colour stays', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/settings/company')
  const file = page.getByTestId('company-logo-file'), blue = { name: 'other.png', mimeType: 'image/png', buffer: readFileSync(new URL('../e2e/fixtures/logo-sample.png', import.meta.url)) }
  const accent = async () => ((await get(page, '/company')).features?.paper ?? (await get(page, '/company')).paper)?.accent as string
  expect(await accent()).toBe('#006838')
  await file.setInputFiles(blue); await expect(page.getByTestId('logo-colour-on')).toBeChecked(); await page.getByTestId('logo-colour').scrollIntoViewIfNeeded(); await shot(page, 'desktop-logo-colour-offered')
  await page.getByTestId('logo-colour-on').uncheck(); await page.getByTestId('company-save').click(); await expect(page.locator('.toast').last()).toContainText('Company profile saved'); await expect(page.getByTestId('logo-colour')).toHaveCount(0)
  expect(await accent()).toBe('#006838')
  await page.setViewportSize({ width: 390, height: 844 })
  await file.setInputFiles(blue); await page.getByTestId('logo-colour').scrollIntoViewIfNeeded(); await shot(page, 'phone-logo-colour-offered'); await page.getByTestId('company-save').click(); await expect(page.getByTestId('logo-colour')).toHaveCount(0)
  await expect.poll(accent).toMatch(/^#0[0-9a-f]7[0-9a-f]6[0-9a-f]$/)
  await page.setViewportSize({ width: 1440, height: 900 }); await record(page, 'finance/bills', { kind: 'bill', id: bill.id }); await paper(page, 'bill-print', 'other-company-bill', ['Purchase Bill'])
})

test('without a logo every page stands as before: no gap, no broken picture', async ({ page }) => {
  await signIn(page, 'layla'); await setLogo(page, '')
  await record(page, 'finance/bills', { kind: 'bill', id: bill.id }); await paper(page, 'bill-print', 'no-logo-bill', ['Purchase Bill', 'TRN'], false)
  await record(page, 'inventory/transfers', { kind: 'transfer', id: trf.id }); await page.getByTestId('trq-print').click(); await printed(page, 'transfer-note', 'no-logo-transfer-note', [trf.docNo], false)
  await page.goto('/#/inventory/count'); await page.emulateMedia({ media: 'print' }); await expect(page.locator('.print-logo')).toHaveCount(0)
})
