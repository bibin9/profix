import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* QA round 21 Dec on UAT 2b78216, three bugs found on UAT's own screens:
   - Sales Orders list: the Delivered column was empty for every order (the server keeps its delivery notes apart).
   - A back-ordered line with nothing held: the delivery review filled the whole due quantity, so Post delivery note
     failed with "Not enough stock" until the line was cut by hand. It now fills what is held for the line.
   - Audit Log: status changes (Sent, Submitted, Lost…) showed the document's internal id instead of its number. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const ok = async (r: Promise<import('@playwright/test').APIResponse>) => { const x = await r; expect(x.status(), await x.text()).toBe(200); return x.json() }
const rows = (page: Page) => page.locator('main .dt tbody tr')
const panel = (page: Page) => page.locator('aside.drawer').last()
const todayShown = () => new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' })

/** Its own item with `stock` units bought into Dubai Main, so the run never depends on what earlier tests left. */
const ownItem = async (page: Page, stock: number) => {
  const sku = `QA21-${Date.now().toString(36).toUpperCase()}`
  await ok(page.request.post('/api/items', { data: { brand: 'Generic', sku, name: 'QA 21 Dec item', uom: 'PCS', salePrice: '50', reorderLevel: '1' } }))
  if (stock) {
    const po = await ok(page.request.post('/api/purchase-orders', { data: { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: stock, unitPrice: 5 }] } }))
    await ok(page.request.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} })); await ok(page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: {} }))
  }
  return sku
}

test.beforeEach(() => forgetBranches())

test('Sales Orders list: a part-delivered order shows the date its goods went out', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = await ownItem(page, 10)
  const so = await ok(page.request.post('/api/sales-orders', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 10, unitPrice: '50' }] } }))
  await ok(page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} }))
  await ok(page.request.post(`/api/sales-orders/${so.id}/deliver`, { data: { lines: [{ lineNo: 1, qty: 4 }] } }))
  await page.goto('/#/sales/orders'); await settle(page)
  const row = rows(page).filter({ hasText: so.docNo })
  await expect(row).toHaveCount(1)
  // Delivered is the fifth column: Order, Ordered, Customer, Ship from, Delivered
  await expect(row.locator('td').nth(4)).toHaveText(todayShown())
  await shot(page, 'qa21-01-so-list-delivered-date')
})

test('Back-ordered line: the delivery review fills what is held, and the note posts', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = await ownItem(page, 3)
  const so = await ok(page.request.post('/api/sales-orders', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '50' }, { sku, qty: 8, unitPrice: '50' }] } }))
  await ok(page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} }))
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'so', id: so.id }))}#/sales/orders`); await settle(page)
  await expect(panel(page).getByText('Backordered 5')).toBeVisible()
  await panel(page).getByTestId('so-send-dn').click()
  const dlg = page.getByRole('dialog').filter({ hasText: `Review delivery note for ${so.docNo}` })
  await expect(dlg).toBeVisible()
  await expect(dlg).toContainText('Back-ordered lines are filled with what is held for them')
  const qty = dlg.locator('tbody input[type=number]')
  await expect(qty.nth(0)).toHaveValue('1')
  await expect(qty.nth(1)).toHaveValue('3')
  await shot(page, 'qa21-02-review-fills-held')
  // since 22 Dec the review saves a draft, and Submit posts it (submitted here by the suite's own switch)
  await dlg.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Delivery note DN-\d{4}-\d+ created/)).toBeVisible()
  await expect(page.getByText(/Not enough stock/)).toHaveCount(0)
  await settle(page)
  await shot(page, 'qa21-03-held-goods-delivered')
})

test('Audit Log: a quotation sent later shows its number, not its internal id', async ({ page }) => {
  await signIn(page, 'layla')
  const q = await ok(page.request.post('/api/quotations', { data: { customerId: 'c3', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '50' }] } }))
  await ok(page.request.post(`/api/quotations/${q.id}/sent`, { data: { via: 'email' } }))
  await page.goto('/#/settings/audit'); await settle(page)
  const sent = rows(page).filter({ hasText: 'Sent' }).filter({ hasText: q.docNo })
  await expect(sent.first()).toBeVisible()
  await expect(rows(page).filter({ hasText: q.id })).toHaveCount(0)
  await shot(page, 'qa21-04-audit-log-doc-numbers')
})
