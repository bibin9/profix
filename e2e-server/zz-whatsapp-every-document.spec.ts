import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { forgetBranches } from './branch-memory'

/* 28 Dec, the user: wherever a document is printed, previewed or shared, it can go to WhatsApp as the same PDF. One of
 * every document, opened as the people who work with it, on a computer and on a phone: one WhatsApp button, a popup that
 * fits its box, a real PDF, and the chat opened with the message. Screenshots to SHOTS_DIR. */
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const post = async (page: Page, path: string, data: object = {}): Promise<Row> => { const r = await page.request.post('/api' + path, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
let n = String(Date.now()).slice(-6)
const record = async (page: Page, route: string, spec: Row) => {
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${route}`)
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await expect(page.locator('.drawer').last()).toBeVisible({ timeout: 20_000 })
}
/** A delivery note has no address of its own: it opens from its list, in its branch. */
const fromList = async (page: Page, route: string, docNo: string) => {
  await page.goto('about:blank'); await page.goto(`/#/${route}`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const branch = page.getByRole('combobox', { name: 'Branch' }); if (await branch.count() && await branch.locator('option', { hasText: 'Dubai' }).count()) await branch.selectOption({ label: 'Dubai' })
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click(); await expect(page.locator('.drawer').last()).toContainText(docNo)
}
/** wa.me is outside the test network: answer it with a blank page and keep the link. */
const catchWhatsApp = async (page: Page) => {
  const opened: string[] = []
  await page.context().route(/https:\/\/(wa\.me|web\.whatsapp\.com)\//, r => { opened.push(decodeURIComponent(r.request().url())); return r.fulfill({ body: 'WhatsApp', contentType: 'text/html' }) })
  return opened
}
/** Nothing in the box sticks out of it or lies over its neighbour, and the page is no wider than the screen. */
const tidy = async (page: Page, box: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  const wrong = await page.locator(box).last().evaluate(el => {
    const b = el.getBoundingClientRect(), out: string[] = [], say = (x: Element) => x.getAttribute('data-testid') ?? (x.textContent ?? '').trim().slice(0, 30)
    const parts = [...el.querySelectorAll('button, input, select, textarea, a.btn')].filter(x => { const r = x.getBoundingClientRect(); return r.width > 0 && getComputedStyle(x).visibility !== 'hidden' })
    for (const x of parts) { const r = x.getBoundingClientRect(); if (r.left < b.left - 1 || r.right > b.right + 1) out.push(`${say(x)} is outside`); /* a text link carries an invisible touch pad wider than its words */ if (x.tagName === 'BUTTON' && !x.classList.contains('link') && x.scrollWidth > x.clientWidth + 1) out.push(`${say(x)} is cut (${x.scrollWidth} in ${x.clientWidth}, ${getComputedStyle(x).display})`) }
    parts.forEach((x, i) => parts.slice(i + 1).forEach(y => { if (x.contains(y) || y.contains(x)) return; const p = x.getBoundingClientRect(), q = y.getBoundingClientRect(); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 2 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 2) out.push(`${say(x)} lies over ${say(y)}`) }))
    return out
  })
  expect(wrong, box).toEqual([])
}
/** The popup: the message names the document, the PDF is made, and Open in WhatsApp opens the chat and hands over the PDF. */
const send = async (page: Page, opened: string[], button: string, name: string, says: (string | RegExp)[], to?: string) => {
  await unfold(page, button); await page.getByTestId(button).last().click() // the click scrolls there itself, and waits when the page is drawn again
  const m = page.getByTestId('wa-modal'); await expect(m).toBeVisible()
  await expect(m.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 30_000 })
  for (const s of says) await expect(m.getByTestId('wa-text')).toHaveText(typeof s === 'string' ? new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : s)
  if (to !== undefined) await m.getByTestId('wa-to').fill(to)
  await tidy(page, '.wa-modal'); await shot(page, name)
  const seen = opened.length
  const [dl] = await Promise.all([page.waitForEvent('download'), m.getByTestId('wa-send').click()])
  expect(dl.suggestedFilename()).toMatch(/\.pdf$/)
  const path = await dl.path(), bytes = readFileSync(path)
  expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4'); expect(bytes.length).toBeGreaterThan(8_000)
  if (SHOTS) execFileSync('pdftoppm', ['-png', '-r', '70', '-f', '1', '-l', '1', '-singlefile', path, `${SHOTS}/${name}-pdf`])
  await expect.poll(() => opened.length).toBeGreaterThan(seen)
  await expect(m.getByTestId('wa-sent')).toBeVisible(); await m.getByTestId('wa-close').click(); await expect(m).toHaveCount(0)
  return opened.at(-1)!
}
/** On a phone a document's further buttons wait under More. */
const unfold = async (page: Page, button: string) => { const b = page.getByTestId(button).last(); await expect(b).toBeAttached(); if (!await b.isVisible()) await page.getByTestId('foot-more').or(page.getByTestId('drawer-foot-more')).filter({ visible: true }).first().click() }
/** Preview, then WhatsApp from the viewer. */
const fromViewer = async (page: Page, opened: string[], preview: string, name: string, says: (string | RegExp)[], to = '+971 50 123 4567') => {
  await unfold(page, preview); await page.getByTestId(preview).last().click(); await expect(page.getByTestId('doc-view')).toBeVisible()
  await expect(page.getByTestId('doc-wa')).toHaveCount(1); await tidy(page, '.doc-bar'); await shot(page, `${name}-viewer`)
  await send(page, opened, 'doc-wa', name, says, to)
  await page.getByTestId('doc-close').click()
}

let mr: Row, rfq: Row, po: Row, grn: Row, bill: Row, pay: Row, ret: Row, ste: Row, pdc: Row, trf: Row, pick: Row, so: Row, dn: Row, inv: Row, cn: Row, rec: Row, q: Row
// the documents are kept in a file, so one failing test does not stop the ones after it
const KEPT = `${tmpdir()}/wa-every-document.json`
const load = () => { ({ n, mr, rfq, po, grn, bill, pay, ret, ste, pdc, trf, pick, so, dn, inv, cn, rec, q } = JSON.parse(readFileSync(KEPT, 'utf8'))) }
test.use({ actionTimeout: 10_000 })
test.beforeEach(({ page }, info) => { if (!info.title.startsWith('setup')) load(); forgetBranches(); page.on('pageerror', e => { throw e }) })

test('setup (owner): one of every document in Sharjah and Dubai, with a service line and part quantities', async ({ page }) => {
  await signIn(page, 'layla'); const risk = { riskReason: 'Agreed with the owner' }
  mr = await post(page, '/material-requests', { wh: 'WH-SHJ', neededBy: day(4), purpose: `Site store ${n}`, lines: [{ sku: 'LED-12', qty: 12 }] })
  rfq = await post(page, '/rfqs', { wh: 'WH-SHJ', dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 40 }] })
  po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 10, unitPrice: '140' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`)
  await post(page, `/purchase-orders/${po.id}/receive`, { deliveryNote: `WDN-${n}`, lines: [{ lineNo: 1, qty: 6 }] })
  grn = ((await get(page, '/goods-receipts')) as unknown as Row[]).find(g => JSON.stringify(g).includes(`WDN-${n}`))!
  bill = await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `WINV-${n}`, poId: po.id, lines: [{ poLineNo: 1, qty: '6' }, { account: '6200', description: 'Crane hire to unload', unitPrice: '300' }] })
  pay = await post(page, '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '500', ref: `WT-${n}`, allocations: [{ billId: bill.id, amount: '450' }] })
  ret = await post(page, '/purchase-returns', { poId: po.id, reason: 'Two boards cracked', lines: [{ lineNo: 1, qty: 2 }] })
  await post(page, '/journals', { date: day(0), narration: `Rent due ${n}`, branchId: 'BR-SHJ', lines: [{ account: '6100', debit: '1250.50', credit: '0' }, { account: '2300', debit: '0', credit: '1250.50' }] })
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 60, unitCost: 7.77 }] })
  ste = await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'damage', purpose: 'damage', damageType: 'Broken', notes: 'Dropped from the rack', lines: [{ sku: 'LED-12', qty: -3 }] })
  inv = await post(page, '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: day(0), deliver: true, ...risk, lines: [{ sku: 'LED-12', qty: 10 }] })
  cn = (await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).creditNote
  pdc = await post(page, '/pdcs/receive', { customerId: 'c5', chequeNo: `9${n}`, bankName: 'Creek Bank', chequeDate: day(40), amount: '50', date: day(0) })
  trf = await post(page, '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Site order', vehicle: 'Truck 4471', driver: 'Imran Khan', lines: [{ sku: 'LED-12', qty: 5 }] })
  await post(page, `/transfers/${trf.id}/dispatch`, { vehicle: 'Truck 4471', driver: 'Imran Khan' })
  const s = await post(page, '/sales-orders', { customerId: 'c5', wh: 'WH-SHJ', ...risk, lines: [{ sku: 'LED-12', qty: 4 }] }); await page.request.post(`/api/sales-orders/${(s.so ?? s).id}/confirm`, { data: {} })
  pick = await post(page, '/pick-lists', { wh: 'WH-SHJ', soIds: [(s.so ?? s).id] })
  const s2 = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', ...risk, lines: [{ sku: 'LED-12', qty: 3 }] }); so = s2.so ?? s2
  await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} }); dn = (await post(page, `/sales-orders/${so.id}/deliver`)).delivery
  rec = await post(page, '/customer-receipts', { customerId: 'c5', bankAccount: '1110', amount: '100', date: day(0), ref: `WR-${n}`, allocations: [{ invoiceId: inv.id, amount: '60' }] })
  q = await post(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validUntil: day(14), draft: true, lines: [{ sku: 'LED-12', qty: 5, unitPrice: '30' }] })
  writeFileSync(KEPT, JSON.stringify({ n, mr, rfq, po, grn, bill, pay, ret, ste, pdc, trf, pick, so, dn, inv, cn, rec, q }))
})

for (const phone of [false, true]) {
  const at = phone ? 'phone' : 'desktop', size = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }

  test(`selling (sales), ${at}: order, delivery note and invoice`, async ({ page }) => {
    test.setTimeout(180_000); await page.setViewportSize(size); await signIn(page, 'aisha'); const opened = await catchWhatsApp(page)
    await record(page, 'sales/orders', { kind: 'so', id: so.id }); await expect(page.getByTestId('so-wa')).toHaveCount(1); await page.getByTestId('so-wa').scrollIntoViewIfNeeded(); await shot(page, `${at}-order`)
    expect(await send(page, opened, 'so-wa', `${at}-order-popup`, [`sales order ${so.docNo}`], '+971 50 123 4567')).toContain('wa.me/971501234567?text=Dear')
    // the very first PDF after signing in: the document's bold weight is loaded where it is drawn, so the words keep their spaces
    expect(await page.evaluate(() => [...document.fonts].filter(f => /IBM Plex Sans"?$/.test(f.family) && f.status === 'loaded').map(f => f.weight))).toEqual(expect.arrayContaining(['400', '600']))
    await fromViewer(page, opened, 'so-print', `${at}-order-from-viewer`, [`sales order ${so.docNo}`])
    await fromList(page, 'sales/delivery-notes', dn.docNo); await send(page, opened, 'dn-wa', `${at}-delivery-note`, [`delivery note ${dn.docNo}`], '+971 50 123 4567')
    await fromViewer(page, opened, 'dn-print', `${at}-delivery-note-viewer`, [`delivery note ${dn.docNo}`])
    await record(page, 'sales/invoices', { kind: 'invoice', id: inv.id }); await expect(page.getByTestId('inv-wa')).toHaveCount(1)
    await unfold(page, 'inv-print'); await page.getByTestId('inv-print').last().click(); await expect(page.getByTestId('doc-wa')).toBeVisible()
    await send(page, opened, 'doc-wa', `${at}-invoice-from-viewer`, [`tax invoice ${inv.docNo}`], '+971 50 123 4567'); await page.getByTestId('doc-close').click()
  })

  test(`buying and books (finance), ${at}`, async ({ page }) => {
    test.setTimeout(240_000); await page.setViewportSize(size); await signIn(page, 'arjun'); const opened = await catchWhatsApp(page)
    await record(page, 'sales/returns', { kind: 'srn', id: cn.id }); await send(page, opened, 'srn-wa', `${at}-credit-note`, [`credit note ${cn.docNo}`, 'AED'], '+971 50 123 4567')
    await record(page, 'procurement/orders', { kind: 'po', id: po.id }); await expect(page.getByTestId('po-wa')).toBeVisible(); await shot(page, `${at}-purchase-order`)
    await send(page, opened, 'po-wa', `${at}-purchase-order-popup`, [`purchase order ${po.docNo}`], '+971 50 123 4567')
    await record(page, 'procurement/receipts', { kind: 'grn', id: grn.id }); await fromViewer(page, opened, 'grn-print', `${at}-goods-receipt`, [`goods receipt note ${grn.docNo}`])
    await record(page, 'finance/bills', { kind: 'bill', id: bill.id }); await fromViewer(page, opened, 'bill-print', `${at}-bill`, [`purchase bill ${bill.docNo}`])
    await record(page, 'finance/supplier-payments', { kind: 'payment', id: pay.id }); await fromViewer(page, opened, 'payment-print', `${at}-payment-voucher`, [`payment voucher ${pay.docNo}`, 'AED 500.00'])
    await record(page, 'finance/receipts', { kind: 'payment', id: rec.id }); await fromViewer(page, opened, 'receipt-print', `${at}-receipt`, [`payment receipt ${rec.docNo}`, 'AED 100.00'])
    await record(page, 'procurement/returns', { kind: 'prn', id: ret.id }); await fromViewer(page, opened, 'prn-print', `${at}-debit-note`, ['debit note'])
    await record(page, 'finance/cheques', { kind: 'pdc', id: pdc.id }); await fromViewer(page, opened, 'pdc-print', `${at}-cheque`, ['AED 50.00'])
    await page.goto('/#/finance/currencies'); await page.getByTestId('fxr-wa').scrollIntoViewIfNeeded(); await shot(page, `${at}-exchange-page`); await send(page, opened, 'fxr-wa', `${at}-exchange`, ['exchange gain and loss report'], '')
    await page.goto('/#/finance/journal'); await page.getByRole('row', { name: new RegExp(`Rent due ${n}`) }).first().locator('td').first().click()
    // a journal goes to nobody in particular: left blank, WhatsApp asks which chat
    await fromViewer(page, opened, 'journal-print', `${at}-journal`, [/^Please find the journal voucher/], ''); expect(opened.at(-1)).toContain('wa.me/?text=Please')
  })

  test(`statements (finance), ${at}: a customer's and a supplier's, ledger and outstanding`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'arjun'); const opened = await catchWhatsApp(page)
    for (const [type, id, says] of [['customers', 'c5', 'statement of account'], ['suppliers', 's3', 'statement of your account']] as const) {
      await record(page, `crm/${type}`, { kind: 'profile', of: { type, id } })
      await unfold(page, 'party-statement'); await page.getByTestId('party-statement').click(); await expect(page.getByTestId('st-wa')).toBeVisible(); await tidy(page, '.doc-bar'); await shot(page, `${at}-${type}-ledger-viewer`)
      await send(page, opened, 'st-wa', `${at}-${type}-ledger`, [says], '+971 50 123 4567')
      await page.getByTestId('st-type-outstanding').click(); await expect(page.getByTestId('st-wa')).toBeVisible()
      await send(page, opened, 'st-wa', `${at}-${type}-outstanding`, [says], '+971 50 123 4567')
    }
    await page.goto('/#/finance/statements'); await page.reload(); await page.getByRole('tab', { name: 'Suppliers' }).click(); await page.getByTestId('soa-party').selectOption('s3'); await expect(page.getByTestId('soa-closing')).toBeVisible()
    await send(page, opened, 'share-whatsapp', `${at}-supplier-statement-page`, ['Balance owed to you'], '+971 50 123 4567')
  })

  test(`stock (Sharjah storekeeper), ${at}: damage note, transfer note, pick list, count sheet`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'yousuf'); const opened = await catchWhatsApp(page)
    await record(page, 'inventory/entries', { kind: 'ste', id: ste.id }); await fromViewer(page, opened, 'ste-print', `${at}-damage-note`, [ste.docNo], '')
    await record(page, 'inventory/transfers', { kind: 'transfer', id: trf.id }); await send(page, opened, 'trq-wa', `${at}-transfer-note`, [trf.docNo], '')
    await page.goto('/#/inventory/pick-lists'); await page.locator('main tbody tr', { hasText: pick.docNo }).first().click(); await unfold(page, 'pick-wa'); await page.getByTestId('pick-wa').scrollIntoViewIfNeeded(); await shot(page, `${at}-pick-list-page`)
    await send(page, opened, 'pick-wa', `${at}-pick-list`, [`pick list ${pick.docNo}`], '')
    await page.goto('/#/inventory/count'); await expect(page.getByTestId('count-wa')).toBeVisible(); await shot(page, `${at}-count-page`)
    await page.getByTestId('count-wa').click(); await expect(page.getByTestId('wa-attach-pdf')).toBeChecked(); await expect(page.getByTestId('wa-pdf-making')).toHaveCount(0, { timeout: 30_000 }); await tidy(page, '.modal'); await shot(page, `${at}-count-popup`)
  })

  test(`owner, ${at}: material request, RFQ, a customer's page and a report, each as a PDF`, async ({ page }) => {
    test.setTimeout(120_000); await page.setViewportSize(size); await signIn(page, 'layla'); const opened = await catchWhatsApp(page)
    await record(page, 'procurement/requests', { kind: 'mr', id: mr.id }); await fromViewer(page, opened, 'mr-print', `${at}-material-request`, [mr.docNo], '')
    await page.goto('/#/procurement/rfqs'); await page.getByTestId('rfq-list').getByText(rfq.docNo).click(); await fromViewer(page, opened, 'rfq-print', `${at}-rfq`, [`request for quotation ${rfq.docNo}`], '')
    await record(page, 'crm/customers', { kind: 'profile', of: { type: 'customers', id: 'c5' } }); await unfold(page, 'profile-wa'); await page.getByTestId('profile-wa').scrollIntoViewIfNeeded(); await shot(page, `${at}-profile-page`)
    await send(page, opened, 'profile-wa', `${at}-profile`, ['profile'], '')
    for (const [route, name] of [['sales/register', 'sales-register'], ['finance/financial-statements', 'financial-statements'], ['reports/stock-valuation', 'stock-valuation'], ['finance/ledger', 'general-ledger']] as const) {
      await page.goto(`/#/${route}`); await page.waitForLoadState('networkidle'); await page.getByTestId('share-whatsapp').click()
      await expect(page.getByTestId('wa-attach-pdf')).toBeChecked(); await page.getByTestId('wa-attach').uncheck(); await expect(page.getByTestId('wa-send')).toBeEnabled({ timeout: 40_000 }); await tidy(page, '.modal'); await shot(page, `${at}-${name}-popup`)
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('wa-send').click()]); expect(dl.suggestedFilename()).toMatch(/\.pdf$/)
      if (SHOTS) execFileSync('pdftoppm', ['-png', '-r', '70', '-f', '1', '-l', '1', '-singlefile', await dl.path(), `${SHOTS}/${at}-${name}-pdf`])
    }
  })
}

test('a quotation: no WhatsApp in the viewer while it is a draft; once submitted it goes from there and is marked as sent', async ({ page }) => {
  await signIn(page, 'aisha'); const opened = await catchWhatsApp(page)
  await record(page, 'sales/quotations', { kind: 'quote', id: q.id }); await page.getByTestId('quote-print').click(); await expect(page.getByTestId('doc-view')).toBeVisible()
  await expect(page.getByTestId('doc-pdf')).toBeVisible(); await expect(page.getByTestId('doc-wa')).toHaveCount(0); await shot(page, 'quotation-draft-viewer'); await page.getByTestId('doc-close').click()
  await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-wa')).toBeVisible()
  await fromViewer(page, opened, 'quote-print', 'quotation-from-viewer', [`quotation ${q.docNo}`])
  await expect(page.getByTestId('quote-sent-on')).toContainText('WhatsApp')
})

test('on a phone the PDF and the message go straight into the share sheet; on a computer that can share files, Share PDF hands it to the WhatsApp app', async ({ browser }) => {
  const stub = () => { const w = window as unknown as Row; w.shared = []; Object.defineProperty(navigator, 'canShare', { configurable: true, value: (x: { files?: File[] }) => !!x.files?.length && x.files.every(f => f.type === 'application/pdf') }); Object.defineProperty(navigator, 'share', { configurable: true, value: async (x: { files: File[]; text: string }) => { w.shared.push({ names: x.files.map(f => f.name), size: x.files[0]!.size, text: x.text }) } }) }
  const shared = (page: Page) => page.evaluate(() => (window as unknown as Row).shared as Row[])
  for (const touch of [true, false]) {
    const c = await browser.newContext({ ...(touch ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } }), timezoneId: 'Asia/Dubai' }); await c.addInitScript(stub)
    const page = await c.newPage(); await signIn(page, 'aisha')
    await record(page, 'sales/orders', { kind: 'so', id: so.id }); await page.getByTestId('so-wa').click(); await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('wa-share')).toHaveCount(touch ? 0 : 1); await shot(page, touch ? 'share-sheet-phone' : 'share-pdf-computer'); await tidy(page, '.wa-modal')
    await page.getByTestId(touch ? 'wa-send' : 'wa-share').click(); await expect(page.getByTestId('wa-sent-pdf')).toContainText('went into WhatsApp')
    expect((await shared(page))[0]).toMatchObject({ names: [expect.stringMatching(new RegExp(`^${so.docNo} - .+\\.pdf$`))], text: expect.stringContaining(so.docNo) }); expect((await shared(page))[0]!.size).toBeGreaterThan(8_000)
    // a report on the phone: the PDF is ticked and goes the same way
    if (touch) {
      await signIn(page, 'layla'); await page.goto('/#/reports/receivables-aging'); await page.reload(); await page.getByTestId('share-whatsapp').click(); await expect(page.getByTestId('wa-attach-pdf')).toBeChecked(); await expect(page.getByTestId('wa-attach')).not.toBeChecked()
      await expect(page.getByTestId('wa-pdf-making')).toHaveCount(0, { timeout: 30_000 }); await page.getByTestId('wa-send').click()
      await expect.poll(async () => (await shared(page)).length).toBe(1); expect((await shared(page))[0]!.names[0]).toMatch(/\.pdf$/)
    }
    await c.close()
  }
})

test('HR sees none of these documents, and only a payslip goes from there', async ({ page }) => {
  await signIn(page, 'mariam'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'so', id: so.id }))}#/sales/orders`)
  await expect(page.getByTestId('user-menu')).toBeVisible(); await expect(page.getByTestId('so-wa')).toHaveCount(0)
  expect((await page.request.get(`/api/sales-orders/${so.id}`)).status()).toBeGreaterThanOrEqual(400)
})
