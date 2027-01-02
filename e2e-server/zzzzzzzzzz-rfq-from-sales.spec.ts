import { forgetBranches } from './branch-memory'
import { test, expect, type Page } from '@playwright/test'

/** UAT 11 Dec: a sales order's footer shows at most three steps; the others sit under More, still on the page */
async function stepInView(page: Page, id: string) {
  const b = page.getByTestId(id)
  await expect(b).toHaveCount(1)
  if (!(await b.isVisible())) await page.getByTestId('foot-more').click()
  await expect(b).toBeVisible()
  return b
}

/* Supplier quotes for a trading company (10 Dec). A trading company has no material requests, so a sales order that its
   warehouse cannot cover asks suppliers for quotes itself, and the Low Stock list does the same for items below their
   reorder level. Each opens a side panel filled in with the items; the user stays on the order or the list.
   The button shows only when it is the next step for that user, and goes once quotes are asked for. Runs last, on its
   own items, so the other server specs keep their stock. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signInAs = async (page: Page, email: string, pw = PW) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill(pw)
  await page.getByTestId('login-submit').click()
}
const signIn = async (page: Page, who: string) => { await signInAs(page, `${who}@marwacoast.example`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const order = async (page: Page, customerId: string, wh: string, lines: { sku: string; qty: number }[]) => {
  const o = await post(page, '/sales-orders', { customerId, wh, lines })
  return post(page, `/sales-orders/${o.id}/confirm`, {})
}
const openOrder = async (page: Page, docNo: string) => {
  await page.goto('/#/sales/orders')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByText(docNo, { exact: true }).first().click()
  await expect(page.locator('.drawer').getByText(docNo).first()).toBeVisible()
}

test.describe.configure({ mode: 'serial' })
const tag = Date.now() % 100000
const A = `RQ-A-${tag}`, B = `RQ-B-${tag}`, C = `RQ-C-${tag}`
let so1: Row, so2: Row, so3: Row

test('owner: an order Sharjah cannot cover asks suppliers for quotes from the order, in a side panel, and stays on the order', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [sku, name] of [[A, 'Quote test panel light'], [B, 'Quote test driver'], [C, 'Quote test downlight']] as const) {
    await post(page, '/items', { sku, name, uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '40', reorderLevel: '10' })
  }
  // Sharjah holds 6 of A and none of B; a service-free order of 10 A and 3 B leaves 4 A and 3 B short
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: A, qty: 6, unitCost: 20 }, { sku: C, qty: 2, unitCost: 15 }] })
  so1 = await order(page, 'c4', 'WH-SHJ', [{ sku: A, qty: 10 }, { sku: B, qty: 3 }])
  await openOrder(page, so1.docNo)
  await stepInView(page, 'so-rfq')
  await expect(page.getByTestId('so-rfq-hint')).toContainText(`4 × ${A}`)
  await expect(page.getByTestId('so-rfq-hint')).toContainText(`3 × ${B}`)
  await shot(page, 'rfq-so-01-order-short-owner')

  await stepInView(page, 'so-rfq')
  await page.getByTestId('so-rfq').click()
  const panel = page.locator('.drawer').last()
  await expect(panel).toContainText('Request supplier quotes')
  await expect(panel).toContainText(`Filled in from the order ${so1.docNo}`)
  await expect(panel.getByTestId('rfq-wh')).toHaveValue('WH-SHJ')
  // the short quantities, not the whole order
  await expect(panel.getByRole('row').filter({ hasText: A }).locator('input[type=number]').first()).toHaveValue('4')
  await expect(panel.getByRole('row').filter({ hasText: B }).locator('input[type=number]').first()).toHaveValue('3')
  // the order stays underneath, dimmed: nothing is lost
  await expect(page.locator('[data-under]')).toHaveCount(1)
  await shot(page, 'rfq-so-02-side-panel-filled')

  // fewer than two suppliers: Send is off and says why
  const boxes = panel.getByTestId('rfq-sups').locator('input[type=checkbox]')
  // UAT 21 Dec: no supplier is ticked to start with; with only one ticked Send stays off
  await expect(panel.getByTestId('rfq-sups').locator('input:checked')).toHaveCount(0)
  await boxes.nth(0).check()
  await expect(panel.getByTestId('rfq-save')).toBeDisabled()
  await expect(panel.getByTestId('rfq-sups-hint')).toBeVisible()
  await shot(page, 'rfq-so-02b-two-suppliers-needed')
  await boxes.nth(1).check(); await boxes.nth(2).check()
  // 20 Dec: the Owner may create suppliers, so "+ New supplier" is beside the list again (BR-07 is a company switch, off by default)
  await panel.getByRole('row').filter({ hasText: A }).locator('input[type=number]').first().fill('4')
  await expect(panel.getByTestId('rfq-new-supplier')).toHaveCount(1)
  await shot(page, 'rfq-so-02c-no-new-supplier')
  // PROfixs concept (20 Dec): Save makes a draft request; nothing goes to the suppliers until it is submitted
  await expect(panel.getByTestId('rfq-save')).toHaveText('Save')
  await panel.getByTestId('rfq-save').click()
  await okToast(page, /RFQ-.* saved as a draft for 3 suppliers/)

  // back on the order: the button is gone and the request shows with its status
  await expect(page.locator('.drawer').getByText(so1.docNo).first()).toBeVisible()
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  await expect(page.getByTestId('so-rfqs')).toContainText('Draft')
  await page.getByTestId('so-rfqs').scrollIntoViewIfNeeded()
  await shot(page, 'rfq-so-03-order-shows-request')

  const rfqs = (await apiGet<Row>(page, `/rfqs?soId=${so1.id}`)).rows as Row[]
  expect(rfqs).toHaveLength(1)
  expect(rfqs[0].soNo).toBe(so1.docNo)
  expect(rfqs[0].lines.map((l: Row) => [l.sku, Number(l.qty)])).toEqual([[A, 4], [B, 3]])

  // the link opens the comparison on Supplier Quotes; prices go in and the best is awarded
  await page.getByTestId(`so-rfq-${rfqs[0].docNo}`).click()
  await expect(page.getByTestId('rfq-panel')).toContainText(new RegExp(`Sales order\\s*${so1.docNo}`))
  await expect(page.getByTestId('rfq-panel')).toBeVisible()
  await page.getByTestId('rfq-submit').click()
  await okToast(page, /submitted and sent to 3 suppliers/)
  await expect(page.getByTestId('rfq-submit')).toHaveCount(0)
  const [s1, s2] = rfqs[0].supplierIds as string[]
  for (const [s, p] of [[s1, '21'], [s2, '19']] as const) for (const sku of [A, B]) {
    await page.getByTestId(`offer-${s}-${sku}`).fill(p)
    await page.getByTestId(`offer-save-${s}-${sku}`).click()
    await okToast(page, 'Quote recorded.')
  }
  for (const sx of [s1, s2]) await expect(page.getByTestId(`rfq-total-${sx}`)).toContainText('AED')
  await shot(page, 'rfq-so-04-quotes-compared')
  await page.getByTestId('rfq-award').click()
  await okToast(page, /Awarded. Draft purchase order PO-/)
  await expect(page.getByTestId('rfq-awarded')).toBeVisible()

  // the order now shows the purchase order beside the request; still no button
  await openOrder(page, so1.docNo)
  await expect(page.getByTestId('so-rfqs')).toContainText('Awarded')
  await expect(page.getByTestId('so-rfqs')).toContainText('PO-')
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  await page.getByTestId('so-rfqs').scrollIntoViewIfNeeded()
  await shot(page, 'rfq-so-05-order-awarded')
})

test('a cancelled request brings the button back; an order the warehouse covers has no button', async ({ page }) => {
  await signIn(page, 'layla')
  so2 = await order(page, 'c4', 'WH-SHJ', [{ sku: C, qty: 5 }])
  so3 = await order(page, 'c2', 'WH-DXB-MAIN', [{ sku: 'LED-12', qty: 1 }])
  await signIn(page, 'arjun') // Finance buys
  await openOrder(page, so2.docNo)
  await stepInView(page, 'so-rfq')
  await page.getByTestId('so-rfq').click()
  await expect(page.locator('.drawer').last().getByTestId('rfq-new-supplier')).toHaveCount(0) // Finance does not set up suppliers
  // UAT 21 Dec: suppliers start unticked; Finance picks two
  const sups2 = page.locator('.drawer').last().getByTestId('rfq-sups').locator('input[type=checkbox]')
  await sups2.nth(0).check(); await sups2.nth(1).check()
  await page.locator('.drawer').last().getByTestId('rfq-save').click()
  await okToast(page, /RFQ-.* saved as a draft/) // PROfixs concept: Save makes a draft
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  const r = ((await apiGet<Row>(page, `/rfqs?soId=${so2.id}`)).rows as Row[])[0]
  await post(page, `/rfqs/${r.id}/cancel`, {})
  await openOrder(page, so2.docNo)
  await expect(page.getByTestId('so-rfqs')).toContainText('Cancelled')
  await stepInView(page, 'so-rfq')
  await page.getByTestId('so-rfqs').scrollIntoViewIfNeeded()
  await shot(page, 'rfq-so-06-finance-cancelled-asks-again')

  // Dubai Main has plenty of LED-12: nothing to buy, so no supplier-quote step at all
  await openOrder(page, so3.docNo)
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  await expect(page.getByText('Supplier quotes', { exact: true })).toHaveCount(0)
})

test('roles that do not buy see no button: Sales, the Sharjah warehouse; a Purchaser does', async ({ page }) => {
  // Sales (Dubai and Abu Dhabi) on a short Dubai order
  await signIn(page, 'aisha') // Sales sees the orders they raise
  const dxb = await order(page, 'c2', 'WH-AUH-MUS', [{ sku: B, qty: 2 }])
  // since 14 Dec each user's last branch is kept with their account, so Sales may start in Dubai: pick Abu Dhabi, where
  // this order is, and forget the pick afterwards so the tests after this one start where a fresh user starts
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Abu Dhabi' })
  await expect.poll(async () => (await apiGet<{ user: { lastBranch: string } }>(page, '/auth/me')).user.lastBranch).toBe('BR-AUH')
  try { await openOrder(page, dxb.docNo) } finally { forgetBranches() }
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  await expect(page.getByTestId('so-rfqs')).toHaveCount(0)
  await shot(page, 'rfq-so-07-sales-no-button')
  // the Sharjah warehouse supervisor sees the order, moves stock, but does not buy
  await signIn(page, 'yousuf')
  await openOrder(page, so2.docNo)
  await expect(page.getByTestId('so-back-ordered')).toBeVisible()
  await expect(page.getByTestId('so-rfq')).toHaveCount(0)
  await shot(page, 'rfq-so-08-warehouse-no-button')
  // a Purchaser (procurement only) cannot open sales orders, and gets quotes from Low Stock instead (next test)
  await signIn(page, 'layla')
  const email = `buyer${tag}@marwacoast.example`
  expect((await page.request.post('/api/users', { data: { email, name: `Rashid Buyer ${tag}`, roleId: 'purchaser', branches: 'all', password: 'Temp-pass-2026' } })).status()).toBe(200)
  await signInAs(page, email, 'Temp-pass-2026')
  await page.getByTestId('login-new-password').fill('Rashid-own-pass-2026')
  await page.getByTestId('login-new-password2').fill('Rashid-own-pass-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
})

test('Low Stock: "Get quotes" fills a request with the low items of that warehouse; once asked, the row shows the request', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/low-stock')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Low Stock', level: 1 })).toBeVisible()
  // C at Sharjah: 2 on hand, all held for orders, against a reorder level of 10; no open request covers it (the earlier one was cancelled)
  const btn = page.getByTestId(`low-rfq-${C}-WH-SHJ`)
  await expect(btn).toBeVisible()
  await shot(page, 'rfq-low-01-get-quotes')
  await btn.click()
  const panel = page.locator('.drawer').last()
  await expect(panel).toContainText('Filled in from the Low Stock list')
  await expect(panel.getByTestId('rfq-wh')).toHaveValue('WH-SHJ')
  await expect(panel.getByRole('row').filter({ hasText: C }).first()).toBeVisible()
  await shot(page, 'rfq-low-02-side-panel-filled')
  // UAT 21 Dec: suppliers start unticked; pick two
  const lowSups = panel.getByTestId('rfq-sups').locator('input[type=checkbox]')
  await lowSups.nth(0).check(); await lowSups.nth(1).check()
  await panel.getByTestId('rfq-save').click()
  await okToast(page, /RFQ-.* saved as a draft/) // PROfixs concept: Save makes a draft
  await expect(page.getByRole('heading', { name: 'Low Stock', level: 1 })).toBeVisible()
  await expect(page.getByTestId(`low-rfq-asked-${C}-WH-SHJ`)).toContainText('RFQ-')
  await expect(page.getByTestId(`low-rfq-${C}-WH-SHJ`)).toHaveCount(0)
  await shot(page, 'rfq-low-03-row-shows-request')

  // Purchaser: sees Low Stock with Get quotes; Sales sees Low Stock without it; the Sharjah warehouse neither
  await signInAs(page, `buyer${tag}@marwacoast.example`, 'Rashid-own-pass-2026')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/reports/low-stock'); await page.reload()
  await expect(page.getByRole('heading', { name: 'Low Stock', level: 1 })).toBeVisible()
  await expect(page.getByTestId(`low-rfq-asked-${C}-WH-SHJ`)).toBeVisible()
  await expect(page.locator('[data-testid^="low-rfq-"]').first()).toBeVisible()
  await shot(page, 'rfq-low-04-purchaser')
  for (const who of ['aisha', 'yousuf']) {
    await signIn(page, who)
    await page.goto('/#/reports/low-stock'); await page.reload()
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    if (await page.getByRole('heading', { name: 'Low Stock', level: 1 }).count()) {
      await expect(page.locator('[data-testid^="low-rfq-"]')).toHaveCount(0)
      await shot(page, `rfq-low-05-${who}-no-button`)
    }
  }
})

test('phone: the order and the side panel fit at 390 wide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  const s = await order(page, 'c4', 'WH-SHJ', [{ sku: B, qty: 2 }])
  await openOrder(page, s.docNo)
  await stepInView(page, 'so-rfq')
  await page.getByTestId('so-rfq').scrollIntoViewIfNeeded()
  await page.getByTestId('so-rfq').click()
  await expect(page.locator('.drawer').last()).toContainText('Request supplier quotes')
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(w).toBeLessThanOrEqual(390)
  await shot(page, 'rfq-so-09-phone')
})
