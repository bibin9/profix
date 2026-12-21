import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
// BR-48/49: a line's flags keep one row; those that do not fit wait behind "+N", which lays them all out when tapped
const openFlags = async (page: Page, sku: string, flag: string) => {
  if (await page.getByTestId(flag).evaluate(e => getComputedStyle(e.closest('.lflag-wrap') ?? e).visibility !== 'hidden').catch(() => false)) return
  const m = page.getByTestId(`line-flags-${sku}-more`); if (await m.isVisible().catch(() => false) && (await m.getAttribute('aria-expanded')) !== 'true') await m.click()
}

/* Raising a purchase order for an item already on order, or free in another warehouse or branch (8 Dec request).
   The New purchase order screen warns under the line, with the open orders (who raised them, what is still to come) and
   the stock elsewhere, offers a transfer instead to roles that may move stock, and asks before issuing. On order also
   shows on the item panel and profile, the Low Stock report and alerts, and the material request plan. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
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
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
/** Raised through the API by one user, so another user meets it on the screen. */
const raisePO = async (page: Page, wh: string, sku: string, qty: number, confirm = true) => {
  const o = await post(page, '/purchase-orders', { supplierId: 's3', wh, lines: [{ sku, qty, unitPrice: 5 }] })
  if (confirm) await post(page, `/purchase-orders/${o.id}/confirm`, {})
  return o as { id: string; docNo: string }
}
const newPO = async (page: Page, wh: string, sku: string, qty: string) => {
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = drawer(page)
  await dr.getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr.getByRole('combobox').nth(1).selectOption(wh)
  await addItem(page, sku)
  await page.getByTestId(`qty-${sku}`).fill(qty)
  return dr
}
const poCount = async (page: Page) => (await apiGet<Row[]>(page, '/purchase-orders')).length

test('Finance raises a second order for an item Layla already ordered: the warning names her order, asks before issuing; Go back issues nothing, Issue anyway issues it', async ({ page }) => {
  await signIn(page, 'layla')
  const first = await raisePO(page, 'WH-SHJ', 'MCB-32', 40)
  await signIn(page, 'arjun')
  const dr = await newPO(page, 'WH-SHJ', 'MCB-32', '25')
  const warn = page.getByTestId('buy-warn-po-MCB-32')
  await expect(warn).toContainText('Already on order')
  await expect(warn).toContainText(first.docNo)
  await expect(warn).toContainText('raised by Layla Haddad')
  await expect(warn).toContainText('Sharjah')
  // Finance may not move stock, so no transfer is offered to it
  await expect(page.getByTestId('buy-warn-transfer-MCB-32')).toHaveCount(0)
  await openFlags(page, 'MCB-32', 'buy-flag-po-MCB-32')
  await page.getByTestId('buy-flag-po-MCB-32').hover()
  await expect(warn).toBeVisible()
  await shot(page, '750-po-warning-finance-already-on-order')
  const n = await poCount(page)
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const ask = page.getByRole('alertdialog', { name: 'This stock may already be covered' })
  await expect(ask).toContainText(`already on order (${first.docNo}`)
  await expect(ask).toContainText('Do you still want to issue this purchase order?')
  await shot(page, '751-po-still-want-to-buy')
  await page.getByTestId('buy-confirm-back').click()
  await expect(ask).toHaveCount(0)
  expect(await poCount(page)).toBe(n) // nothing was issued
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  await page.getByTestId('buy-confirm-issue').click()
  await expect(toast(page)).toContainText(/Purchase order PO-\S+ issued/)
  expect(await poCount(page)).toBe(n + 1)
  await shot(page, '752-po-issued-anyway')
})

test('Owner buying for Sharjah while another warehouse holds the item: stock elsewhere is listed, and Transfer instead opens the transfer filled in', async ({ page }) => {
  await signIn(page, 'layla')
  // the item with the most free stock outside Sharjah, whatever earlier tests left
  const best = (await apiGet<Row[]>(page, '/stock')).filter(r => r.wh !== 'WH-SHJ' && Number(r.available) > 0).sort((a, b) => Number(b.available) - Number(a.available))[0]!
  await newPO(page, 'WH-SHJ', best.sku, '30')
  const stock = page.getByTestId(`buy-warn-stock-${best.sku}`)
  await expect(stock).toContainText('Available in other warehouses')
  await expect(stock).toContainText(String(best.whName).replace(/ Warehouse$/, ''))
  // BRD v1.2 BR-49: stock elsewhere is a compact flag on the line; a click pins its detail with Transfer instead
  await openFlags(page, best.sku, `buy-flag-stock-${best.sku}`)
  await page.getByTestId(`buy-flag-stock-${best.sku}`).click()
  const t = page.getByTestId(`buy-warn-transfer-${best.sku}`)
  await expect(t).toBeVisible()
  await shot(page, '753-po-warning-stock-elsewhere-owner')
  await t.click()
  const tr = drawer(page)
  await expect(tr).toContainText(/transfer/i)
  await expect(tr.getByText('Instead of buying: stock is available here')).toBeVisible()
  await shot(page, '754-transfer-instead-prefilled')
})

test('partly received order: only what is still to come is on order, on the warning, the item panel and the profile', async ({ page }) => {
  await signIn(page, 'layla')
  const o = await raisePO(page, 'WH-DXB-MAIN', 'SWT-1G', 10)
  const full = await apiGet<Row>(page, `/purchase-orders/${o.id}`)
  await post(page, `/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: full.lines[0].lineNo, qty: 4 }] })
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await newPO(page, 'WH-DXB-MAIN', 'SWT-1G', '5')
  await expect(page.getByTestId('buy-warn-po-SWT-1G')).toContainText(new RegExp(`${o.docNo} · 6 PCS to Dubai Main.*partly received`))
  await shot(page, '755-po-warning-partly-received')
  // the item panel and the profile
  await page.goto('/#/reports/stock-valuation')
  await page.locator('.table-card').getByRole('button', { name: 'SWT-1G', exact: true }).first().click()
  await expect(page.getByTestId('item-on-order-table')).toContainText(o.docNo)
  await expect(page.getByTestId('item-on-order-table')).toContainText('6')
  const onOrder = Number(await page.getByTestId('item-on-order').innerText())
  expect(onOrder).toBeGreaterThanOrEqual(6)
  await shot(page, '756-item-panel-on-order')
  await page.getByTestId('item-profile').click()
  await expect(drawer(page).locator('.profile-tile', { hasText: 'On order' })).toContainText(`${onOrder} PCS`)
  await shot(page, '757-item-profile-on-order')
})

test('a new item nobody holds or has ordered: no warning, and the order is issued without a question', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { brand: 'Generic', sku: 'NEW-DIMMER', name: 'Rotary dimmer 400W', uom: 'PCS', salePrice: '30', reorderLevel: '5' })
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const dr = await newPO(page, 'WH-DXB-MAIN', 'NEW-DIMMER', '12')
  await expect(page.getByTestId('buy-warn-NEW-DIMMER')).toHaveCount(0)
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  await expect(toast(page)).toContainText(/Purchase order PO-\S+ issued/)
  await expect(page.getByTestId('buy-confirm-issue')).toHaveCount(0)
  await shot(page, '758-po-new-item-no-warning')
})

test('Low Stock report and alerts show what is on order for each low location', async ({ page }) => {
  await signIn(page, 'layla')
  // a new item stocked in Sharjah below its reorder level, with more on order
  await post(page, '/items', { brand: 'Generic', sku: 'LOW-FAN', name: 'Exhaust fan 6in', uom: 'PCS', salePrice: '45', reorderLevel: '50' })
  const got = await raisePO(page, 'WH-SHJ', 'LOW-FAN', 5)
  await post(page, `/purchase-orders/${got.id}/receive`, {})
  const o = await raisePO(page, 'WH-SHJ', 'LOW-FAN', 20)
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/reports/low-stock')
  const cell = page.getByTestId('low-on-order-LOW-FAN-WH-SHJ')
  await expect(cell).toContainText('20')
  await expect(cell).toContainText(o.docNo)
  await cell.scrollIntoViewIfNeeded()
  await shot(page, '759-low-stock-on-order-column')
  await page.getByRole('button', { name: /Notifications|Alerts/ }).first().click()
  // the alert title names the item too now: "Exhaust fan 6in (LOW-FAN) low at Sharjah Branch"
  await expect(page.getByText(/LOW-FAN\)? low at Sharjah Branch/).first()).toBeVisible()
  await expect(page.getByText('5 available, reorder level 50, 20 on order').first()).toBeVisible()
  await shot(page, '760-low-stock-alert-on-order')
})

test('material request: the Sharjah storekeeper sees what is already on order beside the plan after approval', async ({ page }) => {
  await signIn(page, 'layla')
  const shj = await raisePO(page, 'WH-SHJ', 'MCB-32', 15)
  await signIn(page, 'yousuf')
  const mr = await post(page, '/material-requests', { wh: 'WH-SHJ', neededBy: day(5), purpose: 'Panel board refit', lines: [{ sku: 'MCB-32', qty: 30 }] })
  await signIn(page, 'arjun')
  await post(page, `/material-requests/${mr.id}/approve`, { note: '' })
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/requests')
  await page.getByTestId('mr-list').locator('tr', { hasText: mr.docNo }).click()
  const plan = page.getByTestId('mr-on-order-MCB-32')
  await expect(plan).toContainText('Already on order for Sharjah')
  await expect(plan).toContainText(shj.docNo)
  await shot(page, '761-mr-plan-on-order-storekeeper')
})

test('Finance limited to Dubai: a Sharjah order for the item is named but not linked, and the Sharjah warehouse is not offered', async ({ page }) => {
  await signIn(page, 'layla')
  const shj = await raisePO(page, 'WH-SHJ', 'MCB-32', 8)
  const tag = String(Date.now() % 100000)
  const email = `fin${tag}@marwacoast.example`
  await post(page, '/users', { email, name: `Rashid Hamdan ${tag}`, roleId: 'finance', branches: ['BR-DXB'], password: 'Temp-pass-2026' })
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email, password: 'Temp-pass-2026' } })).status()).toBe(200)
  expect((await page.request.post('/api/auth/change-password', { data: { current: 'Temp-pass-2026', next: 'Copper-meadow-2041' } })).status()).toBe(200)
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await newPO(page, 'WH-DXB-MAIN', 'MCB-32', '10')
  const warn = page.getByTestId('buy-warn-po-MCB-32')
  await expect(warn).toContainText(shj.docNo)
  await expect(page.getByTestId(`buy-warn-open-${shj.docNo}`)).toHaveCount(0) // named, not a link
  await shot(page, '762-po-warning-branch-limited-finance')
  expect((await page.request.get(`/api/purchase-orders/buy-check?wh=WH-SHJ&skus=MCB-32`)).status()).toBe(403)
})

test('Sales, Warehouse and HR: no purchase order to raise, so no warning; Sales and the warehouse still see On order on the item panel', async ({ page }) => {
  for (const who of ['aisha', 'yousuf']) {
    await signIn(page, who)
    await page.goto('/#/reports/stock-valuation')
    await page.locator('.table-card').getByRole('button', { name: 'MCB-32', exact: true }).first().click()
    await expect(page.getByTestId('item-on-order')).toBeVisible()
    await shot(page, `763-item-panel-on-order-${who === 'aisha' ? 'sales' : 'warehouse'}`)
    expect((await page.request.get('/api/purchase-orders/buy-check?wh=WH-DXB-MAIN&skus=MCB-32')).status()).toBe(403)
  }
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/purchase-orders/buy-check?wh=WH-DXB-MAIN&skus=MCB-32')).status()).toBe(403)
})

test('on a phone, the warning and the question fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await newPO(page, 'WH-SHJ', 'MCB-32', '5')
  // BRD v1.2 BR-49: the open order is a compact flag; a tap pins its detail
  await openFlags(page, 'MCB-32', 'buy-flag-po-MCB-32')
  await page.getByTestId('buy-flag-po-MCB-32').click()
  await expect(page.getByTestId('buy-warn-po-MCB-32')).toBeVisible()
  await page.getByTestId('buy-warn-po-MCB-32').scrollIntoViewIfNeeded()
  await shot(page, '764-po-warning-phone')
  await page.getByTestId('po-issue').click()
  await expect(page.getByTestId('buy-confirm-body')).toBeVisible()
  await shot(page, '765-po-question-phone')
})
