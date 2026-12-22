import { test, expect, type Page } from '@playwright/test'

/* Round six combined check (15 Dec): the two changes meet on a goods receipt over two orders that is billed on one bill.
   - Goods Receipts list: one row per receipt naming every order, no Lines column, a click opens the receipt.
   - Bill / receipt panels and linked documents name every order; the bill button goes once the goods are billed.
   - Transfers and Purchase Returns lists: no lines column; the filter still finds a document by an item code.
   Every role (Owner, Finance, Warehouse in Sharjah, Sales in Dubai, HR), laptop and phone. */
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
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const fresh = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const header = (page: Page, label: string) => page.locator('table.dt thead th').filter({ hasText: new RegExp(`^${label}$`) })

const RUN = String(Date.now()).slice(-5), SUP = `Round Six Supplies ${RUN} LLC`
const S: Row = {}
test.describe.configure({ mode: 'serial' })

test('setup (owner): two receipts over two orders each; one billed on one bill, one not; a return; two transfers', async ({ page }) => {
  await signIn(page, 'layla')
  S.sup = await post(page, '/suppliers', { name: SUP, phone: '+971 6 555 0191', city: 'Sharjah', creditDays: 30 })
  const po = async (lines: { sku: string; qty: number; price: string }[]) => {
    const o = await post(page, '/purchase-orders', { supplierId: S.sup.id, wh: 'WH-SHJ', lines: lines.map(l => ({ sku: l.sku, qty: l.qty, unitPrice: l.price })) })
    await post(page, `/purchase-orders/${o.id}/confirm`, {}); return o
  }
  S.p1 = await po([{ sku: 'SWT-1G', qty: 10, price: '12' }])
  S.p2 = await po([{ sku: 'SKT-13A', qty: 8, price: '9' }])
  S.p3 = await po([{ sku: 'DB-12W', qty: 3, price: '140' }])
  S.p4 = await po([{ sku: 'SWT-1G', qty: 6, price: '12' }, { sku: 'SKT-13A', qty: 4, price: '9' }])
  // billed receipt (p1 + p2), and an unbilled receipt (p3 + part of p4: 6 switches of 6, 2 sockets of 4)
  S.g1 = await post(page, '/goods-receipts', { poIds: [S.p1.id, S.p2.id], deliveryNote: 'R6-DN-1', lines: [{ poId: S.p1.id, lineNo: 1, qty: '10' }, { poId: S.p2.id, lineNo: 1, qty: '8' }] })
  S.g2 = await post(page, '/goods-receipts', { poIds: [S.p3.id, S.p4.id], deliveryNote: 'R6-DN-2', lines: [{ poId: S.p3.id, lineNo: 1, qty: '3' }, { poId: S.p4.id, lineNo: 1, qty: '6' }, { poId: S.p4.id, lineNo: 2, qty: '2' }] })
  S.bill = await post(page, '/purchase-bills', { supplierId: S.sup.id, supplierInvoiceNo: `R6-INV-${RUN}`, date: today(), poIds: [S.p1.id, S.p2.id],
    lines: [{ poId: S.p1.id, poLineNo: 1, qty: '10', unitPrice: '12' }, { poId: S.p2.id, poLineNo: 1, qty: '8', unitPrice: '9' }] })
  S.prn = await post(page, '/purchase-returns', { poId: S.p2.id, date: today(), reason: 'Two sockets cracked', lines: [{ lineNo: 1, qty: '2' }] })
  S.t1 = await post(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', notes: 'Round six', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'TUB-T8', qty: 2 }] })
  S.t2 = await post(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-DXB-AQZ', notes: 'Round six Dubai only', lines: [{ sku: 'TUB-T8', qty: 1 }] })
})

const grnList = async (page: Page, who: string, seesBillButtons: boolean) => {
  await fresh(page, '/#/procurement/receipts')
  await expect(page.locator('table.dt thead')).toBeVisible()
  await expect(header(page, 'Lines')).toHaveCount(0)
  for (const [g, a, b] of [[S.g1, S.p1, S.p2], [S.g2, S.p3, S.p4]]) {
    await expect(rowOf(page, g.docNo)).toHaveCount(1)
    await expect(rowOf(page, g.docNo)).toContainText(a.docNo)
    await expect(rowOf(page, g.docNo)).toContainText(b.docNo)
  }
  // whole-receipt values: 10×12 + 8×9 = 192; 3×140 + 6×12 + 2×9 = 510
  await expect(rowOf(page, S.g1.docNo)).toContainText('192.00')
  await expect(rowOf(page, S.g2.docNo)).toContainText('510.00')
  await shot(page, `r6-${who}-01-grn-list`)
  // the billed receipt: opens itself, both orders named, no bill button (already billed)
  await rowOf(page, S.g1.docNo).getByText(S.g1.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-orders')).toContainText(S.p1.docNo)
  await expect(page.getByTestId('grn-orders')).toContainText(S.p2.docNo)
  await expect(page.getByTestId('grn-bill-order')).toHaveCount(0)
  await shot(page, `r6-${who}-02-billed-grn-no-bill-button`)
  // its linked documents: both orders, the receipt, and (for roles that see bills) the bill and return
  await drawer(page).locator('[data-testid$="-linked"]').first().click()
  const ld = page.getByTestId('linked-docs').last()
  await expect(ld).toBeVisible()
  await expect(ld.getByTestId(`ld-row-${S.p1.docNo}`)).toHaveCount(1)
  await expect(ld.getByTestId(`ld-row-${S.p2.docNo}`)).toHaveCount(1)
  await expect(ld.getByTestId(`ld-row-${S.g1.docNo}`)).toHaveCount(1)
  if (seesBillButtons) await expect(ld.getByTestId(`ld-row-${S.bill.docNo}`)).toHaveCount(1)
  await shot(page, `r6-${who}-03-billed-grn-linked-documents`)
  await page.keyboard.press('Escape')
  // the unbilled receipt: the bill button only for roles that bill
  await fresh(page, '/#/procurement/receipts')
  await rowOf(page, S.g2.docNo).getByText(S.g2.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-orders')).toContainText(S.p4.docNo)
  await expect(page.getByTestId('grn-bill-order')).toHaveCount(seesBillButtons ? 1 : 0)
  await shot(page, `r6-${who}-04-unbilled-grn-bill-button-${seesBillButtons ? 'shown' : 'hidden'}`)
}

const transfersList = async (page: Page, who: string, seesDubaiOnly: boolean) => {
  await fresh(page, '/#/inventory/transfers')
  await expect(page.locator('table.dt thead')).toBeVisible()
  // the branch last chosen is remembered for the person, also from another suite on the same server
  const branch = page.getByRole('combobox', { name: 'Branch', exact: true })
  if (seesDubaiOnly && await branch.count()) await branch.selectOption({ label: 'All branches' })
  // item lines stay out of the list; since 15 Dec (e9a2939, "a Lines count takes the width") it shows how many lines instead
  await expect(header(page, 'Lines')).toHaveCount(1)
  await expect(header(page, 'Items')).toHaveCount(0)
  await expect(rowOf(page, S.t1.docNo)).toHaveCount(1)
  await expect(rowOf(page, S.t2.docNo)).toHaveCount(seesDubaiOnly ? 1 : 0)
  await shot(page, `r6-${who}-05-transfers-list-no-lines`)
  // the filter still finds a transfer by an item code on it
  const box = page.getByTestId('grid-search')
  await box.fill('LED-12')
  await expect(rowOf(page, S.t1.docNo)).toHaveCount(1)
  await expect(rowOf(page, S.t2.docNo)).toHaveCount(0)
  await shot(page, `r6-${who}-06-transfers-filter-by-item`)
  await box.fill('')
  // a click opens the transfer with its lines
  await rowOf(page, S.t1.docNo).getByText(S.t1.docNo, { exact: true }).click()
  await expect(drawer(page)).toContainText(S.t1.docNo)
  await expect(drawer(page)).toContainText('LED-12')
  await shot(page, `r6-${who}-07-transfer-opens-with-lines`)
}

const returnsList = async (page: Page, who: string) => {
  await fresh(page, '/#/procurement/returns')
  await expect(rowOf(page, S.prn.docNo)).toHaveCount(1)
  await expect(header(page, 'Items')).toHaveCount(0)
  await expect(header(page, 'Lines')).toHaveCount(0)
  await shot(page, `r6-${who}-08-purchase-returns-no-lines`)
}

test('owner: receipts, transfers and returns lists; billed receipt has no bill button, unbilled has one', async ({ page }) => {
  await signIn(page, 'layla')
  await grnList(page, 'owner', true)
  await transfersList(page, 'owner', true)
  await returnsList(page, 'owner')
})

test('finance: the same lists; the bill button on the unbilled receipt opens a bill for both orders, then goes', async ({ page }) => {
  await signIn(page, 'arjun')
  await grnList(page, 'finance', true)
  // next step from the receipt: one bill for both of its orders, both ticked, every line there, on the same screen
  await page.getByTestId('grn-bill-order').click()
  await expect(page.getByTestId('bill-multi-orders')).toBeVisible()
  await expect(page.getByTestId(`bill-multi-pick-${S.p3.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`bill-multi-pick-${S.p4.docNo}`)).toBeChecked()
  const lines = page.getByTestId('bill-multi-lines')
  await expect(lines).toContainText('DB-12W'); await expect(lines).toContainText('SWT-1G'); await expect(lines).toContainText('SKT-13A')
  await expect(page.getByTestId('bill-multi-lines-count')).toContainText('3 of 3')
  await page.getByTestId('bill-multi-ref').fill(`R6-INV2-${RUN}`)
  await shot(page, 'r6-finance-09-bill-from-two-order-receipt')
  await page.getByTestId('bill-multi-save').click()
  await expect.poll(async () => (await (await page.request.get(`/api/purchase-bills?supplierId=${S.sup.id}`)).json() as Row[]).find(b => b.supplierInvoiceNo === `R6-INV2-${RUN}`)?.docNo ?? '').not.toBe('')
  S.bill2 = (await (await page.request.get(`/api/purchase-bills?supplierId=${S.sup.id}`)).json() as Row[]).find(b => b.supplierInvoiceNo === `R6-INV2-${RUN}`)!
  await expect(drawer(page)).toContainText(S.bill2.docNo)
  await shot(page, 'r6-finance-09b-bill-saved-opens')
  await fresh(page, '/#/procurement/receipts')
  await rowOf(page, S.g2.docNo).getByText(S.g2.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-bill-order')).toHaveCount(0)
  await shot(page, 'r6-finance-10-after-bill-button-gone')
  // the bills list: one row naming both orders
  await fresh(page, '/#/finance/bills'); await page.getByRole('tab', { name: 'All' }).click()
  const b = page.getByRole('row', { name: new RegExp(S.bill2.docNo) })
  await expect(b).toHaveCount(1); await expect(b).toContainText(S.p3.docNo); await expect(b).toContainText(S.p4.docNo)
  await shot(page, 'r6-finance-11-bills-list-one-row')
  await returnsList(page, 'finance')
})

test('warehouse, Sharjah: receipts without bill buttons; transfers into Sharjah only; returns list', async ({ page }) => {
  await signIn(page, 'yousuf')
  await grnList(page, 'warehouse', false)
  await transfersList(page, 'warehouse', false)
  await returnsList(page, 'warehouse')
})

test('search: the receipt hit names both orders and opens the receipt', async ({ page }) => {
  await signIn(page, 'layla')
  await fresh(page, '/#/procurement/receipts')
  await page.getByTestId('global-search').fill(S.g1.docNo)
  const hit = page.getByRole('option').filter({ hasText: S.g1.docNo }).first()
  await expect(hit).toContainText(S.p1.docNo); await expect(hit).toContainText(S.p2.docNo)
  await shot(page, 'r6-search-01-grn-hit')
  await hit.click()
  await expect(page.getByTestId('grn-orders')).toContainText(S.p2.docNo)
})

test('sales (Dubai) and HR: no receipts, returns or transfers into Sharjah', async ({ page }) => {
  await signIn(page, 'aisha')
  await fresh(page, '/#/procurement/receipts')
  await expect(page.locator('table.dt tbody tr').filter({ hasText: S.g1.docNo })).toHaveCount(0)
  await shot(page, 'r6-sales-01-no-receipts')
  await fresh(page, '/#/procurement/returns')
  await expect(page.locator('table.dt tbody tr').filter({ hasText: S.prn.docNo })).toHaveCount(0)
  await signIn(page, 'mariam')
  await fresh(page, '/#/inventory/transfers')
  await expect(page.locator('table.dt tbody tr').filter({ hasText: S.t1.docNo })).toHaveCount(0)
  await shot(page, 'r6-hr-01-no-transfers')
})

test('phone: receipts and transfers as cards, one per document, a tap opens it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await fresh(page, '/#/procurement/receipts')
  await expect(page.getByText(S.g2.docNo, { exact: true })).toHaveCount(1)
  await shot(page, 'r6-phone-01-receipts')
  await page.getByText(S.g2.docNo, { exact: true }).click()
  await expect(page.getByTestId('grn-orders')).toContainText(S.p3.docNo)
  await shot(page, 'r6-phone-02-receipt-open')
  await fresh(page, '/#/inventory/transfers')
  await expect(page.getByText(S.t1.docNo, { exact: true })).toHaveCount(1)
  await shot(page, 'r6-phone-03-transfers')
  await page.getByText(S.t1.docNo, { exact: true }).click()
  await expect(drawer(page)).toContainText('LED-12')
  await shot(page, 'r6-phone-04-transfer-open')
})

test('tablet 768: receipts and transfers lists, no lines column; totals stay in view', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await signIn(page, 'layla')
  await fresh(page, '/#/procurement/receipts')
  await expect(header(page, 'Lines')).toHaveCount(0)
  await expect(rowOf(page, S.g1.docNo)).toHaveCount(1)
  await shot(page, 'r6-tablet-01-receipts')
  await fresh(page, '/#/inventory/transfers')
  // no item lines; the Lines count (e9a2939, 15 Dec) is one narrow number column
  await expect(header(page, 'Lines')).toHaveCount(1)
  await expect(header(page, 'Items')).toHaveCount(0)
  await expect(rowOf(page, S.t1.docNo)).toHaveCount(1)
  await shot(page, 'r6-tablet-02-transfers')
})
