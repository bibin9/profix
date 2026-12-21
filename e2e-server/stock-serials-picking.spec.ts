import { test, expect, type Page } from '@playwright/test'

/* Functionality list, item 3: stock count, serial numbers, pick lists and quality inspections on the server.
   Each scenario is done through the screens by the role that does it, and read back from the API. */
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
const onHand = async (page: Page, sku: string, wh: string) => Number((await apiGet<Row[]>(page, `/stock?sku=${sku}&wh=${wh}`))[0]?.onHand ?? 0)

test('stock count: the Sharjah storekeeper counts his store; only the differences post, as one adjustment; sales cannot post a count', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/count')
  // only his own branch's store is offered
  const opts = await page.getByTestId('count-wh').locator('option').allTextContents()
  expect(opts.every(o => /Sharjah/i.test(o) || o.startsWith('+'))).toBeTruthy()
  const stock = (await apiGet<Row[]>(page, '/stock?wh=WH-SHJ')).filter(r => Number(r.onHand) >= 3)
  const [a, b] = [stock[0]!.sku as string, stock[1]!.sku as string]
  const qa = await onHand(page, a, 'WH-SHJ'), qb = await onHand(page, b, 'WH-SHJ')
  await page.getByTestId(`count-${a}`).fill(String(qa - 1))
  await page.getByTestId(`count-${b}`).fill(String(qb))
  await expect(page.getByTestId('count-summary')).toContainText('1 differences')
  await shot(page, '431-stock-count-entered')
  await page.getByTestId('count-post').click()
  await okToast(page, /Count posted as ADJ-.*1 difference booked/)
  expect(await onHand(page, a, 'WH-SHJ')).toBe(qa - 1)
  expect(await onHand(page, b, 'WH-SHJ')).toBe(qb)
  await shot(page, '432-stock-count-posted')
  await page.keyboard.press('Escape')
  // the salesman sees the sheet but cannot post it
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/count')
  await expect(page.getByTestId('count-post')).toHaveCount(0) // not offered to a role that cannot post stock (UI gap audit)
  await shot(page, '433-stock-count-sales-cannot-post')
})

test('serial numbers: each unit is numbered on receipt, sold to a customer on delivery, and found by serial or customer', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = `UPS-E${Date.now() % 10000}`
  await post(page, '/items', { sku, name: 'UPS 3kVA online', uom: 'PCS', brand: 'Philips', category: 'Accessories', salePrice: '2400', serialTracked: true, serialPrefix: 'UPSE' })
  const po = await post(page, '/purchase-orders', { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 3, unitPrice: '1500' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  await post(page, `/purchase-orders/${po.id}/receive`, {})
  const inv = await post(page, '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 1 }] })
  await post(page, `/sales-invoices/${inv.id}/deliver`, {})
  const units = (await apiGet<{ rows: Row[] }>(page, `/serials?sku=${sku}`)).rows
  expect(units.map(u => u.status)).toEqual(['out', 'in_stock', 'in_stock'])
  await page.goto('/#/inventory/serials')
  await page.getByRole('tab', { name: /^All/ }).click()
  await expect(page.locator('tbody')).toContainText(units[1]!.serial)
  await shot(page, '434-serials-list')
  await page.getByTestId('serial-q').fill(units[0]!.serial)
  await expect(page.getByTestId('serial-found')).toContainText('Sold')
  await expect(page.getByTestId('serial-found')).toContainText(units[0]!.party)
  await expect(page.getByTestId('serial-found')).toContainText(units[0]!.outDoc)
  await shot(page, '435-serial-lookup-sold')
  // the Sharjah storekeeper does not see Dubai's units or customers
  await signIn(page, 'yousuf')
  expect((await apiGet<{ rows: Row[] }>(page, `/serials?sku=${sku}`)).rows.length).toBe(0)
})

test('pick lists: the storekeeper picks two Sharjah orders, confirms a short pick, then delivers and invoices both; each button goes once used', async ({ page }) => {
  await signIn(page, 'layla')
  const free = (await apiGet<Row[]>(page, '/stock?wh=WH-SHJ')).filter(r => Number(r.onHand) - Number(r.reserved ?? 0) >= 6)
  const sku = free[0]!.sku as string
  const o1 = await post(page, '/sales-orders', { customerId: 'c1', wh: 'WH-SHJ', lines: [{ sku, qty: 2 }] })
  await post(page, `/sales-orders/${o1.id}/confirm`, {})
  const o2 = await post(page, '/sales-orders', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku, qty: 3 }] })
  await post(page, `/sales-orders/${o2.id}/confirm`, {})
  // the salesman sees nothing to tick and no create button
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/pick-lists')
  await expect(page.getByTestId('pick-create')).toHaveCount(0)
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/pick-lists')
  await page.getByTestId(`pick-tick-${o1.docNo}`).check()
  await page.getByTestId(`pick-tick-${o2.docNo}`).check()
  await shot(page, '436-pick-orders-ticked')
  await page.getByTestId('pick-create').click()
  await okToast(page, /Pick list PL-.* created for 2 orders/)
  await expect(page.getByTestId('pick-confirm')).toBeVisible()
  await expect(page.getByTestId('pick-deliver')).toHaveCount(0)
  await page.getByTestId(`pick-qty-${sku}`).fill('4') // one short
  await shot(page, '437-pick-list-open')
  await page.getByTestId('pick-confirm').click()
  await okToast(page, 'Picking confirmed')
  await expect(page.getByTestId('pick-confirm')).toHaveCount(0)
  await expect(page.getByTestId('pick-deliver')).toBeVisible()
  const before = await onHand(page, sku, 'WH-SHJ')
  await page.getByTestId('pick-deliver').click()
  await okToast(page, /Delivered: INV-.* with DN-.*, INV-.* with DN-/)
  await expect(page.getByTestId('pick-deliver')).toHaveCount(0)
  await expect(page.getByTestId('pick-cancel')).toHaveCount(0)
  await expect(page.getByTestId('pick-invoices')).toContainText('INV-')
  await shot(page, '438-pick-list-delivered')
  expect(await onHand(page, sku, 'WH-SHJ')).toBe(before - 4)
  // the short unit came off the later order, which still has one to deliver
  await signIn(page, 'layla')
  expect((await apiGet<Row>(page, `/sales-orders/${o1.id}`)).status).toBe('invoiced')
  const s2 = await apiGet<Row>(page, `/sales-orders/${o2.id}`)
  // 9 Dec: only what went out is invoiced; the short unit is still to be delivered first
  expect(s2.status).toBe('partly_invoiced'); expect(Number(s2.lines[0].toDeliver)).toBe(1); expect(Number(s2.lines[0].toInvoice)).toBe(0)
})

test('quality: a Sharjah receipt is inspected, units rejected, returned to the supplier and the report closed; sales cannot inspect', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await post(page, '/purchase-orders', { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 30, unitPrice: '29' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  const rec = await post(page, `/purchase-orders/${po.id}/receive`, {})
  void rec
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/quality')
  await expect(page.getByTestId('qc-form')).toHaveCount(0)
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/quality')
  const waiting = (await apiGet<Row>(page, '/quality')).waiting.find((w: Row) => w.poId === po.id)
  await page.getByTestId('qc-receipt').selectOption(`${waiting.receiptId}|LED-18`)
  await expect(page.getByTestId('qc-sample')).toHaveText('13')
  await page.getByTestId('qc-p-Light output').fill('84')
  await page.getByTestId('qc-p-Power draw').fill('100')
  await page.getByTestId('qc-p-Light-up test').check()
  await page.getByTestId('qc-p-Housing').check()
  await page.getByTestId('qc-rejected').fill('3')
  await page.getByTestId('qc-note').fill('3 panels dim')
  await shot(page, '439-quality-inspection')
  await page.getByTestId('qc-save').click()
  await okToast(page, /Inspection QI-.* saved: NCR-.* is open/)
  const ncr = (await apiGet<Row>(page, '/quality')).ncrs.find((n: Row) => n.status === 'Open' && n.sku === 'LED-18')
  await expect(page.getByTestId(`ncr-close-${ncr.docNo}`)).toHaveCount(0)
  await page.getByTestId(`ncr-decide-${ncr.docNo}`).click()
  await expect(page.getByTestId('ncr-disposition')).toHaveValue('Return to supplier')
  await page.getByTestId('ncr-cause').fill('Supplier batch below spec')
  await page.getByTestId('ncr-action').fill('Supplier tests light output before dispatch')
  await shot(page, '440-ncr-decision')
  const before = await onHand(page, 'LED-18', 'WH-SHJ')
  await page.getByTestId('ncr-save').click()
  await okToast(page, /Decision saved: PRN-.* raised/)
  expect(await onHand(page, 'LED-18', 'WH-SHJ')).toBe(before - 3)
  await expect(page.getByTestId(`ncr-decide-${ncr.docNo}`)).toHaveCount(0)
  await page.getByTestId(`ncr-close-${ncr.docNo}`).click()
  await page.getByTestId('ncr-verification').fill('Next delivery tested: all above 95%')
  await page.getByTestId('ncr-close-save').click()
  await okToast(page, 'Non-conformance closed')
  await expect(page.getByTestId(`ncr-close-${ncr.docNo}`)).toHaveCount(0)
  await shot(page, '441-ncr-closed')
  expect((await apiGet<Row>(page, '/quality')).ncrs.find((n: Row) => n.id === ncr.id).status).toBe('Closed')
})
