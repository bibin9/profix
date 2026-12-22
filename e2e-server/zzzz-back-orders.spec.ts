import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Back orders on the server (the Superfix parts-planning logic on sales orders). Runs last, on its own item, so the
   other server specs keep their stock. Each step is done through the screens by the role that does it. */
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
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const line = async (page: Page, soId: string) => (await apiGet<Row>(page, `/sales-orders/${soId}`)).lines[0] as Row
const order = async (page: Page, customerId: string, wh: string, sku: string, qty: number) => {
  const o = await post(page, '/sales-orders', { customerId, wh, lines: [{ sku, qty }] })
  return post(page, `/sales-orders/${o.id}/confirm`, {})
}
const openBackOrders = async (page: Page) => {
  await page.goto('/#/inventory/back-orders')
  await expect(page.getByRole('heading', { name: 'Back Orders', level: 1 })).toBeVisible()
}

// each test signs in as a fresh user would: on their own default branch, whatever an earlier spec file picked last
test.beforeEach(() => forgetBranches())

test('back orders: held and back-ordered on confirm, sourced by the right role from a popup, filled by what arrives for each order', async ({ page }) => {
  const sku = `BO-${Date.now() % 100000}`
  await signIn(page, 'layla')
  await post(page, '/items', { sku, name: 'Back-order test panel', uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '40' })
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku, qty: 6, unitCost: 20 }] })
  await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 30, unitCost: 20 }] })
  const A = await order(page, 'c4', 'WH-SHJ', sku, 10)
  const B = await order(page, 'c4', 'WH-SHJ', sku, 5)
  expect([Number(A.lines[0].reserved), Number(A.lines[0].backOrdered)]).toEqual([6, 4])
  expect([Number(B.lines[0].reserved), Number(B.lines[0].backOrdered)]).toEqual([0, 5])

  // the order shows what is held and what waits
  await page.goto('/#/sales/orders')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // the branch last chosen is remembered for the person, also from another suite on the same server
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'All branches' })
  await page.getByText(A.docNo, { exact: true }).first().click()
  await expect(page.getByTestId('so-back-ordered')).toBeVisible()
  await expect(page.getByTestId(`so-bo-${sku}`)).toHaveText('4')
  await shot(page, 'srv-bo-01-sales-order-waiting')
  await page.getByTestId('so-open-back-orders').click()
  await expect(page.getByTestId(`bo-qty-${A.docNo}-${sku}`)).toHaveText('4')
  await expect(page.getByTestId(`bo-po-${A.docNo}-${sku}`)).toBeVisible()
  await expect(page.getByTestId(`bo-transfer-${A.docNo}-${sku}`)).toBeVisible()
  await shot(page, 'srv-bo-02-back-orders-owner')

  // Sharjah's warehouse supervisor: asks Dubai for the older order; no Raise PO for this role
  await signIn(page, 'yousuf')
  await openBackOrders(page)
  await expect(page.getByTestId(`bo-po-${A.docNo}-${sku}`)).toHaveCount(0)
  await page.getByTestId(`bo-transfer-${A.docNo}-${sku}`).click()
  await expect(page.getByTestId('bo-transfer-qty')).toHaveValue(/^4 /)
  await page.getByTestId('bo-expected').fill('2099-01-20')
  await shot(page, 'srv-bo-03-request-transfer-popup')
  await page.getByTestId('bo-save').click()
  await okToast(page, /TRF-.*raised from Dubai/)
  await expect(page.getByTestId(`bo-source-${A.docNo}-${sku}`)).toContainText('TRF-')
  await expect(page.getByTestId(`bo-transfer-${A.docNo}-${sku}`)).toHaveCount(0)
  await shot(page, 'srv-bo-04-transfer-raised-warehouse')

  // Finance buys for the later order; it does not move stock
  await signIn(page, 'arjun')
  await openBackOrders(page)
  await expect(page.getByTestId(`bo-transfer-${B.docNo}-${sku}`)).toHaveCount(0)
  await page.getByTestId(`bo-po-${B.docNo}-${sku}`).click()
  await page.getByTestId('bo-supplier').selectOption('s1')
  await page.getByTestId('bo-cost').fill('20')
  await shot(page, 'srv-bo-05-raise-po-popup')
  await page.getByTestId('bo-save').click()
  await okToast(page, /PO-.*raised for 5 × /)
  await expect(page.getByTestId(`bo-source-${B.docNo}-${sku}`)).toContainText('PO-')
  await expect(page.getByTestId(`bo-po-${B.docNo}-${sku}`)).toHaveCount(0)
  await shot(page, 'srv-bo-06-po-raised-finance')
  const poId = (await line(page, B.id)).boSourceId as string

  // Sales (Dubai and Abu Dhabi) takes an order bigger than Dubai Main has: it sees its back order, read only, and not Sharjah's
  await signIn(page, 'aisha')
  const C = await order(page, 'c1', 'WH-DXB-MAIN', sku, 40)
  expect(Number(C.lines[0].backOrdered)).toBe(10) // 30 free at Dubai: the draft transfer holds no stock yet
  await openBackOrders(page)
  await expect(page.getByTestId(`bo-qty-${C.docNo}-${sku}`)).toBeVisible()
  await expect(page.getByTestId(`bo-qty-${A.docNo}-${sku}`)).toHaveCount(0)
  await expect(page.getByTestId('bo-readonly')).toBeVisible()
  await expect(page.locator('[data-testid^="bo-po-"], [data-testid^="bo-transfer-"], [data-testid^="bo-date-"]')).toHaveCount(0)
  await shot(page, 'srv-bo-07-sales-read-only')

  // HR has no stock screens
  await signIn(page, 'mariam')
  await page.goto('/#/inventory/back-orders')
  await expect(page.getByTestId('bo-table')).toHaveCount(0)
  await shot(page, 'srv-bo-08-hr-no-access')

  // the PO arrives: its 5 go to the order it was raised for, though the older one waits
  await signIn(page, 'layla')
  await post(page, `/purchase-orders/${poId}/confirm`, {})
  await post(page, `/purchase-orders/${poId}/receive`, {})
  expect([Number((await line(page, B.id)).reserved), Number((await line(page, B.id)).backOrdered)]).toEqual([5, 0])
  expect([Number((await line(page, A.id)).reserved), Number((await line(page, A.id)).backOrdered)]).toEqual([6, 4])
  await openBackOrders(page)
  await expect(page.getByTestId(`bo-qty-${B.docNo}-${sku}`)).toHaveCount(0)
  await expect(page.getByTestId(`bo-qty-${A.docNo}-${sku}`)).toHaveText('4')
  await shot(page, 'srv-bo-09-po-received-fills-its-order')
})
