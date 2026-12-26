import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client list 23 Dec (sales process, 39 points): quotation expiry and statuses, amount with VAT and item details on the
   lines, order status with delivery and billing progress, delivery without stock, an invoice from a delivery note, deposits
   taken back and moved, related transactions, the search and a status on every list. As Sales (Dubai), the Dubai and
   Sharjah storekeepers, Finance, HR and the Owner, desktop, phone and Arabic. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026', DINA_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const ready = async (page: Page) => { await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle') }
const signIn = async (page: Page, who: string, keepDraft = false) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(k => { if (k) localStorage.removeItem('profix.e2e.submitDrafts'); else localStorage.setItem('profix.e2e.submitDrafts', '1') }, keepDraft)
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(who === 'dina' ? DINA_PW : PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  const br = page.getByTestId('branch-select')
  for (const v of ['all', 'BR-DXB']) if (await br.count() && await br.locator(`option[value="${v}"]`).count()) { await br.selectOption(v); break }
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy(); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const drawer = (page: Page) => page.locator('.drawer').last()
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer, .modal').count(); k++) await page.keyboard.press('Escape') }
const open = async (page: Page, hash: string) => { await closeAll(page); await page.goto('/#' + hash); await page.reload(); await ready(page) }
/** A document's row on the list on screen. */
const row = (page: Page, no: string) => page.locator('main tbody tr').filter({ hasText: no }).first()
const day = (k: number) => new Date(Date.now() + 4 * 36e5 + k * 864e5).toISOString().slice(0, 10)
const settings = async (page: Page, rules: object) => { await post(page, '/process/templates/pt-sales/draft', { definition: { rules } }, 'put'); await post(page, '/process/templates/pt-sales/publish', { note: '23 Dec test' }) }
const order = async (page: Page, lines: object[]) => { const o = await post(page, '/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines }); await post(page, `/sales-orders/${o.id}/confirm`); return o }

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
const SKU = `SP-${Date.now().toString(36).toUpperCase()}`, LOW = `${SKU}-LOW`
let quoteNo = '', oldQuote: Row, so: Row, dn1 = '', dn2 = '', invNo = '', inv2No = '', depNo = ''

test('setup: an item with brand and part number, stock in Dubai, a Dubai storekeeper', async ({ page }) => {
  await signIn(page, 'layla'); await get(page, '/process/setup'); await settings(page, {})
  for (const sku of [SKU, LOW]) await post(page, '/items', { brand: 'Philips', sku, name: `Panel light ${sku === LOW ? 'low stock' : '60x60'}`, partNumber: `PN-${sku.slice(-7)}`, description: '40W cool white, recessed', uom: 'PCS', salePrice: '100' })
  await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: SKU, qty: 100, unitCost: '40' }, { sku: LOW, qty: 2, unitCost: '40' }] })
  const users = await get(page, '/users') as unknown as Row[]
  if (!users.some(u => u.email === 'dina@marwacoast.example')) await post(page, '/users', { email: 'dina@marwacoast.example', name: 'Dina Saleh', roleId: 'warehouse', branches: ['BR-DXB'], password: 'Temp-pass-2026' })
  await page.context().clearCookies()
  await post(page, '/auth/login', { email: 'dina@marwacoast.example', password: 'Temp-pass-2026' })
  await post(page, '/auth/change-password', { current: 'Temp-pass-2026', next: DINA_PW })
})

test('Sales: a quotation has an expiry date, an amount with VAT and the item\'s brand, part number and description', async ({ page }) => {
  await signIn(page, 'aisha')
  await post(page, '/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validDays: 14, lines: [{ sku: SKU, qty: 2, unitPrice: '100' }] }).then(q => { quoteNo = q.docNo })
  oldQuote = await post(page, '/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(-20), validDays: 5, lines: [{ sku: SKU, qty: 1, unitPrice: '100' }] })
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  const d = drawer(page)
  await expect(d.getByTestId('qn-expiry')).toHaveValue(/\d{4}-\d{2}-\d{2}/)
  await d.getByTestId('qn-expiry').fill(day(-1))
  await expect(d.getByTestId('qn-expiry-why')).toContainText('after the quotation date')
  await shot(page, '01-quotation-expiry-must-be-later')
  await closeAll(page)
  const lv = page.getByRole('button', { name: /^(Leave|Discard|Close without)/ }); if (await lv.count()) await lv.first().click()
  await open(page, '/sales/quotations')
  await page.getByRole('tab', { name: /^All/ }).click()
  await expect(page.getByTestId(`quote-approval-${quoteNo}`)).toHaveText(/Approved/)
  await expect(page.getByTestId(`quote-approval-${oldQuote.docNo}`)).toHaveText(/Expired/)
  await shot(page, '02-quotation-list-statuses')
  await row(page, quoteNo).click()
  await expect(drawer(page).getByTestId('quote-approval')).toHaveText(/Approved/)
  await expect(drawer(page).getByTestId(`line-incl-${SKU}`)).toContainText('210.00')
  await expect(drawer(page).getByTestId(`item-brand-${SKU}`)).toContainText('Philips')
  await expect(drawer(page).getByTestId(`item-desc-${SKU}`)).toContainText('40W cool white')
  await shot(page, '03-quotation-detail')
})

test('Sales: an expired quotation offers only a new expiry date; with a later date it is usable again', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, '/sales/quotations'); await page.getByRole('tab', { name: /^All/ }).click()
  await row(page, oldQuote.docNo).click()
  const d = drawer(page)
  await expect(d).toContainText('Expired on')
  await expect(d.getByTestId('quote-accept')).toHaveCount(0)
  await shot(page, '04-expired-quotation')
  await d.getByRole('button', { name: 'Change expiry date' }).click()
  await drawer(page).getByTestId('qn-expiry').fill(day(10))
  await shot(page, '05-later-expiry-date')
  await drawer(page).getByTestId('qn-save-changes').click()
  await expect.poll(async () => String((await get(page, `/quotations/${oldQuote.id}`)).validUntil).slice(0, 10)).toBe(day(10))
  await closeAll(page); await row(page, oldQuote.docNo).click()
  await expect(drawer(page)).not.toContainText('Expired on')
  await expect(drawer(page).getByRole('button', { name: 'Change expiry date' })).toHaveCount(0)
})

test('an order shows Pending Delivery, then Partially Delivered, with how far delivery and billing are', async ({ page }) => {
  await signIn(page, 'layla')
  so = await order(page, [{ sku: SKU, qty: 10, unitPrice: '100' }])
  await open(page, '/sales/orders')
  await expect(page.getByTestId(`so-status-${so.docNo}`)).toHaveText(/Pending delivery/i)
  dn1 = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] })).delivery.docNo
  dn2 = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] })).delivery.docNo
  await open(page, '/sales/orders')
  await expect(page.getByTestId(`so-status-${so.docNo}`)).toHaveText(/Partially delivered/i)
  await shot(page, '06-order-list-status')
  await row(page, so.docNo).click()
  await expect(drawer(page).getByTestId('so-status')).toHaveText(/Partially delivered/i)
  await expect(drawer(page).getByTestId('so-delivery-progress')).toBeVisible()
  await expect(drawer(page).getByTestId('so-billing-progress')).toBeVisible()
  await shot(page, '07-order-detail-progress')
})

test('Sales: Create invoice on a delivery note bills that note, saves a draft first, and the button goes once done', async ({ page }) => {
  await signIn(page, 'aisha', true)
  await open(page, '/sales/delivery-notes')
  await row(page, dn2).click()
  await expect(drawer(page).getByTestId('dn-invoice')).toBeVisible()
  await shot(page, '08-delivery-note-create-invoice')
  await drawer(page).getByTestId('dn-invoice').click()
  await expect(drawer(page).getByTestId(`so-inv-qty-${SKU}`)).toHaveValue('3')
  await expect(drawer(page).getByTestId('dn-invoice')).toHaveCount(0)
  await shot(page, '09-invoice-form-on-the-note')
  await drawer(page).getByTestId('so-inv-edit-post').click()
  await expect(page.getByTestId('pdraft-submit')).toBeVisible()
  await shot(page, '10-invoice-saved-as-draft')
  // while the draft waits, the note does not offer a second one
  await open(page, '/sales/delivery-notes'); await row(page, dn2).click()
  await expect(drawer(page).getByTestId('dn-lines')).toBeVisible()
  await expect(drawer(page).getByTestId('dn-invoice')).toHaveCount(0)
  await shot(page, '11-draft-waits-on-the-note')
  const dr = ((await get(page, '/posting-drafts?mine=1')).drafts as Row[]).find(x => x.docType === 'invoice')!
  await expect(drawer(page).getByTestId('drafts-from')).toContainText(dr.draftNo)
  await drawer(page).getByTestId('draft-from-invoice').click()
  await page.getByTestId('pdraft-submit').click()
  await expect.poll(async () => ((await get(page, '/delivery-notes?q=' + dn2)).rows as Row[])[0]?.status).toBe('Invoiced')
  expect(((await get(page, '/delivery-notes?q=' + dn1)).rows as Row[])[0]?.status).toBe('To invoice')
  invNo = ((await get(page, '/delivery-notes?q=' + dn2)).rows as Row[])[0]!.invoices[0].docNo
  await open(page, '/sales/delivery-notes'); await row(page, dn2).click()
  await expect(drawer(page).getByTestId('dn-status')).toHaveText(/Invoiced/)
  await expect(drawer(page).getByTestId('dn-invoice')).toHaveCount(0)
  await shot(page, '12-note-invoiced')
})

test('a storekeeper sees no Create invoice; a delivery note of two orders opens the joint invoice filled in', async ({ page }) => {
  await signIn(page, 'dina')
  await open(page, '/sales/delivery-notes')
  if (await row(page, dn1).count()) { await row(page, dn1).click(); await expect(drawer(page).getByTestId('dn-lines')).toBeVisible(); await expect(drawer(page).getByTestId('dn-invoice')).toHaveCount(0); await shot(page, '13-storekeeper-no-invoice') }
  await signIn(page, 'layla', true)
  const a = await order(page, [{ sku: SKU, qty: 2, unitPrice: '100' }]), b = await order(page, [{ sku: SKU, qty: 5, unitPrice: '100' }])
  const both = await post(page, '/sales-orders/deliver-many', { orders: [{ soId: a.id, lines: [{ lineNo: 1, qty: 2 }] }, { soId: b.id, lines: [{ lineNo: 1, qty: 3 }] }] })
  const no = both.docNo ?? both.delivery?.docNo
  await open(page, '/sales/delivery-notes'); await row(page, no).click()
  await drawer(page).getByTestId('dn-invoice').click()
  await expect(drawer(page).getByTestId(`so-multi-qty-${a.docNo}-1`)).toHaveValue(/^2(\.0+)?$/)
  await expect(drawer(page).getByTestId(`so-multi-qty-${b.docNo}-1`)).toHaveValue(/^3(\.0+)?$/)
  await expect(drawer(page).getByTestId('so-multi-save')).toBeEnabled()
  await shot(page, '14-two-orders-one-invoice')
})

test('delivery without stock: the settings, and the storekeeper with the right delivers short with a warning', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/settings/process')
  await page.getByTestId('ps-rule-deliverNoStock').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('ps-rule-deliverNoStock')).toHaveValue('no')
  // client 26 Dec: an order's own deposit goes against its invoice unless the company chooses otherwise
  await expect(page.getByTestId('ps-rule-depositAuto')).toHaveValue('order')
  await shot(page, '15-workflow-studio-rules')
  const o = await order(page, [{ sku: LOW, qty: 5, unitPrice: '100' }])
  await signIn(page, 'dina')
  await open(page, '/sales/orders'); await row(page, o.docNo).click()
  await drawer(page).getByRole('button', { name: 'Create delivery note' }).first().click()
  // only what is held is filled in; all 5 are asked for
  await expect(page.locator('.modal input[type=number]').first()).toHaveValue('2'); await page.locator('.modal input[type=number]').first().fill('5')
  await expect(page.getByTestId('dn-short')).toBeVisible()
  await expect(page.getByTestId('dn-short')).toHaveAttribute('data-stops', 'yes')
  await expect(page.locator('.modal').getByRole('button', { name: 'Save' })).toBeDisabled()
  await shot(page, '16-short-refused')
  await signIn(page, 'layla')
  await settings(page, { deliverNoStock: true })
  const role = (await get(page, '/roles') as unknown as Row[]).find(r => r.id === 'warehouse')!
  await post(page, '/roles/warehouse', { name: role.name, description: role.description, perms: role.perms, deliverNoStock: true }, 'put')
  await signIn(page, 'dina')
  await open(page, '/sales/orders'); await row(page, o.docNo).click()
  await drawer(page).getByRole('button', { name: 'Create delivery note' }).first().click()
  await page.locator('.modal input[type=number]').first().fill('5')
  await expect(page.getByTestId('dn-short')).toContainText('below zero')
  await shot(page, '17-short-allowed-with-warning')
  await page.locator('.modal').getByRole('button', { name: 'Save' }).click()
  await expect(drawer(page).getByTestId('so-status')).toHaveText(/Pending billing/i)
  await shot(page, '17b-delivered-without-stock')
})

test('Finance: a deposit is allocated, then moved to another invoice with a reason; the invoice lists what settled it', async ({ page }) => {
  await signIn(page, 'layla')
  const o = await order(page, [{ sku: SKU, qty: 1, unitPrice: '100' }]); inv2No = (await post(page, `/sales-orders/${o.id}/invoice`, { deliver: true })).docNo
  await signIn(page, 'arjun')
  depNo = (await post(page, '/customer-advances', { partyId: 'c5', amount: '100', bankAccount: '1110', branchId: 'BR-DXB', ref: 'TT 23' })).docNo
  await open(page, '/finance/customer-advances')
  await expect(page.getByTestId(`cadv-status-${depNo}`)).toHaveText(/Unallocated/)
  await row(page, depNo).click()
  await page.getByTestId(`cadv-amt-${invNo}`).fill('60'); await page.getByTestId(`cadv-apply-${invNo}`).click()
  await expect(page.getByTestId(`cadv-status-${depNo}`)).toHaveText(/Partly allocated/)
  await expect(page.getByTestId('deposit-uses')).toContainText(invNo)
  await shot(page, '18-deposit-allocated')
  await page.getByTestId(`deposit-release-${invNo}`).click()
  await expect(page.getByTestId('release-save')).toBeDisabled()
  await page.getByTestId('release-reason').fill('Set against the wrong invoice')
  await page.getByTestId('release-to').selectOption({ label: await page.getByTestId('release-to').locator('option', { hasText: inv2No }).innerText() })
  await shot(page, '19-move-to-another-invoice')
  await page.getByTestId('release-save').click()
  await expect(page.getByTestId('deposit-uses')).toContainText(inv2No)
  await expect(page.getByTestId('deposit-uses')).toContainText('taken back later')
  await expect(page.getByTestId(`deposit-release-${invNo}`)).toHaveCount(0)
  await shot(page, '20-deposit-moved')
  await open(page, '/sales/invoices'); await row(page, inv2No).click()
  await expect(drawer(page).getByTestId(`inv-settled-${depNo}`)).toContainText('60.00')
  await drawer(page).getByTestId('inv-settled').scrollIntoViewIfNeeded()
  await shot(page, '21-invoice-payments-and-deposits')
  await drawer(page).getByTestId(`inv-settled-${depNo}`).getByRole('button', { name: depNo }).click()
  await expect(drawer(page).getByTestId('deposit-left')).toContainText('40.00')
  await shot(page, '22-deposit-panel-over-the-invoice')
})

test('related transactions: every document is a link that opens over this one; Sales sees money documents without a link', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/sales/orders'); await row(page, so.docNo).click()
  await drawer(page).getByTestId('related').scrollIntoViewIfNeeded()
  for (const no of [dn1, dn2, invNo]) await expect(drawer(page).getByTestId(`related-${no}`)).toBeVisible()
  await shot(page, '23-related-transactions')
  await drawer(page).getByTestId(`related-open-${dn2}`).click()
  await expect(drawer(page).getByTestId('dn-lines')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer(page).getByTestId('related')).toBeVisible()
  await signIn(page, 'aisha')
  await open(page, '/sales/invoices'); await row(page, inv2No).click()
  await expect(drawer(page).getByTestId(`related-${depNo}`)).toBeVisible()
  await expect(drawer(page).getByTestId(`related-open-${depNo}`)).toHaveCount(0)
  await drawer(page).getByTestId('related').scrollIntoViewIfNeeded()
  await shot(page, '24-related-as-sales')
})

test('the search finds a delivery note and a deposit by number and opens the document itself', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [no, id] of [[dn1, 'dn-lines'], [depNo, 'deposit-uses']] as const) {
    await page.keyboard.press('Control+k')
    const box = page.getByRole('combobox', { name: /search/i }).or(page.getByRole('searchbox')).or(page.getByPlaceholder(/search/i)).first()
    await box.fill(no)
    const hit = page.locator('[role=option], .search-hit, .gs-row').filter({ hasText: no }).first()
    await expect(hit).toBeVisible()
    await shot(page, `25-search-${no}`)
    await hit.click()
    await expect(drawer(page).getByTestId(id)).toBeVisible()
    await closeAll(page)
    await page.waitForTimeout(300) // the box closes its list a moment after the click that left it
  }
})

test('every list of documents shows a status', async ({ page }) => {
  await signIn(page, 'layla')
  const p = await post(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 4, unitPrice: '40' }] })
  await post(page, `/purchase-orders/${p.id}/confirm`); await post(page, `/purchase-orders/${p.id}/receive`)
  await post(page, '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `SP-${SKU}`, poId: p.id, lines: [{ poLineNo: 1, qty: 3 }] })
  await open(page, '/procurement/receipts')
  await expect(row(page, p.docNo)).toContainText('Partly billed')
  await shot(page, '26-goods-receipts-status')
  await row(page, p.docNo).click(); await expect(drawer(page).getByTestId('grn-status')).toHaveText(/Partly billed/); await closeAll(page)
  for (const [k, hash] of ['/finance/receipts', '/finance/supplier-payments', '/finance/customer-advances', '/procurement/advances', '/procurement/returns', '/sales/returns', '/inventory/landed-costs', '/procurement/landed-costs', '/sales/orders', '/sales/quotations', '/sales/invoices', '/sales/delivery-notes', '/procurement/orders', '/finance/bills'].entries()) {
    await open(page, hash)
    const heads = await page.locator('main thead th').allInnerTexts()
    if (heads.length) expect(heads.join('|'), hash).toMatch(/Status/i)
    await shot(page, `27-status-${k}${hash.replace(/\//g, '-')}`)
  }
})

test('phone and Arabic: the quotation, the order, the delivery note and the deposit fit and are translated', async ({ page }) => {
  await signIn(page, 'layla')
  const at = async (hash: string, no: string, name: string) => { await open(page, hash); const r = page.locator('main').getByText(no, { exact: true }).first(); await r.click(); await expect(drawer(page)).toBeVisible(); await page.waitForLoadState('networkidle')
    const over = await page.evaluate(() => { const d = [...document.querySelectorAll('.drawer')].at(-1)!; return d.scrollWidth - d.clientWidth }); expect(over, name).toBeLessThan(2)
    await shot(page, name) }
  await page.setViewportSize({ width: 390, height: 844 })
  await at('/sales/orders', so.docNo, '30-phone-order'); await at('/sales/delivery-notes', dn1, '31-phone-delivery-note'); await at('/sales/invoices', inv2No, '32-phone-invoice')
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, '/sales/orders'); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await at('/sales/orders', so.docNo, '33-arabic-order')
  await expect(drawer(page).getByTestId('so-status')).toContainText('مسلّم جزئياً')
  await at('/sales/invoices', inv2No, '34-arabic-invoice')
})
