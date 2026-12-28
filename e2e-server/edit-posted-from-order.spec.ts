import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 27 Dec (client: "why i dont have edit option", on an unpaid invoice made from its order; "all the screens as always"): Edit
   stands beside Delete on every posted document of the sales and purchase chains, also when it was made from its order, its
   invoice, its receipt or several orders, and on one entered without a draft. It opens the document's own form, filled;
   Save keeps the number. When it cannot be edited the reason is on the screen. By role, in two branches, on desktop and
   phone. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts'); localStorage.removeItem('profix.e2e.openAfterSave') })
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    if (v.includes('all')) await b.selectOption('all')
  }
}
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const drawer = (page: Page) => page.locator('.drawer').last()
const at = (page: Page, id: string) => page.getByTestId(id)
/** A document opened by its own link. */
const open = async (page: Page, kind: string, id: string, no: string) => {
  if (kind === 'dn') { // a delivery note has no link of its own: from its list
    await page.goto('/#/sales/delivery-notes'); await page.reload(); await ready(page)
    await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
    return expect(drawer(page).locator('h2').first()).toContainText(no)
  }
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}`); await ready(page)
  await expect(drawer(page).locator('h2').first()).toContainText(no)
}
/** Edit, the reason, and the form with what was posted. */
const edit = async (page: Page, no: string, save: string) => {
  await expect(at(page, 'posted-amend')).toHaveText('Edit')
  await at(page, 'posted-amend').click()
  await expect(page.getByText(`Edit ${no}?`)).toBeVisible()
  await expect(at(page, 'posted-amend-go')).toBeDisabled()
  await at(page, 'posted-amend-reason').fill('The quantity agreed was lower')
  await at(page, 'posted-amend-go').click()
  await expect(at(page, save)).toBeVisible()
  await page.waitForLoadState('networkidle')
}
/** Save: the changed document is on the screen, on the same number, with Edit still there; Back never leads to its old version. */
const saved = async (page: Page, no: string, save: string) => {
  await at(page, save).click()
  await expect(at(page, save)).toHaveCount(0)
  await expect(drawer(page).locator('h2').first()).toContainText(no)
  await expect(at(page, 'posted-amend')).toBeVisible()
  await expect(page.getByText(/no longer exists|not found$/)).toHaveCount(0)
}
/** Edit, then Delete, at the end of the heading, in the same places as on every record. */
const places = async (page: Page) => {
  const e = (await at(page, 'posted-amend').boundingBox())!, x = (await at(page, 'drawer-close').first().boundingBox())!
  const d = await at(page, 'posted-delete').isVisible() ? (await at(page, 'posted-delete').boundingBox())! : null
  if (d) { expect(Math.abs(d.y - e.y)).toBeLessThan(2); expect(e.x).toBeLessThan(d.x) }
  expect(e.y).toBeLessThan(x.y + x.height + 64) // one line of title and one of subtitle on a phone, whatever the font
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(wide).toBeLessThan(2)
}
let cust: Row, sup: Row, inv: Row, soId = ''
const so = async (page: Page, wh: string, lines: object[]) => { const o = await post(page, '/sales-orders', { customerId: cust.id, wh, date: T, lines }); await post(page, `/sales-orders/${o.id}/confirm`); return o }
const po = async (page: Page, wh: string, lines: object[]) => { const o = await post(page, '/purchase-orders', { supplierId: sup.id, wh, date: T, lines }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }

test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())

test('the client\'s case: an invoice of a service at 10% off, raised from its order, has Edit beside Delete; two instead of three', async ({ page }) => {
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: 'Company C Edit LLC', phone: '+971 4 555 0311', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  sup = await post(page, '/suppliers', { name: 'Edit Supplies LLC', phone: '+971 4 555 0312', city: 'Dubai', creditDays: 30 })
  await post(page, '/items', { sku: 'SERV1', name: 'Service one', brand: 'Generic', kind: 'service', uom: 'PCS', salePrice: '100' })
  const o = await so(page, 'WH-DXB-MAIN', [{ sku: 'SERV1', qty: '3', unitPrice: '100', discountPct: '10' }]); soId = o.id
  await open(page, 'so', o.id, o.docNo)
  await at(page, 'so-invoice').click()
  await expect(at(page, 'pdraft-view')).toBeVisible()
  await at(page, 'pdraft-submit').click()
  await expect(at(page, 'pdraft-submit')).toHaveCount(0)
  inv = ((await get(page, '/sales-invoices')) as unknown as Row[]).find(i => i.soId === o.id || i.customerId === cust.id)!
  expect(Number(inv.total)).toBe(283.5)
  await signIn(page, 'arjun') // Finance: nothing was delivered with it
  await open(page, 'invoice', inv.id, inv.docNo)
  await places(page)
  await expect(at(page, 'posted-delete')).toBeVisible()
  await shot(page, '01-invoice-from-order-has-edit')
  await at(page, 'posted-amend').click(); await shot(page, '02-reason'); await at(page, 'posted-amend-cancel').click()
  await edit(page, inv.docNo, 'so-inv-edit-post')
  await expect(drawer(page).locator('h2').first()).toContainText(`Edit ${inv.docNo}`)
  await expect(at(page, 'so-inv-qty-SERV1')).toHaveValue('3')
  await expect(at(page, 'so-inv-edit')).toContainText('less 10% as on the order')
  await at(page, 'so-inv-qty-SERV1').fill('2')
  await shot(page, '03-invoice-form')
  await saved(page, inv.docNo, 'so-inv-edit-post')
  await shot(page, '04-invoice-changed')
  const now = ((await get(page, '/sales-invoices')) as unknown as Row[]).find(i => i.docNo === inv.docNo)!
  expect([now.date, Number(now.total)]).toEqual([inv.date, 189]); inv = now
  expect(Number((await get(page, `/sales-orders/${soId}`)).lines[0].toInvoice)).toBe(1)
  // Cancel leaves it as it is
  await edit(page, inv.docNo, 'so-inv-edit-post')
  await at(page, 'so-inv-edit-cancel').click()
  await expect(drawer(page).locator('h2').first()).toContainText(inv.docNo)
  await expect(at(page, 'posted-amend')).toBeVisible()
})

test('Sales and the warehouse are not offered it, on the invoice they may open', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, 'invoice', inv.id, inv.docNo)
  await page.waitForLoadState('networkidle')
  for (const id of ['posted-amend', 'posted-delete', 'posted-edit-why', 'posted-delete-why']) await expect(at(page, id)).toHaveCount(0)
  await shot(page, '05-sales-has-none')
  await signIn(page, 'yousuf')
  expect((await page.request.get(`/api/posted-amend/sales_invoice/${inv.id}`)).status()).toBe(403)
})

test('paid: no Edit and no Delete, and the screen says which receipt stops both; the receipt has Edit', async ({ page }) => {
  await signIn(page, 'arjun')
  const r = await post(page, '/customer-receipts', { customerId: cust.id, date: T, bankAccount: '1110', amount: '50', allocations: [{ invoiceId: inv.id, amount: '50' }] })
  await open(page, 'invoice', inv.id, inv.docNo)
  await expect(at(page, 'posted-delete-why')).toContainText(`Can't edit or delete:`)
  await expect(at(page, 'posted-delete-why')).toContainText(r.docNo)
  await expect(at(page, 'posted-amend')).toHaveCount(0); await expect(at(page, 'posted-edit-why')).toHaveCount(0)
  await shot(page, '06-paid-invoice-says-why')
  await open(page, 'payment', r.id, r.docNo)
  await places(page); await shot(page, '07-receipt-has-edit')
  await edit(page, r.docNo, 'rcpt-save')
  await shot(page, '08-receipt-form')
  await saved(page, r.docNo, 'rcpt-save')
})

for (const [wh, tag] of [['WH-DXB-MAIN', 'dubai'], ['WH-SHJ', 'sharjah']] as const) test(`${tag}: delivered and invoiced together, a delivery note, a goods receipt and a bill, each made from its order`, async ({ page }) => {
  await signIn(page, 'layla')
  const p = await po(page, wh, [{ sku: 'LED-12', qty: '10', unitPrice: '9' }])
  const g = (await post(page, `/purchase-orders/${p.id}/receive`, { date: T, lines: [{ lineNo: 1, qty: '8' }] })).receipt as Row
  await open(page, 'grn', g.id, g.docNo)
  await places(page); await shot(page, `09-${tag}-receipt-has-edit`)
  await edit(page, g.docNo, 'review-post')
  await expect(page.getByRole('dialog').getByText(`Edit ${g.docNo}`).first()).toBeVisible()
  await expect(at(page, 'review-qty-LED-12')).toHaveValue('8')
  await at(page, 'review-qty-LED-12').fill('9')
  await shot(page, `10-${tag}-goods-receipt-form`)
  await saved(page, g.docNo, 'review-post')
  expect(Number((await get(page, `/purchase-orders/${p.id}`)).lines[0].received)).toBe(9)
  const b = await post(page, '/purchase-bills', { supplierId: sup.id, poId: p.id, supplierInvoiceNo: `S-${tag}`, date: T, lines: [{ poLineNo: 1, qty: '9', unitPrice: '9' }] })
  await open(page, 'bill', b.id, b.docNo)
  await places(page)
  await edit(page, b.docNo, 'bill-save')
  await shot(page, `11-${tag}-bill-form`)
  await saved(page, b.docNo, 'bill-save')
  // the receipt is billed now: Edit is gone, and the reason is there
  const g2 = ((await get(page, '/goods-receipts')) as unknown as Row[]).find(x => x.docNo === g.docNo)!
  await open(page, 'grn', g2.id, g.docNo)
  await expect(at(page, 'posted-amend')).toHaveCount(0)
  await expect(drawer(page)).toContainText(`already on purchase bill ${b.docNo}`)
  await shot(page, `12-${tag}-billed-receipt-says-why`)
  const o = await so(page, wh, [{ sku: 'LED-12', qty: '4', unitPrice: '40' }, { sku: 'SERV1', qty: '1', unitPrice: '100' }])
  const dn = (await post(page, `/sales-orders/${o.id}/deliver`, { date: T, lines: [{ lineNo: 1, qty: '1' }] })).delivery as Row
  await open(page, 'dn', dn.id, dn.docNo)
  await places(page); await shot(page, `13-${tag}-delivery-has-edit`)
  await edit(page, dn.docNo, 'review-post')
  await expect(at(page, 'review-qty-LED-12')).toHaveValue('1')
  await at(page, 'review-qty-LED-12').fill('2')
  await shot(page, `14-${tag}-delivery-form`)
  await saved(page, dn.docNo, 'review-post')
  const v = await post(page, `/sales-orders/${o.id}/invoice`, { date: T, deliver: true })
  await open(page, 'invoice', v.id, v.docNo)
  await expect(at(page, 'posted-amend')).toBeVisible()
  await shot(page, `15-${tag}-delivered-invoice-has-edit`)
  await edit(page, v.docNo, 'so-inv-edit-post')
  await expect(at(page, 'so-inv-qty-LED-12')).toHaveValue('4')
  await at(page, 'so-inv-qty-LED-12').fill('3')
  await shot(page, `16-${tag}-delivered-invoice-form`)
  await saved(page, v.docNo, 'so-inv-edit-post')
  const l = (await get(page, `/sales-orders/${o.id}`)).lines[0]
  expect([Number(l.toDeliver), Number(l.toInvoice)]).toEqual([1, 0])
})

test('made from several orders: one receipt, one bill, one delivery note and one invoice', async ({ page }) => {
  await signIn(page, 'layla')
  const wh = 'WH-DXB-MAIN'
  const [p1, p2] = [await po(page, wh, [{ sku: 'LED-12', qty: '5', unitPrice: '9' }]), await po(page, wh, [{ sku: 'LED-12', qty: '6', unitPrice: '9' }])]
  const g = await post(page, '/goods-receipts', { deliveryNote: 'S-1', lines: [{ poId: p1.id, lineNo: 1, qty: '5' }, { poId: p2.id, lineNo: 1, qty: '4' }] })
  await open(page, 'grn', g.id, g.docNo)
  await edit(page, g.docNo, 'grn-multi-save'); await shot(page, '17-receipt-of-two-orders'); await saved(page, g.docNo, 'grn-multi-save')
  const b = await post(page, '/purchase-bills', { supplierId: sup.id, poIds: [p1.id, p2.id], supplierInvoiceNo: 'S-MANY', date: T, lines: [{ poId: p1.id, poLineNo: 1, qty: '5', unitPrice: '9' }, { poId: p2.id, poLineNo: 1, qty: '4', unitPrice: '9' }] })
  await open(page, 'bill', b.id, b.docNo)
  await edit(page, b.docNo, 'bill-multi-save'); await shot(page, '18-bill-of-two-orders'); await saved(page, b.docNo, 'bill-multi-save')
  expect(Number(((await get(page, '/purchase-bills')) as unknown as Row[]).find(x => x.docNo === b.docNo)!.total)).toBe(Number(b.total))
  const bill = ((await get(page, '/purchase-bills')) as unknown as Row[]).find(x => x.docNo === b.docNo)!
  const pay = await post(page, '/supplier-payments', { supplierId: sup.id, date: T, bankAccount: '1110', amount: '50', allocations: [{ billId: bill.id, amount: '50' }] })
  await open(page, 'payment', pay.id, pay.docNo)
  await places(page)
  await edit(page, pay.docNo, 'pay-save')
  { const od = at(page, 'pay-overdraft-ok'); if (await od.isVisible().catch(() => false)) await od.check() }
  await shot(page, '18b-supplier-payment'); await saved(page, pay.docNo, 'pay-save')
  const [o1, o2] = [await so(page, wh, [{ sku: 'LED-12', qty: '2', unitPrice: '40' }]), await so(page, wh, [{ sku: 'LED-12', qty: '3', unitPrice: '40' }])]
  const both = { date: T, orders: [{ soId: o1.id, lines: [{ lineNo: 1, qty: '2' }] }, { soId: o2.id, lines: [{ lineNo: 1, qty: '2' }] }] }
  const d = await post(page, '/sales-orders/deliver-many', both)
  await open(page, 'dn', d.id, d.docNo)
  await edit(page, d.docNo, 'so-multi-save'); await shot(page, '19-delivery-of-two-orders'); await saved(page, d.docNo, 'so-multi-save')
  const v = await post(page, '/sales-orders/invoice-many', both)
  await open(page, 'invoice', v.id, v.docNo)
  await edit(page, v.docNo, 'so-multi-save'); await shot(page, '20-invoice-of-two-orders'); await saved(page, v.docNo, 'so-multi-save')
  expect(Number(((await get(page, '/sales-invoices')) as unknown as Row[]).find(x => x.docNo === v.docNo)!.total)).toBe(168)
})

test('phone: Edit and its form on the invoice fit the screen; Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  const o = await so(page, 'WH-DXB-MAIN', [{ sku: 'SERV1', qty: '3', unitPrice: '100', discountPct: '10' }])
  const v = await post(page, `/sales-orders/${o.id}/invoice`, { date: T })
  await open(page, 'invoice', v.id, v.docNo)
  await places(page); await shot(page, '21-phone-invoice-has-edit')
  await at(page, 'posted-amend').click(); await shot(page, '22-phone-reason'); await at(page, 'posted-amend-cancel').click()
  await edit(page, v.docNo, 'so-inv-edit-post')
  await shot(page, '23-phone-form')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThan(2)
  await at(page, 'so-inv-qty-SERV1').fill('2')
  await saved(page, v.docNo, 'so-inv-edit-post'); await shot(page, '24-phone-invoice-changed')
  const now = ((await get(page, '/sales-invoices')) as unknown as Row[]).find(x => x.docNo === v.docNo)!
  await post(page, '/customer-receipts', { customerId: cust.id, date: T, bankAccount: '1110', amount: '50', allocations: [{ invoiceId: now.id, amount: '50' }] })
  await open(page, 'invoice', now.id, v.docNo)
  // the reason is one tap away, as on every other record
  await expect(at(page, 'posted-delete-why-btn')).toHaveText("Can't edit or delete. Why?")
  await shot(page, '25-phone-paid')
  await at(page, 'posted-delete-why-btn').click()
  await expect(at(page, 'posted-delete-why')).toBeVisible()
  await shot(page, '25b-phone-paid-why')
  const g = ((await get(page, '/goods-receipts')) as unknown as Row[])[0]!
  await open(page, 'grn', g.id, g.docNo); await page.waitForLoadState('networkidle'); await shot(page, '26-phone-billed-receipt')
  await page.setViewportSize({ width: 1440, height: 900 })
  const x = await post(page, `/sales-orders/${o.id}/invoice`, { date: T })
  await page.goto('/#/'); await ready(page); await at(page, 'lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await open(page, 'invoice', x.id, x.docNo)
  await expect(at(page, 'posted-amend')).toHaveText('تعديل'); await shot(page, '27-arabic-invoice')
  await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill('خطأ في الكمية'); await at(page, 'posted-amend-go').click()
  await expect(at(page, 'so-inv-edit-post')).toBeVisible(); await shot(page, '28-arabic-form')
})
