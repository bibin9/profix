import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { fullDetails } from './party-helpers'

/* 2 Jan (owner): a saved document carries the customer's or supplier's name in its file name, and the company chooses what
   the name is made of (Settings, Print Templates, File names). As owner, sales, finance and the storekeeper, on a computer
   and on a phone. Screenshots and a sheet of the names really saved go to SHOTS_DIR. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), path + await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const drawer = (page: Page) => page.locator('.drawer').last()
const openRow = async (page: Page, list: string, docNo: string) => {
  await page.goto(list); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const b = page.getByRole('combobox', { name: 'Branch' })
  if (await b.locator('option', { hasText: 'All branches' }).count()) await b.selectOption({ label: 'All branches' })
  else if (await b.locator('option', { hasText: 'Dubai' }).count()) await b.selectOption({ label: 'Dubai' })
  const card = page.getByRole('button', { name: `Open ${docNo}`, exact: true }), row = page.getByRole('row', { name: new RegExp(docNo) }).first()
  await expect(card.or(row).first()).toBeVisible()
  if (await card.isVisible()) await card.click(); else await row.locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
/** What was really saved: who, which document, the file. Drawn as a sheet at the end. */
const list: [string, string, string][] = []
const save = async (page: Page, id: string) => { const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()]); return d.suggestedFilename() }
/** The tab's title while the page prints is the name Chrome offers for Save as PDF. */
const titles = (page: Page) => page.evaluate(() => (window as unknown as { __titles: string[] }).__titles)
test.beforeEach(async ({ page }) => {
  await forgetBranches()
  await page.addInitScript(() => { const w = window as unknown as { __titles: string[] }; w.__titles = []; const was = Object.getOwnPropertyDescriptor(Document.prototype, 'title')!; Object.defineProperty(document, 'title', { configurable: true, get: () => was.get!.call(document), set: v => { w.__titles.push(v); was.set!.call(document, v) } }) })
})
const three = async (page: Page, who: string, what: string, name: string) => {
  const pdf = await save(page, 'doc-pdf'); list.push([who, `${what}: PDF`, pdf]); expect(pdf).toBe(`${name}.pdf`)
  const html = await save(page, 'doc-html'); list.push([who, `${what}: HTML`, html]); expect(html).toBe(`${name}.html`)
  await page.getByTestId('doc-print').click(); await expect.poll(() => titles(page), { message: `${what}: the tab's name while printing` }).toContain(name)
}
const n = String(Date.now()).slice(-5)
const C = { name: `Creek / "Marina" Interiors LLC ${n}` }, CF = `Creek Marina Interiors LLC ${n}`
const AR = `شركة النخيل للتجارة ${n}`
const LONG = `${'Very Long Name General Trading and Contracting Company '.repeat(3)}${n}`
let sup: Row, quote: Row, so: Row, dn: Row, inv: Row, cn: Row, rcpt: Row, po: Row, grn: Row, bill: Row, pay: Row, jv: Row, arInv: Row, longInv: Row
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 15_000 })

test('setup (owner): one of every document, for a customer with / and quotes in the name, an Arabic one and a very long one', async ({ page }) => {
  await signIn(page, 'layla')
  const risk = { riskReason: 'Agreed with the owner' }, wh = 'WH-DXB-MAIN', own = () => ({ ...fullDetails(), creditDays: 30, creditLimit: '0' })
  const c = await post(page, '/customers', { ...own(), ...C, phone: '+971 50 765 4321' }), ar = await post(page, '/customers', { ...own(), name: AR }), long = await post(page, '/customers', { ...own(), name: LONG })
  sup = await post(page, '/suppliers', { ...fullDetails(), name: `Deira Lamps Co. ${n}`, creditDays: 30 })
  quote = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', date: today(), validDays: 15, notes: '', lines: [{ sku: 'LED-12', qty: 2 }] })
  const s = await post(page, '/sales-orders', { customerId: c.id, wh, ...risk, lines: [{ sku: 'LED-12', qty: 5 }] }); so = s.so ?? s
  await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  dn = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 2 }] })).delivery // part of the order
  const sell = (customerId: string) => post(page, '/sales-invoices', { customerId, wh, deliver: true, ...risk, lines: [{ sku: 'LED-12', qty: 2 }] })
  inv = await sell(c.id); arInv = await sell(ar.id); longInv = await sell(long.id)
  cn = (await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'One panel cracked', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).creditNote
  rcpt = await post(page, '/customer-receipts', { customerId: c.id, bankAccount: '1110', amount: '10', branchId: 'BR-DXB' })
  po = await post(page, '/purchase-orders', { supplierId: sup.id, wh, lines: [{ sku: 'LED-12', qty: 5, unitPrice: '20' }] })
  grn = await post(page, '/goods-receipts', { supplierId: sup.id, wh, deliveryNote: `D-${n}`, lines: [{ sku: 'LED-12', qty: '3', unitCost: '20' }] })
  bill = await post(page, '/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: `B-${n}`, wh, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '7.50' }] })
  pay = await post(page, '/supplier-payments', { supplierId: sup.id, bankAccount: '1110', amount: '5', allocations: [{ billId: bill.id, amount: '5' }] })
  jv = await post(page, '/journals', { branchId: 'BR-DXB', date: today(), narration: 'Office rent', lines: [{ account: '6100', debit: '90', credit: '0' }, { account: '1110', debit: '0', credit: '90' }] })
})

test('owner: every sales document saves and prints as number and customer; / and quotes are left out, Arabic stays, a long name is shortened', async ({ page }) => {
  test.setTimeout(180_000); await signIn(page, 'layla')
  const docs: [string, string, Row, string, string][] = [
    ['Quotation', '/#/sales/quotations', quote, 'quote-print', CF], ['Sales order', '/#/sales/orders', so, 'so-print', CF], ['Delivery note', '/#/sales/delivery-notes', dn, 'dn-print', CF],
    ['Tax invoice', '/#/sales/invoices', inv, 'inv-print', CF], ['Credit note', '/#/sales/returns', cn, 'srn-print', CF], ['Invoice, Arabic name', '/#/sales/invoices', arInv, 'inv-print', AR]]
  for (const [what, at, d, btn, who] of docs) { await openRow(page, at, d.docNo); await drawer(page).getByTestId(btn).click(); await three(page, 'Owner', what, `${d.docNo} - ${who}`); if (what === 'Tax invoice') await shot(page, 'efn-01-owner-invoice-open') }
  await openRow(page, '/#/sales/invoices', longInv.docNo); await drawer(page).getByTestId('inv-print').click()
  const f = await save(page, 'doc-pdf'); list.push(['Owner', 'Invoice, very long name: PDF', f])
  expect(f.startsWith(`${longInv.docNo} - Very Long Name General Trading`)).toBe(true); expect(f.length).toBeLessThanOrEqual(120); expect(f).toMatch(/\S\.pdf$/)
})

test('finance: purchase documents carry the supplier, receipts and statements the customer; a journal has only its number', async ({ page }) => {
  test.setTimeout(180_000); await signIn(page, 'arjun')
  const S = `Deira Lamps Co. ${n}`
  const docs: [string, string, Row, string, string][] = [
    ['Receipt', '/#/finance/receipts', rcpt, 'receipt-print', ` - ${CF}`], ['Purchase order', '/#/procurement/orders', po, 'po-print', ` - ${S}`], ['Goods receipt', '/#/procurement/receipts', grn, 'grn-print', ` - ${S}`],
    ['Supplier bill', '/#/finance/bills', bill, 'bill-print', ` - ${S}`], ['Supplier payment', '/#/finance/supplier-payments', pay, 'payment-print', ` - ${S}`], ['Journal (no party)', '/#/finance/journal', jv, 'journal-print', '']]
  for (const [what, at, d, btn, who] of docs) { const no = d.docNo ?? d.no; await openRow(page, at, no); await drawer(page).getByTestId(btn).click()
    // a purchase order goes straight to the browser's print window, which offers the same name for its PDF
    if (btn === 'po-print') { await expect.poll(() => titles(page)).toContain(`${no}${who}`); list.push(['Finance', `${what}: print window`, `${no}${who}.pdf`]) } else await three(page, 'Finance', what, `${no}${who}`) }
  await page.goto('/#/finance/statements'); await page.reload()
  await page.getByTestId('soa-party').selectOption({ label: await page.getByTestId('soa-party').locator('option', { hasText: 'Marina' }).first().innerText() })
  await page.getByTestId('soa-print').click()
  const f = await save(page, 'doc-pdf'); list.push(['Finance', 'Statement: PDF', f]); expect(f).toMatch(new RegExp(`^Statement.* - ${CF}\\.pdf$`))
  await shot(page, 'efn-02-finance-statement')
  // only an administrator changes the setting
  await page.goto('/#/settings/print-templates')
  if (await page.getByTestId('fn-example').isVisible({ timeout: 4000 }).catch(() => false)) await expect(page.getByTestId('fn-save')).toHaveCount(0)
  expect((await page.request.put('/api/company/file-naming', { data: { parts: ['no'], sep: '-' } })).status()).toBe(403)
})

test('storekeeper: the delivery note carries the customer', async ({ page }) => {
  await signIn(page, 'layla'); const wh = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-SHJ', riskReason: 'ok', lines: [{ sku: 'LED-12', qty: 1 }] }).then(x => x.so ?? x) as Row
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 5, unitCost: 10 }] }); await page.request.post(`/api/sales-orders/${wh.id}/confirm`, { data: {} })
  const d = (await post(page, `/sales-orders/${wh.id}/deliver`, {})).delivery as Row, name = 'Gulf Spark Contracting LLC'
  await signIn(page, 'yousuf'); await openRow(page, '/#/sales/delivery-notes', d.docNo); await drawer(page).getByTestId('dn-print').click(); await three(page, 'Storekeeper, Sharjah', 'Delivery note', `${d.docNo} - ${name}`)
  await shot(page, 'efn-03-storekeeper-delivery-note')
})

for (const phone of [false, true]) test(`sales, ${phone ? 'phone' : 'computer'}: email and WhatsApp show and send the same name`, async ({ page }) => {
  await page.context().route(/https:\/\/(wa\.me|web\.whatsapp\.com)\//, r => r.fulfill({ body: 'WhatsApp', contentType: 'text/html' }))
  if (phone) await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/quotations', quote.docNo)
  const f = `${quote.docNo} - ${CF}.pdf`, k = phone ? 'phone' : 'desktop'
  const press = async (id: string) => { const b = drawer(page).getByTestId(id); if (!await b.isVisible()) await drawer(page).getByRole('button', { name: 'More', exact: true }).click(); await page.getByTestId(id).click() }
  await press('quote-email'); await expect(page.getByTestId('email-attach')).toContainText(f); await page.getByTestId('email-attach').scrollIntoViewIfNeeded(); await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 }); await shot(page, `efn-04-sales-email-${k}`)
  await page.getByTestId('email-modal').getByRole('button', { name: 'Close' }).first().click()
  await press('quote-wa'); await expect(page.getByTestId('wa-attach-manual')).toContainText(f); await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 30_000 }); await page.getByTestId('wa-attach-manual').scrollIntoViewIfNeeded(); await shot(page, `efn-05-sales-whatsapp-${k}`)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('wa-send').click()]); list.push([`Sales, ${phone ? 'phone' : 'computer'}`, 'Quotation: WhatsApp PDF', d.suggestedFilename()]); expect(d.suggestedFilename()).toBe(f)
})

test('owner changes the name: parts, order and what stands between them; the buttons show only when they do something; the next file uses it; standard puts it back', async ({ page }) => {
  await signIn(page, 'layla')
  const go = async () => { await page.goto('/#/settings/print-templates'); await page.reload(); await page.getByTestId('fn-example').scrollIntoViewIfNeeded() }
  await go(); const ex = page.getByTestId('fn-example')
  await expect(ex).toHaveText(/^INV-0042 - .+\.pdf$/); for (const b of ['fn-save', 'fn-undo', 'fn-standard']) await expect(page.getByTestId(b)).toHaveCount(0)
  await expect(page.getByTestId('fn-on-no')).toBeDisabled(); await expect(page.getByTestId('fn-up-no')).toBeDisabled(); await shot(page, 'efn-06-setting-standard')
  await page.getByTestId('fn-on-date').check(); await page.getByTestId('fn-on-type').check(); await page.getByTestId('fn-up-party').click(); await page.getByTestId('fn-sep').selectOption('_')
  await expect(ex).toHaveText(new RegExp(`^.+_INV-0042_${today()}_Tax_Invoice\\.pdf$`)); await shot(page, 'efn-07-setting-changed')
  await page.getByTestId('fn-undo').click(); await expect(ex).toHaveText(/^INV-0042 - /); await expect(page.getByTestId('fn-save')).toHaveCount(0)
  await page.getByTestId('fn-on-date').check(); await page.getByTestId('fn-up-party').click(); await page.getByTestId('fn-sep').selectOption('_'); await page.getByTestId('fn-save').click()
  await expect(page.locator('.toast').last()).toContainText('New files are named this way'); await expect(page.getByTestId('fn-save')).toHaveCount(0); await expect(page.getByTestId('fn-standard')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 }); await go(); await shot(page, 'efn-08-setting-phone')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  // nothing stands outside the card
  expect(await page.locator('.fn-card').evaluate(c => { const b = c.getBoundingClientRect(); return [...c.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > b.right + 1).length })).toBe(0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openRow(page, '/#/sales/invoices', inv.docNo); await drawer(page).getByTestId('inv-print').click(); const f = await save(page, 'doc-pdf'); list.push(['Owner, own format', 'Tax invoice: PDF', f]); expect(f).toBe(`${CF.replace(/ /g, '_')}_${inv.docNo}_${today()}.pdf`)
  // the others get it too
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/quotations', quote.docNo); await drawer(page).getByTestId('quote-email').click(); await expect(page.getByTestId('email-attach')).toContainText(`${CF.replace(/ /g, '_')}_${quote.docNo}_${today()}.pdf`); await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 }); await shot(page, 'efn-09-sales-email-own-format')
  await signIn(page, 'layla'); await go(); await page.getByTestId('fn-standard').click(); await page.getByTestId('fn-save').click(); await expect(page.locator('.toast').last()).toContainText('New files are named this way'); await expect(page.getByTestId('fn-standard')).toHaveCount(0)
})

test('the setting in Arabic; then the sheet of saved names', async ({ page }) => {
  await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') ?? '{}'), lang: 'ar' })))
  await page.goto('/#/settings/print-templates'); await page.reload(); await page.getByTestId('fn-example').scrollIntoViewIfNeeded(); await shot(page, 'efn-10-setting-arabic')
  if (!SHOTS) return
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  await page.setViewportSize({ width: 1200, height: 400 })
  await page.setContent(`<style>body{font:15px Arial;margin:24px}td,th{padding:6px 12px;border-bottom:1px solid #ddd;text-align:left}th{background:#f2f5f7}</style><h2>File names saved in the test run</h2><table><tr><th>Who<th>Document<th>File name${list.map(r => `<tr>${r.map(x => `<td>${esc(x)}`).join('')}`).join('')}</table>`)
  await page.screenshot({ path: `${SHOTS}/efn-11-names-saved.png`, fullPage: true })
})
