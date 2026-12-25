import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Recently opened (UAT 21 Dec: "Recent report not displaying latest sales order"; "recheck all, not only sales orders").
 * A panel is listed when it is opened, newest first, and not moved up again when the panel over it closes; every record
 * panel with its own address is listed (enquiry, goods receipt, cheque, project and the rest, not only the documents
 * listed before). Each user has their own list. The tests open records as each role and read the list. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
// as on UAT, a saved document lands on its list (the browser tests otherwise keep it open after saving)
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('profix.e2e.openAfterSave'))
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post(url, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const closeAll = async (page: Page) => { for (let i = 0; i < 4 && await page.locator('[role=dialog]').count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(150) } }
const recentRows = async (page: Page) => {
  await page.getByTestId('recent-btn').click()
  await expect(page.getByTestId('recent-menu')).toBeVisible()
  return page.getByTestId('recent-row')
}
const clearRecent = async (page: Page) => {
  const rows = await recentRows(page)
  if (await page.getByTestId('recent-clear').count()) await page.getByTestId('recent-clear').click()
  await expect(rows).toHaveCount(0)
  await page.getByTestId('recent-btn').click()
}
/** Open a saved record's panel by its address (as Open in new window does). */
const openPanel = async (page: Page, hash: string, spec: object) => {
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${hash}`)
  await expect(page.locator('[role=dialog]').first()).toBeVisible()
  await page.waitForTimeout(400)
}

test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })
// a branch picked here is kept for the user; later tests start on the user's default again
test.afterEach(() => forgetBranches())

test('Sales: a sales order opened from its quotation stays at the top of Recent after it is closed', async ({ page }) => {
  await signIn(page, 'aisha')
  await clearRecent(page)
  const q = await post(page, '/api/quotations', { customerId: 'c2', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '12.5' }] })
  await page.goto('/#/sales/quotations')
  // Aisha starts in Abu Dhabi; the quotation is for Dubai
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  // the list opens on Draft when there are drafts to finish; the quotation is Ready to send
  await page.getByRole('tab', { name: /^Ready to send/ }).click()
  await page.locator('table tbody tr', { hasText: q.docNo }).first().click()
  await expect(page.getByTestId('quote-accept')).toBeVisible()
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  await page.getByTestId('so-save').click()
  // the saved order opens in place of its form (UAT 21 Dec), over the quotation it came from
  const soNo = ((await page.locator('.toast').last().innerText()).match(/SO-\d{4}-\d{5}/) ?? [''])[0]
  expect(soNo).not.toBe('')
  await expect(page.locator('[role=dialog] h2', { hasText: soNo })).toBeVisible()
  await closeAll(page)
  const rows = await recentRows(page)
  await expect(rows.first()).toContainText(soNo)
  await expect(rows.first()).toContainText('Sales order')
  await expect(rows.nth(1)).toContainText(q.docNo)
  await shot(page, 'recent-01-sales-order-on-top-after-closing')
  // a click opens it again
  await rows.first().click()
  await expect(page.locator('[role=dialog] h2', { hasText: soNo })).toBeVisible()
  await closeAll(page)
  // opened again from the Sales Orders list: still one entry, at the top
  await page.goto('/#/sales/orders')
  await page.locator('table tbody tr', { hasText: soNo }).first().click()
  await expect(page.locator('[role=dialog] h2', { hasText: soNo })).toBeVisible()
  await closeAll(page)
  const again = await recentRows(page)
  await expect(again.first()).toContainText(soNo)
  await expect(again.filter({ hasText: soNo })).toHaveCount(1)
  await shot(page, 'recent-02-sales-order-from-list-once')
})

test('Owner: customer, profile, item, supplier, enquiry, sales order and purchase order are each listed, newest first', async ({ page }) => {
  await signIn(page, 'layla')
  await clearRecent(page)
  const enq = await post(page, '/api/enquiries', { customerId: 'c1', subject: 'LED panels for a fit-out', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5 }] })
  const so = await post(page, '/api/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }] })
  const po = await post(page, '/api/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '12', unitPrice: '4' }] })
  const opened: [string, object, RegExp][] = [
    ['crm/customers', { kind: 'party', type: 'customers', id: 'c1' }, /Customer ·/],
    // the same customer through a profile link is the same page: still one entry (25 Dec)
    ['crm/customers', { kind: 'profile', of: { type: 'customers', id: 'c1' } }, /Customer ·/],
    ['inventory/items', { kind: 'item', sku: 'LED-12' }, /Item ·/],
    ['crm/suppliers', { kind: 'party', type: 'suppliers', id: 's1' }, /Supplier ·/],
    ['sales/enquiries', { kind: 'enquiry', id: enq.id }, /Enquiry/],
    ['sales/orders', { kind: 'so', id: so.id }, /Sales order/],
    ['procurement/orders', { kind: 'po', id: po.id }, /Purchase order/],
  ]
  for (const [hash, spec, type] of opened) {
    await openPanel(page, hash, spec)
    await closeAll(page)
    const rows = await recentRows(page)
    await expect(rows.first()).toContainText(type)
    await page.getByTestId('recent-btn').click()
  }
  const rows = await recentRows(page)
  await expect(rows).toHaveCount(opened.length - 1)
  await expect(rows.nth(0)).toContainText(po.docNo)
  await expect(rows.nth(1)).toContainText(so.docNo)
  await expect(rows.nth(2)).toContainText(enq.docNo)
  await shot(page, 'recent-03-owner-every-kind-newest-first')
})

test('Owner: an order opened from a customer profile, then closed, stays above the profile', async ({ page }) => {
  await signIn(page, 'layla')
  await clearRecent(page)
  await openPanel(page, 'crm/customers', { kind: 'profile', of: { type: 'customers', id: 'c3' } })
  const so = await post(page, '/api/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await openPanel(page, 'crm/customers', { kind: 'profile', of: { type: 'customers', id: 'c3' } })
  // open the new order from the profile's list of transactions, then close it: the order stays first
  const link = page.locator('[role=dialog]').getByText(so.docNo).first()
  await expect(link).toBeVisible()
  await link.click()
  await expect(page.locator('[role=dialog] h2', { hasText: so.docNo })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[role=dialog] h2', { hasText: so.docNo })).toHaveCount(0)
  await closeAll(page)
  const rows = await recentRows(page)
  await expect(rows.first()).toContainText(so.docNo)
  await expect(rows.nth(1)).toContainText('Customer ·')
  await shot(page, 'recent-04-order-from-profile-stays-on-top')
})

test('Finance: a purchase order and a supplier are listed; Warehouse (Sharjah) sees only their own list', async ({ page }) => {
  await signIn(page, 'arjun')
  await clearRecent(page)
  const po = await post(page, '/api/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '3', unitPrice: '4' }] })
  await openPanel(page, 'procurement/orders', { kind: 'po', id: po.id })
  await closeAll(page)
  await openPanel(page, 'crm/suppliers', { kind: 'party', type: 'suppliers', id: 's1' })
  await closeAll(page)
  let rows = await recentRows(page)
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Supplier')
  await expect(rows.nth(1)).toContainText(po.docNo)
  await shot(page, 'recent-05-finance')

  await signIn(page, 'yousuf')
  await clearRecent(page)
  await openPanel(page, 'procurement/orders', { kind: 'po', id: po.id })
  await closeAll(page)
  await openPanel(page, 'inventory/items', { kind: 'item', sku: 'LED-12' })
  await closeAll(page)
  rows = await recentRows(page)
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('LED-12')
  await expect(rows.nth(1)).toContainText(po.docNo)
  await shot(page, 'recent-06-warehouse-own-list')
})

test('HR: Recent opens and lists only what this user opened (nothing from other users)', async ({ page }) => {
  await signIn(page, 'mariam')
  const rows = await recentRows(page)
  await expect(rows).toHaveCount(0)
  await expect(page.getByTestId('recent-menu')).toContainText('Records you open will show here.')
  await shot(page, 'recent-07-hr-empty-own-list')
})
