import { test, expect, type Page } from '@playwright/test'

/* 25 Dec: on hand, committed, available, on order and in transit never show below zero. Three cases: an item ordered beyond
   the stock at Sharjah while Dubai has some free, one delivered before its receipt at Dubai, and a service on an order.
   Owner, Finance, Warehouse (Sharjah) and Sales (Dubai, Abu Dhabi) each read the stock screens they have. */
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
const send = async (page: Page, path: string, data: object, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const rules = async (page: Page, deliverNoStock: boolean) => { await send(page, '/process/templates/pt-sales/draft', { definition: { rules: { deliverNoStock } } }, 'put'); await send(page, '/process/templates/pt-sales/publish', { note: '25 Dec' }) }
const order = async (page: Page, customerId: string, wh: string, sku: string, qty: number) => { const o = await send(page, '/sales-orders', { customerId, wh, lines: [{ sku, qty }] }); return send(page, `/sales-orders/${o.id}/confirm`, {}) }
const SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN', BACK = 'NN-BACK', OUT = 'NN-OUT', SRV = 'NN-SRV'
const open = async (page: Page, hash: string) => {
  await page.goto('/#/reports/help'); await page.goto(`/#${hash}`)
  await expect(page.locator('main h1').first()).toBeVisible()
  const b = page.getByRole('combobox', { name: 'Branch' })
  if (await b.count() && await b.locator('option', { hasText: 'All branches' }).count()) await b.selectOption({ label: 'All branches' })
}

test('setup as the Owner: ordered beyond the stock, delivered before receipt, and a service', async ({ page }) => {
  await signIn(page, 'layla')
  for (const sku of [BACK, OUT]) await send(page, '/items', { sku, name: `Lamp ${sku}`, uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '40', reorderLevel: '5' })
  await send(page, '/items', { sku: SRV, name: 'Fitting NN', uom: 'PCS', kind: 'service', brand: 'Generic', salePrice: '100' })
  await send(page, '/adjustments', { wh: SHJ, reason: 'found', lines: [{ sku: BACK, qty: 6, unitCost: 20 }] })
  await send(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku: BACK, qty: 8, unitCost: 20 }, { sku: OUT, qty: 4, unitCost: 20 }] })
  await order(page, 'c4', SHJ, BACK, 15) // Sharjah is short by 9
  await order(page, 'c4', SHJ, SRV, 1)
  expect((await page.request.get('/api/process/setup')).status()).toBe(200)
  await rules(page, true)
  const o = await order(page, 'c5', DXB, OUT, 10)
  await send(page, `/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 10 }] }) // 6 more than Dubai has
  await rules(page, false)
})

test('Item Stock Status, Low Stock and Stock Valuation show 0 and say what went out first', async ({ page }) => {
  for (const who of ['layla', 'arjun']) {
    await signIn(page, who)
    await open(page, '/reports/stock-status')
    await expect(page.getByTestId(`ss-onHand-${OUT}-${DXB}`)).toHaveText(/^\W*0 PCS\W*$/)
    await expect(page.getByTestId(`ss-ahead-${OUT}-${DXB}`)).toHaveText('6 delivered before receipt')
    await expect(page.getByTestId(`ss-available-${BACK}-${SHJ}`)).toHaveText(/^\W*0 PCS\W*$/)
    await expect(page.getByTestId(`ss-backOrder-${BACK}-${SHJ}`)).toContainText('9 PCS')
    await shot(page, `${who}-stock-status`)
    await open(page, '/reports/low-stock')
    const row = page.locator('main tr', { hasText: BACK })
    await expect(row).toContainText('0 PCS'); await expect(page.getByTestId(`low-bo-${BACK}`)).toHaveText('9 back-ordered')
    await expect(page.getByTestId(`low-ahead-${OUT}-${DXB}`)).toHaveText('6 delivered before receipt')
    // what is short is still in the quantity to move: 2 × 5 and the 9, in tens
    if (who === 'layla') await expect(row.getByRole('button', { name: /Transfer/ })).toContainText('20') // Finance cannot move stock
    await expect(page.locator('main table')).not.toContainText(/-\d+(\.\d+)? PCS/)
    await shot(page, `${who}-low-stock`)
    await open(page, '/reports/stock-valuation')
    await expect(page.getByTestId(`val-ahead-${OUT}`)).toHaveText('6 delivered before receipt')
  }
})

test('Stock by Location: the short warehouse is 0 with what it is short by, the total sets the free stock of the other against it', async ({ page }) => {
  for (const who of ['layla', 'yousuf']) {
    await signIn(page, who)
    await open(page, '/inventory/stock')
    await expect(page.getByTestId(`stock-cell-${BACK}-${SHJ}`)).toHaveText(/0.*6 on hand.*short by 9/s)
    await expect(page.getByTestId(`stock-cell-${BACK}-${SHJ}`)).toHaveClass(/cell-low/)
    if (who === 'layla') { await expect(page.getByTestId(`stock-total-${BACK}`)).toContainText(/^0.*14 on hand.*short by 1$/s); await expect(page.getByTestId(`stock-cell-${OUT}-${DXB}`)).toHaveText(/^0\s*short by 6$/) }
    for (const cell of await page.locator('main table td.num').allInnerTexts()) expect(cell).not.toMatch(/-\d/)
    await page.getByTestId(`stock-cell-${BACK}-${SHJ}`).scrollIntoViewIfNeeded(); await shot(page, `${who}-stock-by-location`)
  }
})

test('the item panel as Sales, and in Arabic', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, '/inventory/items')
  await page.locator('main input[placeholder*="ilter"]').first().fill(OUT)
  await page.locator('main td', { hasText: OUT }).first().click()
  const d = page.locator('.drawer').last()
  await expect(d).toContainText(OUT)
  await expect(d).not.toContainText(/-\d+ PCS/)
  await shot(page, 'aisha-item')
  await signIn(page, 'layla')
  await open(page, '/reports/stock-status')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId(`ss-ahead-${OUT}-${DXB}`)).toContainText('سُلّم قبل الاستلام')
  await shot(page, 'layla-stock-status-arabic')
})
