import { test, expect, type Page } from '@playwright/test'

/* UAT 15 Dec: the Goods Receipts list. A receipt that took several purchase orders showed once per order, and a click on
   any receipt of an order opened the order, not the receipt. Now: one row per receipt with every order number, no Lines
   column, and a click (or a search hit) opens the receipt itself. Each role, and a receipt of another branch. */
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
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const rowOf = (page: Page, no: string) => page.locator('table.dt tbody tr').filter({ has: page.getByText(no, { exact: true }) })

let poA: Row, poB: Row, poC: Row, poOne: Row, poDxb: Row, multi: Row, single: Row, dxb: Row, loose: Row

test('setup (owner): three orders of one supplier on one receipt, a single-order receipt, a Dubai receipt and one without an order', async ({ page }) => {
  await signIn(page, 'layla')
  poA = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 4, unitPrice: '140' }, { sku: 'SKT-13A', qty: 20, unitPrice: '8.50' }] })
  poB = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: 30, unitPrice: '6' }] })
  poC = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 6, unitPrice: '141' }] })
  poOne = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'SKT-13A', qty: 10, unitPrice: '8.50' }] })
  poDxb = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'DB-12W', qty: 2, unitPrice: '140' }] })
  for (const o of [poA, poB, poC, poOne, poDxb]) await post(page, `/purchase-orders/${o.id}/confirm`, {})
  // part of order A (12 of 20 sockets), all of B and C, on one receipt
  multi = await post(page, '/goods-receipts', { poIds: [poA.id, poB.id, poC.id], deliveryNote: 'NSW-DN-3PO', lines: [
    { poId: poA.id, lineNo: 1, qty: '4' }, { poId: poA.id, lineNo: 2, qty: '12' }, { poId: poB.id, lineNo: 1, qty: '30' }, { poId: poC.id, lineNo: 1, qty: '6' }] })
  single = await post(page, '/goods-receipts', { poId: poOne.id, deliveryNote: 'NSW-DN-1PO', lines: [{ lineNo: 1, qty: '10' }] })
  dxb = await post(page, '/goods-receipts', { poId: poDxb.id, deliveryNote: 'NSW-DN-DXB', lines: [{ lineNo: 1, qty: '2' }] })
  loose = await post(page, '/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', deliveryNote: 'NSW-DN-NOPO', lines: [{ sku: 'SWT-1G', qty: '5', unitCost: '6' }] })
})

const checkList = async (page: Page, who: string, seesDubai: boolean | null) => {
  await page.goto('/#/procurement/receipts')
  await expect(page.locator('table.dt thead')).toBeVisible()
  // no Lines column
  await expect(page.locator('table.dt thead th').filter({ hasText: /^Lines$/ })).toHaveCount(0)
  // the three-order receipt: one row, every order number, the whole receipt's value (4×140 + 12×8.50 + 30×6 + 6×141 = 1,688)
  await expect(rowOf(page, multi.docNo)).toHaveCount(1)
  const r = rowOf(page, multi.docNo)
  for (const o of [poA, poB, poC]) await expect(r).toContainText(o.docNo)
  await expect(r).toContainText('1,688.00')
  await expect(rowOf(page, single.docNo)).toHaveCount(1)
  await expect(rowOf(page, single.docNo)).toContainText(poOne.docNo)
  await expect(rowOf(page, loose.docNo)).toHaveCount(1)
  // null: the role works in the branch it last chose (kept per user), so whether Dubai shows depends on that choice
  if (seesDubai !== null) await expect(rowOf(page, dxb.docNo)).toHaveCount(seesDubai ? 1 : 0)
  await shot(page, `grn-list-${who}-01-one-row-per-receipt`)
  // search by an item on the receipt still finds it, though the lines are not shown
  const box = page.getByTestId('grid-search')
  await box.fill('SWT-1G')
  await expect(rowOf(page, multi.docNo)).toHaveCount(1)
  await expect(rowOf(page, single.docNo)).toHaveCount(0)
  await box.fill('')
  // a click opens the receipt, with its three orders
  await rowOf(page, multi.docNo).getByText(multi.docNo, { exact: true }).click()
  await expect(drawer(page)).toContainText(multi.docNo)
  await expect(page.getByTestId('grn-orders')).toContainText(poA.docNo)
  await expect(page.getByTestId('grn-orders')).toContainText(poB.docNo)
  await expect(page.getByTestId('grn-orders')).toContainText(poC.docNo)
  await expect(page.getByTestId('grn-lines')).toBeVisible()
  await shot(page, `grn-list-${who}-02-click-opens-the-receipt`)
  // the single-order receipt opens the receipt too, with a button to its order
  await page.keyboard.press('Escape')
  await page.goto('/#/procurement/receipts')
  await rowOf(page, single.docNo).getByText(single.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-lines')).toBeVisible()
  await expect(drawer(page)).toContainText(single.docNo)
  await expect(page.getByTestId('grn-open-po')).toContainText(poOne.docNo)
  await shot(page, `grn-list-${who}-03-single-order-receipt-opens-receipt`)
  // the order is one click away from the receipt
  await page.getByTestId('grn-open-po').click()
  await expect(drawer(page)).toContainText(poOne.docNo)
}

test('owner: one row per receipt, every order on it, a click opens the receipt; finance bill button from the receipt', async ({ page }) => {
  await signIn(page, 'layla')
  await checkList(page, 'owner', true)
})

test('warehouse, Sharjah: the same; the Dubai receipt is not listed; no bill button', async ({ page }) => {
  await signIn(page, 'yousuf')
  await checkList(page, 'warehouse', false)
  await page.goto('/#/procurement/receipts')
  await rowOf(page, multi.docNo).getByText(multi.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-bill-order')).toHaveCount(0)
})

test('finance: the same, and Record supplier bill shows on the receipt while its goods are unbilled', async ({ page }) => {
  await signIn(page, 'arjun')
  await checkList(page, 'finance', null)
  await page.goto('/#/procurement/receipts')
  await rowOf(page, multi.docNo).getByText(multi.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-bill-order')).toBeVisible()
  await shot(page, 'grn-list-finance-04-bill-button-on-receipt')
})

test('search: a goods receipt found in the top search opens the receipt, not its order', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/receipts')
  const s = page.getByTestId('global-search')
  await s.fill(multi.docNo)
  const hit = page.getByRole('option').filter({ hasText: multi.docNo }).first()
  await expect(hit).toBeVisible()
  // the hit names every order on the receipt
  for (const o of [poA, poB, poC]) await expect(hit).toContainText(o.docNo)
  await shot(page, 'grn-list-search-01-hit')
  await hit.click()
  await expect(page.getByTestId('grn-orders')).toContainText(poB.docNo)
  await shot(page, 'grn-list-search-02-opens-receipt')
})

test('sales: no goods receipts list (no purchasing rights)', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/procurement/receipts')
  await expect(page.locator('table.dt tbody tr').filter({ hasText: multi.docNo })).toHaveCount(0)
  await shot(page, 'grn-list-sales-01-no-access')
})

test('phone: one row per receipt and a tap opens it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/procurement/receipts')
  const card = page.getByText(multi.docNo, { exact: true })
  await expect(card).toHaveCount(1)
  await shot(page, 'grn-list-phone-01-one-card')
  await card.click()
  await expect(page.getByTestId('grn-orders')).toContainText(poA.docNo)
  await shot(page, 'grn-list-phone-02-opens-receipt')
})
