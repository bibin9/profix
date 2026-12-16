import { test, expect, type Page } from '@playwright/test'

/* BRD v1.3, stream G. BR-95: a purchase order shows Pending receipt once issued, Partially received while goods come in,
   Pending billing once everything is in and the bill is still to come, and Closed (billed) at the end, on the list and its
   tabs, the order panel, the documents linked to it and the purchase order report. BR-98: an order can be changed after goods
   came in: lines added and quantities raised; a received line keeps its price and unit and never goes below what came in; a
   billed line is locked; Change order goes once everything is received and billed. As Owner, Finance, the Sharjah
   storekeeper and Sales, at Sharjah and Dubai. Makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
type Row = Record<string, any>
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const fresh = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible() }
const openPO = async (page: Page, no: string) => {
  await fresh(page, '/#/procurement/orders')
  await page.getByRole('cell', { name: no, exact: true }).click()
  await expect(drawer(page)).toContainText(no)
}
const badge = (page: Page) => drawer(page).locator('.badge').first()

let sharjah: { id: string; docNo: string }
let dubai: { id: string; docNo: string }

test('owner: a new order reads Pending receipt on the list, its tabs and its panel', async ({ page }) => {
  await signIn(page, 'layla')
  sharjah = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-SHJ', date: today(), lines: [{ sku: 'LED-06', qty: '10', unitPrice: '14' }, { sku: 'LED-18', qty: '5', unitPrice: '29' }] })
  await api(page, 'POST', `/purchase-orders/${sharjah.id}/confirm`)
  dubai = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'TUB-T8', qty: '6', unitPrice: '11' }, { sku: 'BLB-09', qty: '20', unitPrice: '4.5' }] })
  await api(page, 'POST', `/purchase-orders/${dubai.id}/confirm`)
  await fresh(page, '/#/procurement/orders')
  const tabs = page.locator('.seg[role=tablist]')
  for (const t of ['All', 'Pending Receipt', 'Partially Received', 'Pending Billing', 'Closed (Billed)']) await expect(tabs.getByRole('tab', { name: t, exact: true })).toBeVisible()
  await expect(tabs.getByRole('tab', { name: 'Open', exact: true })).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: 'Received', exact: true })).toHaveCount(0)
  await expect(page.getByRole('row', { name: new RegExp(sharjah.docNo) })).toContainText('Pending receipt')
  await tabs.getByRole('tab', { name: 'Pending Receipt', exact: true }).click()
  await expect(page.getByRole('cell', { name: sharjah.docNo, exact: true })).toBeVisible()
  await shot(page, 'g-01-po-list-pending-receipt-tab')
  await page.getByRole('cell', { name: sharjah.docNo, exact: true }).click()
  await expect(badge(page)).toHaveText(/Pending receipt/)
  // nothing received yet: Change order is the old change (lines can be removed)
  await expect(drawer(page).getByTestId('po-amend')).toBeVisible()
  await shot(page, 'g-02-po-view-pending-receipt')
})

test('Sharjah storekeeper: receives part; the order reads Partially received; no Change order for the warehouse', async ({ page }) => {
  await signIn(page, 'yousuf')
  await openPO(page, sharjah.docNo)
  await drawer(page).getByTestId('po-receive-LED-06').fill('4')
  await drawer(page).getByTestId('po-receive-LED-18').fill('0')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  const po = await api(page, 'GET', `/purchase-orders/${sharjah.id}`)
  expect(po.lines.map((l: Row) => Number(l.received))).toEqual([4, 0])
  await openPO(page, sharjah.docNo)
  await expect(badge(page)).toHaveText(/Partially received/)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await shot(page, 'g-03-warehouse-part-received-no-change-order')
})

test('owner (Admin): changes the part-received order: received line locked to its price and quantity floor, a line added; finance no longer may (client answer 15 Dec 4.9)', async ({ page }) => {
  // 16 Dec 2.3, answered 15 Dec 4.9 "Admin with full power": once goods are in, only an Admin changes the order
  await signIn(page, 'arjun')
  await openPO(page, sharjah.docNo)
  await expect(badge(page)).toHaveText(/Partially received/)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await signIn(page, 'layla')
  await openPO(page, sharjah.docNo)
  await expect(badge(page)).toHaveText(/Partially received/)
  await drawer(page).getByTestId('po-amend').click()
  const d = drawer(page)
  await expect(d.getByTestId('po-amend-note')).toContainText('after goods came in')
  await expect(d.getByTestId('po-supplier')).toBeDisabled()
  await expect(d.getByTestId('line-lock-LED-06')).toContainText('4 received')
  await expect(d.getByTestId('amt-LED-06')).toBeDisabled()
  await expect(d.getByTestId('disc-LED-06')).toBeDisabled()
  await expect(d.getByTestId('amt-LED-18')).toBeEnabled()
  await expect(d.getByTestId('line-kept-LED-06')).toBeVisible()
  await expect(d.getByRole('button', { name: 'Remove LED-06' })).toHaveCount(0)
  await shot(page, 'g-04-change-after-receipt-form')
  // below what was received: Save holds back with the reason
  await d.getByTestId('qty-LED-06').fill('3')
  await expect(d.getByTestId('po-nonstock-why')).toContainText('LED-06: the quantity cannot go below what was already received')
  await expect(page.getByTestId('po-amend-save')).toBeDisabled()
  await shot(page, 'g-05-below-received-refused')
  // raise the received line, change the price of the line with nothing in, add an item
  await d.getByTestId('qty-LED-06').fill('12')
  await d.getByTestId('amt-LED-18').fill('30')
  const box = d.getByPlaceholder(/Scan or type/).last()
  await box.fill('TUB-T8'); await box.press('Enter')
  await d.getByTestId('qty-TUB-T8').fill('6'); await d.getByTestId('amt-TUB-T8').fill('11')
  await shot(page, 'g-06-change-filled')
  await page.getByTestId('po-amend-save').click()
  const covered = page.getByTestId('buy-confirm-issue')
  if (await covered.isVisible({ timeout: 2000 }).catch(() => false)) await covered.click()
  await expect(toast(page)).toContainText(`Purchase order ${sharjah.docNo} changed. It is waiting for the rest of the goods.`)
  const po = await api(page, 'GET', `/purchase-orders/${sharjah.id}`)
  expect(po.lines.map((l: Row) => [l.lineNo, l.sku, Number(l.qty), Number(l.received), Number(l.unitPrice)])).toEqual([[1, 'LED-06', 12, 4, 14], [2, 'LED-18', 5, 0, 30], [3, 'TUB-T8', 6, 0, 11]])
  await expect(badge(page)).toHaveText(/Partially received/)
  await shot(page, 'g-07-changed-order')
  // the change is in the order's history
  await expect(drawer(page)).toContainText(/Changed|Amend/i)
})

test('storekeeper receives the rest; Pending billing; finance bills; Closed (billed) and Change order gone', async ({ page }) => {
  await signIn(page, 'yousuf')
  await api(page, 'POST', `/purchase-orders/${sharjah.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '8' }, { lineNo: 2, qty: '5' }, { lineNo: 3, qty: '6' }] })
  await openPO(page, sharjah.docNo)
  await expect(badge(page)).toHaveText(/Pending billing/)
  await shot(page, 'g-08-warehouse-pending-billing')
  await signIn(page, 'arjun')
  await openPO(page, sharjah.docNo)
  await expect(badge(page)).toHaveText(/Pending billing/)
  // everything is in and nothing billed: Record supplier bill is the next step; Change order is for an Admin only now (15 Dec 4.9)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-bill')).toBeVisible()
  await shot(page, 'g-09-finance-pending-billing')
  await api(page, 'POST', '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `G-${Date.now()}`, poId: sharjah.id, date: today(), lines: [{ poLineNo: 1, qty: '12' }, { poLineNo: 2, qty: '5' }, { poLineNo: 3, qty: '6' }] })
  await openPO(page, sharjah.docNo)
  await expect(badge(page)).toHaveText(/Closed \(billed\)/)
  await expect(drawer(page).getByTestId('po-amend')).toHaveCount(0)
  await expect(drawer(page).getByTestId('po-receive')).toHaveCount(0)
  await shot(page, 'g-10-closed-billed-no-change-order')
  await fresh(page, '/#/procurement/orders')
  await page.locator('.seg[role=tablist]').getByRole('tab', { name: 'Closed (Billed)', exact: true }).click()
  await expect(page.getByRole('row', { name: new RegExp(sharjah.docNo) })).toContainText('Closed (billed)')
  await shot(page, 'g-11-list-closed-billed-tab')
})

test('owner, Dubai: a billed line is locked while an unbilled one can still be raised', async ({ page }) => {
  await signIn(page, 'layla')
  await api(page, 'POST', `/purchase-orders/${dubai.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '6' }, { lineNo: 2, qty: '10' }] })
  await api(page, 'POST', '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `GD-${Date.now()}`, poId: dubai.id, date: today(), lines: [{ poLineNo: 1, qty: '6' }] })
  await openPO(page, dubai.docNo)
  await expect(badge(page)).toHaveText(/Partially received/)
  await drawer(page).getByTestId('po-amend').click()
  const d = drawer(page)
  await expect(d.getByTestId('line-lock-TUB-T8')).toContainText('on a supplier bill')
  await expect(d.getByTestId('qty-TUB-T8')).toBeDisabled()
  await expect(d.getByTestId('amt-TUB-T8')).toBeDisabled()
  await expect(d.getByTestId('line-lock-BLB-09')).toContainText('10 received')
  await expect(d.getByTestId('qty-BLB-09')).toBeEnabled()
  await shot(page, 'g-12-billed-line-locked')
  await d.getByTestId('qty-BLB-09').fill('25')
  await page.getByTestId('po-amend-save').click()
  const covered = page.getByTestId('buy-confirm-issue')
  if (await covered.isVisible({ timeout: 2000 }).catch(() => false)) await covered.click()
  await expect(toast(page)).toContainText(`Purchase order ${dubai.docNo} changed.`)
  const po = await api(page, 'GET', `/purchase-orders/${dubai.id}`)
  expect(po.lines.map((l: Row) => [l.sku, Number(l.qty), Number(l.billed)])).toEqual([['TUB-T8', 6, 6], ['BLB-09', 25, 0]])
  // the purchase order report shows the new words
  await fresh(page, '/#/reports/procurement-status')
  await expect(page.locator('body')).toContainText(dubai.docNo)
  await expect(page.locator('body')).toContainText(/Partially received|Overdue/)
  await shot(page, 'g-13-po-report-new-status')
})

test('sales sees no purchase orders and the server refuses a change from them', async ({ page }) => {
  await signIn(page, 'aisha')
  const r = await page.request.post(`/api/purchase-orders/${dubai.id}/amend`, { data: { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), version: 1, lines: [{ sku: 'TUB-T8', qty: '6', unitPrice: '11' }] } })
  expect(r.status()).toBe(403)
  await page.goto('/#/procurement/orders')
  await expect(page.getByRole('cell', { name: dubai.docNo, exact: true })).toHaveCount(0)
  await shot(page, 'g-14-sales-no-purchase-orders')
})

test('phone: the change form after receipt fits a 390 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await openPO(page, dubai.docNo)
  // on a phone the footer keeps its first steps in view and the rest under More
  const b = drawer(page).getByTestId('po-amend')
  await expect(b).toHaveCount(1)
  if (!(await b.isVisible())) await drawer(page).getByTestId('drawer-foot-more').click()
  await shot(page, 'g-15a-phone-change-order-under-more')
  await b.click()
  await expect(drawer(page).getByTestId('po-amend-note')).toBeVisible()
  const wide = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(wide).toBeLessThanOrEqual(392)
  await shot(page, 'g-15b-phone-change-after-receipt')
})
