import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* BRD v1.2 stream F, continuous workflow and price history, each role on the screens:
   - BR-49: a document line keeps one row; stock, last rate, a better supplier and stock already on order are compact flags
     whose detail opens on hover, focus or tap; what blocks posting stays written on the line and the reason beside Post
     jumps to it.
   - BR-52/53: the history icon beside the rate (quick view on hover, the side panel on a click), the document and what was
     typed in it kept, Esc closing the panel only; other customers' rates only for roles that set prices; purchase prices
     and cost refused to sales, in the API as on the screen.
   - BR-54/55/57/58: linked documents from any stage; from the goods receipt straight to the supplier bill while its goods
     are still to bill (gone once billed, never for the warehouse); a converted lead straight to its first quotation.
   Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const SKU = 'LED-12'
const REF = `NG-CW-${Date.now() % 1000000}`
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)

let histPo: Row, inv1: Row, inv2: Row, cwPo: Row

// each test starts on the user's default branch, whatever branch an earlier spec left them on (kept per user since 14 Dec)
test.beforeEach(() => forgetBranches())
test('setup (owner): earlier purchase and sales of LED-12 to compare against', async ({ page }) => {
  await signIn(page, 'layla')
  histPo = await post(page, '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: '40', unitPrice: '21.00' }] })
  if (histPo.status === 'draft') await post(page, `/purchase-orders/${histPo.id}/confirm`, {})
  // dated today so it is this customer's latest sale even after earlier specs sold them LED-12
  inv1 = await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', date: day(0), lines: [{ sku: SKU, qty: '2', unitPrice: '50' }] })
  inv2 = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', date: day(-2), lines: [{ sku: SKU, qty: '1', unitPrice: '55', discountPct: '10' }] })
})

test('BR-49 and BR-52/53 (finance): a purchase order line is one row of flags; price history opens beside it and the draft stays', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = drawer(page)
  await page.getByTestId('po-supplier').selectOption('s2')
  await dr.getByRole('combobox').nth(1).selectOption('WH-SHJ') // Sharjah, where the warehouse user works
  await page.getByTestId('scan-input').fill(SKU); await page.getByTestId('scan-input').press('Enter')
  await page.getByTestId(`qty-${SKU}`).fill('7')
  // one row, as tall as every other document line (37px): the old warning box under the line made it about 150px tall
  const row = dr.locator('table.line-table tbody tr').first()
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(38)
  await expect(page.getByTestId(`line-flags-${SKU}`)).toBeVisible()
  await expect(page.getByTestId(`buy-flag-po-${SKU}`)).toBeVisible() // histPo still brings 40; warnings come first
  await expect(page.getByTestId(`buy-warn-po-${SKU}`)).toBeHidden()
  await shot(page, 'cw-01-po-line-one-row-of-flags')
  // hover a flag: its detail opens over the line, with the open order as a link
  await page.getByTestId(`buy-flag-po-${SKU}`).hover()
  await expect(page.getByTestId(`buy-warn-po-${SKU}`)).toBeVisible()
  await expect(page.getByTestId(`buy-warn-po-${SKU}`)).toContainText(histPo.docNo)
  await shot(page, 'cw-02-po-on-order-flag-detail-on-hover')
  // flags that do not fit the row wait behind "+N": focusing it lays them all out over the line, nothing is lost
  await page.mouse.move(0, 0)
  const more = page.getByTestId(`line-flags-${SKU}-more`)
  if (await more.isVisible()) {
    await more.focus()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByTestId(`last-cost-flag-${SKU}`)).toBeVisible()
    await shot(page, 'cw-02b-po-more-flags-laid-out')
  }
  // keyboard: focus shows the detail too, Esc closes it and leaves the document open
  await page.getByTestId(`last-cost-flag-${SKU}`).focus()
  await expect(page.getByTestId(`last-cost-${SKU}`)).toBeVisible()
  await expect(page.getByTestId(`last-cost-${SKU}`)).toContainText('21.00')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(`last-cost-${SKU}`)).toBeHidden()
  await expect(page.getByTestId('po-supplier')).toBeVisible()
  // BR-52 quick view: hover the history icon beside the rate
  await page.mouse.move(0, 0)
  await page.getByTestId(`price-hist-${SKU}`).hover()
  const quick = page.getByTestId(`price-quick-${SKU}`)
  await expect(quick).toBeVisible()
  await expect(page.getByTestId('price-quick-latest')).toContainText(histPo.docNo)
  await expect(page.getByTestId('price-quick-latest')).toContainText('21.00')
  await shot(page, 'cw-03-po-price-quick-view')
  // BR-53 panel: opens over the document; the quantity typed stays
  await page.getByTestId(`price-hist-${SKU}`).click()
  const panel = page.getByTestId('price-hist')
  await expect(panel).toBeVisible()
  await expect(page.getByTestId(`ph-row-${histPo.docNo}`)).toContainText('21.00')
  await expect(page.getByTestId('ph-stats')).toBeVisible()
  await expect(page.getByTestId('ph-side-sales')).toBeVisible() // finance sees both sales and purchase
  await expect(page.getByTestId('ph-item')).toContainText('average cost') // and the cost
  await shot(page, 'cw-04-po-price-history-panel')
  await page.getByTestId('ph-side-sales').click()
  await expect(page.getByTestId(`ph-row-${inv1.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`ph-net-${inv2.docNo}`)).toContainText('49.50') // 55 less 10%
  await expect(page.getByTestId(`ph-row-${inv2.docNo}`)).toContainText('less')
  // the net rate column fits the panel without scrolling sideways
  const pane = (await page.getByTestId('price-hist').boundingBox())!
  const net = (await page.getByTestId(`ph-net-${inv2.docNo}`).boundingBox())!
  expect(net.x + net.width).toBeLessThanOrEqual(pane.x + pane.width)
  await shot(page, 'cw-05-po-panel-sales-side-net-after-discount')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId(`price-hist-${SKU}`)).toBeFocused() // back where the user was
  await expect(page.getByTestId(`qty-${SKU}`)).toHaveValue('7')
  await expect(page.getByTestId('po-issue')).toBeVisible() // the document is still open
  await page.getByTestId('po-issue').click()
  const ask = page.getByTestId('buy-confirm-issue')
  if (await ask.isVisible({ timeout: 1500 }).catch(() => false)) await ask.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\S+ (issued|saved)/)
  const no = (await toast(page).innerText()).match(/PO-\S+?\d{5}/)![0]
  cwPo = (await apiGet<Row[]>(page, '/purchase-orders')).find(p => p.docNo === no)!
  if (cwPo.status === 'draft') await post(page, `/purchase-orders/${cwPo.id}/confirm`, {})
})

test('BR-55/54 (owner): receive part, then from the goods receipt to the bill and its payment; linked documents show the chain and what is left', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByText(cwPo.docNo).first().click()
  await page.getByTestId(`po-receive-${SKU}`).fill('3')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/GRN|received|Goods receipt/i)
  const grn = (await apiGet<Row[]>(page, '/goods-receipts')).filter(g => (g.poId === cwPo.id) || (g.orders ?? []).some((o: Row) => o.id === cwPo.id))[0]!
  await drawer(page).getByRole('button', { name: grn.docNo }).first().click()
  const bill = page.getByTestId('grn-bill-order')
  await expect(bill).toBeVisible()
  await shot(page, 'cw-06-grn-record-supplier-bill-next-step')
  await bill.click()
  await expect(page.getByTestId('bill-po')).toHaveValue(cwPo.id)
  await page.getByTestId('bill-ref').fill(REF)
  await shot(page, 'cw-07-bill-from-grn-prefilled')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .* (posted|recorded)|posted/i)
  // UAT 16 Dec: once saved, the user lands on the purchase bills list, where the new bill is listed
  await expect(page.getByRole('row', { name: new RegExp(REF) }).first()).toBeVisible()
  // back on the goods receipt: its goods are billed, so Record supplier bill is gone (only the valid next step shows)
  await page.goto('/#/procurement/orders')
  await page.getByText(cwPo.docNo).first().click()
  await drawer(page).getByRole('button', { name: grn.docNo }).first().click()
  await expect(drawer(page)).toContainText(grn.docNo)
  await expect(page.getByTestId('grn-bill-order')).toHaveCount(0)
  await shot(page, 'cw-08-grn-billed-no-bill-button')
  const bills = (await apiGet<Row[]>(page, '/purchase-bills')).filter(b => b.supplierRef === REF || b.supplierInvoiceNo === REF)
  expect(bills.length).toBe(1)
  // BR-54: the chain from the goods receipt, and on to the bill and its payment without the menu
  await page.getByTestId('grn-steps-linked').click()
  await expect(page.getByTestId('linked-docs')).toBeVisible()
  await expect(page.getByTestId(`ld-row-${grn.docNo}`)).toContainText('this document')
  await expect(page.getByTestId(`ld-row-${cwPo.docNo}`)).toContainText('4 units still to come')
  await shot(page, 'cw-09-grn-linked-documents')
  await page.getByTestId(`ld-open-${bills[0]!.docNo}`).click()
  await expect(drawer(page)).toContainText(bills[0]!.docNo)
  await page.getByTestId('bill-pay').click()
  const od = page.getByTestId('pay-overdraft-ok') // the sample bank account starts at zero
  if (await od.isVisible({ timeout: 1500 }).catch(() => false)) await od.check()
  await page.getByTestId('pay-save').click()
  await expect(toast(page)).toContainText(/Payment|paid/i)
  // the order: linked documents show every stage and what is left
  await page.goto('/#/procurement/orders')
  await page.getByText(cwPo.docNo).first().click()
  await page.getByTestId('po-steps-linked').click()
  await expect(page.getByTestId('linked-docs')).toBeVisible()
  await expect(page.getByTestId(`ld-row-${cwPo.docNo}`)).toContainText('4 units still to come')
  await expect(page.getByTestId(`ld-row-${grn.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`ld-row-${bills[0]!.docNo}`)).toBeVisible()
  await expect(page.getByTestId('ld-stage-payment')).not.toContainText('Nothing paid yet')
  await shot(page, 'cw-10-po-linked-documents-paid')
  // open the goods receipt from the panel: the order stays underneath and Back returns to it
  await page.getByTestId(`ld-open-${grn.docNo}`).click()
  await expect(drawer(page)).toContainText(grn.docNo)
  await drawer(page).getByTestId('drawer-back').click()
  await expect(drawer(page)).toContainText(cwPo.docNo)
})

test('BR-55/58 (warehouse): receives the rest but is never offered the bill', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByText(cwPo.docNo).first().click()
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/GRN|received|Goods receipt/i)
  const grns = (await apiGet<Row[]>(page, '/goods-receipts')).filter(g => g.poId === cwPo.id)
  const last = grns.sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0]!
  await drawer(page).getByRole('button', { name: last.docNo }).first().click()
  await expect(drawer(page)).toContainText(last.docNo)
  await expect(page.getByTestId('grn-bill-order')).toHaveCount(0)
  await expect(page.getByTestId('grn-open-po')).toBeVisible()
  await shot(page, 'cw-11-warehouse-grn-no-bill-button')
  // the warehouse sees purchase prices on its own orders, so it may read the purchase history; not other customers' selling prices
  expect((await page.request.get(`/api/price-history?side=purchase&sku=${SKU}&party=s2`)).status()).toBe(200)
  expect((await page.request.get(`/api/price-history?side=sales&sku=${SKU}&party=c2`)).status()).toBe(200)
  expect((await page.request.get(`/api/price-history?side=sales&sku=${SKU}&scope=all`)).status()).toBe(403)
})

test('BR-55 (finance): the rest received by the warehouse waits as the next step on its goods receipt', async ({ page }) => {
  await signIn(page, 'arjun')
  const grns = (await apiGet<Row[]>(page, '/goods-receipts')).filter(g => g.poId === cwPo.id).sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))
  await page.goto('/#/procurement/orders')
  await page.getByText(cwPo.docNo).first().click()
  await drawer(page).getByRole('button', { name: grns[0]!.docNo }).first().click()
  await expect(page.getByTestId('grn-bill-order')).toBeVisible()
  await shot(page, 'cw-12-finance-sees-bill-for-warehouse-receipt')
})

test('BR-49/52/53 (sales): an invoice line as flags; history of this customer, then all customers; no purchase prices or cost', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('scan-input').fill(SKU); await page.getByTestId('scan-input').press('Enter')
  const dr = drawer(page)
  expect((await dr.locator('table.line-table tbody tr').first().boundingBox())!.height).toBeLessThanOrEqual(38)
  await expect(page.getByTestId(`avail-${SKU}`)).toBeVisible()
  await expect(page.getByTestId(`last-rate-flag-${SKU}`)).toContainText('50.00')
  await shot(page, 'cw-13-invoice-line-flags')
  await page.getByTestId(`price-hist-${SKU}`).hover()
  await expect(page.getByTestId('price-quick-latest')).toContainText(inv1.docNo)
  await shot(page, 'cw-14-invoice-price-quick-view-this-customer')
  await page.getByTestId(`price-hist-${SKU}`).click()
  await expect(page.getByTestId(`ph-row-${inv1.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`ph-row-${inv2.docNo}`)).toHaveCount(0) // another customer: only on All customers
  await expect(page.getByTestId('ph-side-purchase')).toHaveCount(0)
  await expect(page.getByTestId('ph-no-purchase')).toBeVisible()
  await expect(page.getByTestId('ph-item')).not.toContainText('cost')
  await page.getByTestId('ph-scope-all').click()
  await expect(page.getByTestId(`ph-row-${inv2.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`ph-row-${inv1.docNo}`)).toContainText('this customer')
  await shot(page, 'cw-15-invoice-price-history-all-customers')
  await page.getByTestId('price-hist-close').click()
  await expect(page.getByTestId('price-hist')).toHaveCount(0)
  // a blocking problem stays written on the line, and Post's reason jumps to it
  await page.getByTestId(`qty-${SKU}`).fill('99999')
  await expect(page.getByTestId(`avail-${SKU}`)).toContainText('short for delivery')
  await shot(page, 'cw-16-invoice-short-line-block-sales')
  // the API refuses purchase prices to sales
  expect((await page.request.get(`/api/price-history?side=purchase&sku=${SKU}`)).status()).toBe(403)
  const own = await (await page.request.get(`/api/price-history?side=sales&sku=${SKU}&party=c2`)).json() as Row
  expect(own.item.cost).toBeUndefined()
  expect(own.rows.every((r: Row) => r.partyId === 'c2')).toBe(true)
  await page.keyboard.press('Escape')
  const discard = page.getByTestId('discard-yes')
  if (await discard.isVisible({ timeout: 1500 }).catch(() => false)) await discard.click()
})

test('BR-49 (owner): when posting is held by a short line, the reason under Post jumps to that line', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('scan-input').fill(SKU); await page.getByTestId('scan-input').press('Enter')
  await page.getByTestId(`qty-${SKU}`).fill('99999')
  await expect(page.getByTestId(`avail-${SKU}`)).toContainText('short for delivery')
  await page.getByTestId('scan-input').focus()
  await page.getByTestId('save-short-jump').click()
  await expect(page.getByTestId(`qty-${SKU}`)).toBeFocused()
  await shot(page, 'cw-16b-invoice-short-line-jump-owner')
  await page.keyboard.press('Escape')
  const discard = page.getByTestId('discard-yes')
  if (await discard.isVisible({ timeout: 1500 }).catch(() => false)) await discard.click()
})

test('BR-54 (sales and finance): linked documents from an invoice show its receipt', async ({ page }) => {
  await signIn(page, 'arjun')
  await post(page, '/customer-receipts', { customerId: 'c2', date: day(0), bankAccount: '1010', amount: '105', reference: 'CW', allocations: [{ invoiceId: inv1.id, amount: '105' }] }).catch(async () => {
    const banks = await apiGet<Row[]>(page, '/accounts')
    return post(page, '/customer-receipts', { customerId: 'c2', date: day(0), bankAccount: banks.find(a => a.bank)?.code, amount: '105', reference: 'CW', allocations: [{ invoiceId: inv1.id, amount: '105' }] })
  })
  await page.goto('/#/sales/invoices')
  await page.getByText(inv1.docNo).first().click()
  await page.locator('[data-testid$="-linked"]').first().click()
  await expect(page.getByTestId('linked-docs')).toBeVisible()
  await expect(page.getByTestId(`ld-row-${inv1.docNo}`)).toContainText('this document')
  await expect(page.getByTestId('ld-stage-receipt')).not.toContainText('Nothing received yet')
  await shot(page, 'cw-17-invoice-linked-documents-with-receipt')
})

test('BR-57 (owner): a converted lead goes on to its first quotation, and the button goes once it is made', async ({ page }) => {
  await signIn(page, 'layla')
  const lead = await post(page, '/leads', { name: `Huda Saleh ${REF}`, company: `CW Lighting Studio ${REF} LLC`, phone: '+971 50 555 0142', source: 'Website', city: 'Dubai' })
  await post(page, `/leads/${lead.id}/convert`, {})
  await page.goto('/#/crm/leads')
  // the list opens on Open leads once there are open ones (earlier specs add some); a converted lead is under All
  await page.getByRole('tab', { name: 'All', exact: true }).click()
  await page.getByText(`Huda Saleh ${REF}`).first().click()
  const go = page.getByTestId('lead-quote')
  await expect(go).toBeVisible()
  await shot(page, 'cw-18-converted-lead-create-quotation')
  await go.click()
  await expect(drawer(page)).toContainText(/New quotation|quotation/i)
  await expect(drawer(page).getByTestId('drawer-back')).toBeVisible()
  await shot(page, 'cw-18b-quotation-opened-from-lead')
  // once a quotation is made for the customer, the step is done and the button goes
  const conv = (await apiGet<Row[]>(page, '/leads')).find(x => x.id === lead.id)!
  expect(conv.customerId).toBeTruthy()
  await post(page, '/quotations', { customerId: conv.customerId, branchId: 'BR-DXB', date: day(0), lines: [{ sku: SKU, qty: '1' }] })
  await page.goto('/#/crm/leads')
  await page.reload()
  await page.getByRole('tab', { name: 'All', exact: true }).click()
  await page.getByText(`Huda Saleh ${REF}`).first().click()
  await expect(drawer(page)).toContainText(`Huda Saleh ${REF}`)
  await expect(page.getByTestId('lead-quote')).toHaveCount(0)
  await shot(page, 'cw-18c-lead-after-quotation-button-gone')
})
