import { summaryView } from './register-view.ts'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BRD v1.2 stream B (procurement), each role on the screens: a purchase order in boxes with a line discount and a
   discount on the whole order (BR-38, BR-42), its print and PDF (BR-36), a part receipt, two orders of one supplier
   received on one goods receipt (BR-40/BR-63, D8), the bill that carries the order discount once, and the payables
   ageing, payables due, purchase register and goods receipt register (BR-43 to BR-46). Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const SKU = 'BRDB-TIE'

let po1: Row, po2: Row, po3: Row, poDxb: Row

// each test starts on the user's default branch, whatever branch an earlier spec left them on (kept per user since 14 Dec)
test.beforeEach(() => forgetBranches())

test('setup (owner): an item bought in boxes of 10', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await page.request.post('/api/items', { data: { sku: SKU, name: 'Cable tie pack 200mm', uom: 'PCS', brand: 'Philips', category: 'Accessories', stdCost: '20', salePrice: '35', units: [{ uom: 'BOX', factor: '10' }], buyUom: 'BOX' } })
  expect([200, 201, 409]).toContain(r.status())
})

test('finance raises an order in boxes with 10% off a line and AED 104 off the whole order; VAT is on what is left', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = drawer(page)
  await page.getByTestId('po-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await dr.getByRole('combobox').nth(1).selectOption('WH-SHJ')
  await addItem(page, SKU)
  await page.getByTestId(`uom-${SKU}`).selectOption('BOX')
  await page.getByTestId(`qty-${SKU}`).fill('10') // 10 boxes = 100 pieces
  await page.getByTestId(`amt-${SKU}`).fill('200') // AED 200 a box = 20 a piece
  await page.getByTestId(`disc-${SKU}`).fill('10')
  await addItem(page, 'SWT-1G')
  await page.getByTestId('qty-SWT-1G').fill('50')
  await page.getByTestId('amt-SWT-1G').fill('6')
  await page.getByTestId('po-doc-discount').fill('104')
  // 2000 − 200 + 300 = 2100, less 104 = 1996; VAT 99.80
  await expect(page.getByTestId('po-line-disc')).toContainText('200.00')
  await expect(page.getByTestId('po-order-disc')).toContainText('104.00')
  await expect(dr.locator('.totals').last()).toContainText('1,996.00')
  await shot(page, 'brd-b-01-po-new-units-line-and-order-discount')
  const sent: Row[] = []
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/purchase-orders')) sent.push(r.postDataJSON()) })
  await page.getByTestId('po-issue').click()
  const ask = page.getByTestId('buy-confirm-issue')
  if (await ask.isVisible({ timeout: 1500 }).catch(() => false)) await ask.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\S+ (issued|saved)/)
  expect(Number(sent[0]!.docDiscount)).toBe(104)
  expect((sent[0]!.lines as Row[])[0]).toMatchObject({ sku: SKU, discountPct: '10', uom: 'BOX' })
  const no = (await toast(page).innerText()).match(/PO-\S+?\d{5}/)![0]
  po1 = (await apiGet<Row[]>(page, '/purchase-orders')).find(p => p.docNo === no)!
  const full = await apiGet<Row>(page, `/purchase-orders/${po1.id}`)
  expect(full.subtotal).toBe('1996.00'); expect(full.vat).toBe('99.80'); expect(full.total).toBe('2095.80')
  expect(full.lines[0].uom).toBe('BOX'); expect(full.lines[0].netUnit).toBe('18.0000') // the line discount only: the order discount is a ledger entry of its own (client, 26 Dec)
  await expect(drawer(page)).toContainText(po1.docNo)
  await expect(page.getByTestId(`po-disc-${SKU}`)).toContainText('10%')
  await expect(page.getByTestId('po-view-order-disc')).toContainText('104.00')
  await shot(page, 'brd-b-02-po-view-discounts-and-units')
})

test('the order prints (or saves as PDF) with the supplier, delivery, units, discounts, VAT and totals', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto(`/#/procurement/orders`)
  await page.getByText(po1.docNo).first().click()
  await page.getByTestId('po-print').click()
  const frame = page.getByTestId('print-frame').last()
  await expect(frame).toHaveAttribute('data-doc', 'purchase-order')
  const html = await frame.evaluate((f: HTMLIFrameElement) => f.contentDocument!.documentElement.outerHTML)
  expect(html).toContain('Purchase Order'); expect(html).toContain(po1.docNo); expect(html).toContain('Northgate Switchgear Trading LLC')
  expect(html).toContain('10 BOX'); expect(html).toContain('Order discount'); expect(html).toContain('2,095.80'); expect(html).toContain('Sharjah')
  const p2 = await page.context().newPage(); await p2.setContent(html); await p2.setViewportSize({ width: 1000, height: 1300 })
  if (SHOTS) await p2.screenshot({ path: `${SHOTS}/brd-b-03-po-printed-a4.png`, fullPage: true })
  await p2.close()
})

test('warehouse, Sharjah: part receipt of 4 of the 10 boxes; stock comes in at the discounted cost', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByText(po1.docNo).first().click()
  await page.getByTestId(`po-receive-${SKU}`).fill('40')
  await page.getByTestId('po-receive-SWT-1G').fill('0')
  await shot(page, 'brd-b-04-po-part-receipt-before')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/Goods received into Sharjah Branch Warehouse/)
  const full = await apiGet<Row>(page, `/purchase-orders/${po1.id}`)
  expect(full.status).toBe('partly_received'); expect(full.lines[0].received).toBe('40.0000')
  const grn = (await apiGet<Row[]>(page, '/goods-receipts')).find(g => g.poId === po1.id)!
  expect(grn.lines[0].unitCost).toBe('18.0000')
  await shot(page, 'brd-b-05-po-after-part-receipt')
})

test('setup (finance): two more open orders of the same supplier for Sharjah, and one for Dubai', async ({ page }) => {
  await signIn(page, 'arjun')
  po2 = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 10, unitPrice: '140' }, { sku: 'SKT-13A', qty: 30, unitPrice: '8.50' }] })
  po3 = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 5, unitPrice: '142', discountPct: '5' }] })
  poDxb = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'DB-12W', qty: 2, unitPrice: '140' }] })
  for (const o of [po2, po3, poDxb]) await post(page, `/purchase-orders/${o.id}/confirm`, {})
})

test('owner: the multi-order receipt greys out the Dubai order with the reason (D8)', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId(`grn-multi-pick-${po2.docNo}`).check()
  await expect(page.getByTestId(`grn-multi-off-${poDxb.docNo}`)).toContainText(/another branch|delivered to/)
  await expect(page.getByTestId(`grn-multi-pick-${poDxb.docNo}`)).toBeDisabled()
  await shot(page, 'brd-b-06-multi-receipt-d8-other-store-greyed')
})

test('warehouse, Sharjah: one goods receipt for two orders (line 1 on both), a part quantity on one; each order keeps its own status', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByText(po2.docNo).first().click()
  // the button shows only because other open orders of this supplier can come in with this one
  await expect(page.getByTestId('po-receive-multi')).toBeVisible()
  await page.getByTestId('po-receive-multi').click()
  await expect(page.getByTestId(`grn-multi-pick-${po2.docNo}`)).toBeChecked()
  // the Dubai order is not this storekeeper's: it is not offered at all
  await expect(page.getByTestId(`grn-multi-po-${poDxb.docNo}`)).toHaveCount(0)
  await page.getByTestId(`grn-multi-pick-${po3.docNo}`).check()
  await page.getByTestId(`grn-multi-qty-${po2.docNo}-2`).fill('12') // 12 of 30 sockets
  await page.getByTestId(`grn-multi-qty-${po2.docNo}-2`).fill('31')
  await expect(page.getByTestId('grn-multi-over')).toBeVisible()
  await expect(page.getByTestId('grn-multi-save')).toBeDisabled()
  await shot(page, 'brd-b-07-multi-receipt-over-quantity-refused')
  await page.getByTestId(`grn-multi-qty-${po2.docNo}-2`).fill('12')
  await page.getByTestId('grn-multi-dn').fill('NSW-DN-MULTI')
  await shot(page, 'brd-b-08-multi-receipt-two-orders')
  await page.getByTestId('grn-multi-save').click()
  await expect(toast(page)).toContainText(new RegExp(`against .*${po2.docNo}`))
  await expect(page.getByTestId('grn-orders')).toContainText(po2.docNo)
  await expect(page.getByTestId('grn-orders')).toContainText(po3.docNo)
  await expect(page.getByTestId('grn-lines')).toContainText(`${po3.docNo} · line 1`)
  await shot(page, 'brd-b-09-grn-two-orders')
  expect((await apiGet<Row>(page, `/purchase-orders/${po2.id}`)).status).toBe('partly_received')
  expect((await apiGet<Row>(page, `/purchase-orders/${po3.id}`)).status).toBe('received')
  // po3 is fully received: its own receive buttons are gone
  await page.goto('/#/procurement/orders')
  await page.getByText(po3.docNo).first().click()
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await expect(page.getByTestId('po-receive-multi')).toHaveCount(0)
  await shot(page, 'brd-b-10-po-received-no-receive-buttons')
})

test('finance bills the 4 boxes received: the order discount comes over once, so the bill matches the receipt', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/orders')
  await page.getByText(po1.docNo).first().click()
  await page.getByTestId('po-bill').click()
  await expect(page.getByTestId('bill-po-lines')).toBeVisible()
  await expect(page.getByTestId(`bill-po-disc-${SKU}`)).toContainText('80.00') // 10% of 800; the order's own discount shows under the lines
  await expect(page.getByTestId('bill-doc-discount')).toHaveValue('35.66') // 40 of 100 pieces: 89.14 × 40%
  await expect(page.getByTestId('bill-po-total')).toContainText('684.34')
  await page.getByTestId('bill-ref').fill('NSW-INV-BRD-1')
  await page.getByTestId('bill-po-total').scrollIntoViewIfNeeded()
  await shot(page, 'brd-b-11-bill-from-po-discount-carried')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill BILL-\S+ recorded/)
  const bill = (await apiGet<Row[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === 'NSW-INV-BRD-1')!
  expect(bill.subtotal).toBe('684.34'); expect(bill.total).toBe('718.56')
})

const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
test('finance: payables ageing with drill-down to the bills, and the due and overdue printout', async ({ page }) => {
  await signIn(page, 'arjun')
  // an old bill, 95 days overdue, part paid: 525 owed of 1,050 less 300 paid
  // an earlier spec may have filed a VAT return for that quarter: then the bill goes a quarter further back, still over 90 days
  let old: Row | undefined
  for (let back = 0; back < 4 && !old; back++) {
    const r = await page.request.post('/api/purchase-bills', { data: { supplierId: 's4', supplierInvoiceNo: 'LB-OLD-77', branchId: 'BR-SHJ', date: day(-100 - 92 * back), dueDate: day(-95 - 92 * back), lines: [{ account: '6200', description: 'Shop fit-out repairs', unitPrice: '1000' }] } })
    if (r.status() === 409 && /VAT return .* is filed/.test(await r.text())) continue
    expect(r.status(), await r.text()).toBe(200)
    old = await r.json() as Row
  }
  if (!old) throw new Error('every quarter tried has a filed VAT return')
  await post(page, '/supplier-payments', { supplierId: 's4', bankAccount: '1110', amount: '300', date: day(-20), allocations: [{ billId: old.id, amount: '300' }] })
  await page.goto('/#/finance/payables-ageing')
  await expect(page.getByTestId('pa-table')).toContainText('Northgate Switchgear Trading LLC')
  await expect(page.getByTestId('pa-control')).toContainText('Accounts Payable ledger')
  await expect(page.getByTestId('pa-table')).toContainText('Lumenbay Accessories FZCO')
  await shot(page, 'brd-b-12-payables-ageing')
  await page.getByTestId('pa-bucket').selectOption('over90')
  await expect(page.getByTestId('pa-docs')).toContainText('LB-OLD-77')
  await expect(page.getByTestId('pa-docs')).toContainText('750.00') // 1,050 less 300 paid
  await expect(page.getByTestId('pa-docs')).not.toContainText('NSW-INV-BRD-1')
  await shot(page, 'brd-b-12b-payables-ageing-over-90-part-paid')
  await page.getByTestId('pa-bucket').selectOption('')
  await page.getByTestId('pa-table').getByText('Northgate Switchgear Trading LLC').first().click()
  await expect(page.getByTestId('pa-docs')).toContainText('NSW-INV-BRD-1')
  await shot(page, 'brd-b-13-payables-ageing-drill-to-bills')
  await page.getByTestId('pa-docs').getByText('NSW-INV-BRD-1').first().click()
  await expect(drawer(page)).toContainText('NSW-INV-BRD-1')
  await shot(page, 'brd-b-14-payables-drill-opens-bill')
  await page.goto('/#/finance/payables-due')
  await expect(page.getByTestId('pa-docs')).toContainText('LB-OLD-77')
  await expect(page.getByTestId('pa-docs')).not.toContainText('NSW-INV-BRD-1') // not due yet: left off the due list
  await shot(page, 'brd-b-15a-payables-due-and-overdue')
  await page.getByTestId('pd-all').click()
  await expect(page.getByTestId('pa-docs')).toContainText('NSW-INV-BRD-1')
  await shot(page, 'brd-b-15-payables-due-all-open')
  await page.getByTestId('share-print').click()
  const html = await page.getByTestId('print-frame').last().evaluate((f: HTMLIFrameElement) => f.contentDocument!.documentElement.outerHTML)
  expect(html).toContain('Payables Due'); expect(html).toContain('Subtotal Northgate Switchgear Trading LLC')
  const p2 = await page.context().newPage(); await p2.setContent(html)
  if (SHOTS) await p2.screenshot({ path: `${SHOTS}/brd-b-16-payables-due-printed.png`, fullPage: true })
  await p2.close()
})

test('finance: purchase register, summary and by line, with gross, discounts, net, VAT and the ledger check', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/purchase-register'); await summaryView(page)
  await expect(page.getByTestId('preg-table')).toContainText('NSW-INV-BRD-1')
  await expect(page.getByTestId('preg-control')).toContainText('difference AED 0.00')
  await page.getByTestId('preg-invoice').fill('brd-1')
  for (const x of ['80.00', '35.66']) await expect(page.getByTestId('preg-table')).toContainText(x) // line discount, bill discount
  await shot(page, 'brd-b-17-purchase-register-summary')
  await page.getByTestId('preg-detail').click()
  await expect(page.getByTestId('preg-lines')).toContainText(SKU)
  await expect(page.getByTestId('preg-lines')).toContainText('BOX')
  await shot(page, 'brd-b-18-purchase-register-by-line')
})

test('warehouse, Sharjah: goods receipt register shows both orders on one receipt, billed and still to bill, and agrees with the stock ledger', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/grn-register'); await summaryView(page)
  await expect(page.getByTestId('greg-table')).toContainText('NSW-DN-MULTI')
  await expect(page.getByTestId('greg-table')).toContainText(`${po2.docNo}`)
  await expect(page.getByTestId('grn-register')).toContainText('Agrees')
  await shot(page, 'brd-b-19-grn-register')
  await page.getByTestId('greg-detail').click()
  await expect(page.getByTestId('greg-lines')).toContainText(`${po3.docNo} · 1`)
  await shot(page, 'brd-b-20-grn-register-by-line')
  // the storekeeper has no finance view: the payables reports refuse
  await page.goto('/#/finance/payables-ageing')
  await shot(page, 'brd-b-21-warehouse-no-payables-ageing')
  const r = await page.request.get('/api/reports/payables')
  expect(r.status()).toBe(403)
})

test('sales and HR cannot read the payables or purchase registers', async ({ page }) => {
  await signIn(page, 'aisha')
  expect((await page.request.get('/api/reports/payables')).status()).toBe(403)
  expect((await page.request.get(`/api/reports/purchase-register?from=2026-01-01&to=2026-12-31`)).status()).toBe(403)
  await page.goto('/#/finance/purchase-register')
  await shot(page, 'brd-b-22-sales-no-purchase-register')
  await signIn(page, 'mariam')
  expect((await page.request.get(`/api/reports/grn-register?from=2026-01-01&to=2026-12-31`)).status()).toBe(403)
})
