import { test, expect, type Page } from '@playwright/test'

/* Server mode: every check here reads back from the PROfix API (PostgreSQL), not from the browser. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const signOut = async (page: Page) => { await closeAll(page); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible() }
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>

test('sign-in: wrong password refused, right one opens the books from the server; reload stays signed in', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('server-login')).toBeVisible()
  await expect(page.getByTestId('login-tagline')).toBeVisible()
  await page.getByTestId('login-email').fill('layla@marwacoast.example')
  await page.getByTestId('login-password').fill('wrong-password')
  await page.getByTestId('login-submit').click()
  await expect(page.locator('.toast').last()).toContainText('Email or password is wrong')
  await shot(page, 'srv-01-sign-in')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toContainText('Layla')
  await page.goto('/#/masters/customers')
  await expect(page.getByRole('row', { name: /Al Majaz Electrical Works/ })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('row', { name: /Al Majaz Electrical Works/ })).toBeVisible()
  await shot(page, 'srv-02-customers-from-server')
})

test('masters on the server: new item with opening stock split across stores, customer edited, both read back from the API', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await dr.getByPlaceholder('e.g. LED-24').fill('SRV-LAMP-1')
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill('Server Test Lamp')
  await dr.locator('.field', { hasText: 'Standard cost' }).locator('input').fill('10')
  await dr.locator('.field', { hasText: 'List price' }).locator('input').fill('18')
  await dr.getByTestId('item-os-total').fill('50')
  await dr.getByTestId('item-os-total').press('Enter')
  const inputs = page.getByTestId('os-split').locator('input')
  await inputs.nth(0).fill('30'); await inputs.nth(0).press('Enter'); await inputs.nth(1).fill('20'); await inputs.nth(1).press('Enter')
  await dr.getByRole('button', { name: 'Create item' }).click()
  await expect(page.locator('.toast').last()).toContainText('Item SRV-LAMP-1 created')
  const it = await apiGet<{ name: string; salePrice: string }>(page, '/items/SRV-LAMP-1')
  expect(it.name).toBe('Server Test Lamp'); expect(Number(it.salePrice)).toBe(18)
  const st = await apiGet<{ sku: string; onHand: string }[]>(page, '/stock')
  expect(st.filter(r => r.sku === 'SRV-LAMP-1').reduce((t, r) => t + Number(r.onHand), 0)).toBe(50)
  await shot(page, 'srv-03-item-created')
  await closeAll(page)
  // edit a customer's phone
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Al Majaz Electrical Works/ }).first().click()
  await page.locator('.drawer').last().getByRole('button', { name: 'Edit details' }).click()
  await page.locator('.drawer').last().locator('.field', { hasText: 'Phone' }).locator('input').fill('+971 6 555 9999')
  await page.locator('.drawer').last().getByRole('button', { name: 'Save changes' }).click()
  await expect(page.locator('.toast').last()).toContainText('Saved')
  const c = await apiGet<{ phone: string; city: string }>(page, '/customers/c4')
  expect(c.phone).toBe('+971 6 555 9999'); expect(c.city).toBe('Sharjah')
})

test.beforeEach(async ({ page }) => { page.on('pageerror', e => console.log('PAGEERROR', e.message, e.stack?.split('\n').slice(0, 4).join(' | '))) })

test('selling on the server: direct invoice issues stock and posts; receipt clears it; sales role cannot record receipts', async ({ page }) => {
  await signIn(page, 'layla')
  const before = (await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')).find(r => r.sku === 'LED-12' && r.wh === 'WH-DXB-MAIN')!
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByRole('dialog').locator('input[type=number]').first().fill('3')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'srv-04-invoice-posted')
  const invs = await apiGet<{ id: string; docNo: string; total: string; outstanding: string; delivered: boolean; customerName: string }[]>(page, '/sales-invoices')
  const inv = invs.find(i => i.customerName === 'Desert Rose Interiors')!
  expect(inv.delivered).toBe(true)
  const after = (await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')).find(r => r.sku === 'LED-12' && r.wh === 'WH-DXB-MAIN')!
  expect(Number(before.onHand) - Number(after.onHand)).toBe(3)
  await closeAll(page)
  // the receipt
  await page.keyboard.press('F6')
  await page.getByTestId('rcpt-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  await shot(page, 'srv-05-receipt')
  await page.getByTestId('rcpt-save').click()
  await expect(page.locator('.toast').last()).toContainText('recorded against')
  const paid = (await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === inv.id)!
  expect(Number(paid.outstanding)).toBe(0)
  // the sales role: F6 is refused, and a sales order goes through
  await signOut(page)
  await signIn(page, 'aisha')
  await page.keyboard.press('F6')
  await expect(page.locator('.toast').last()).toContainText('may not')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales order SO-\d{4}-\d{5} confirmed/)
  await shot(page, 'srv-06-sales-order-by-sales-role')
})

test('a step not moved to the server yet says so and saves nothing', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Al Majaz Electrical Works/ }).first().click()
  await page.locator('.drawer').last().getByRole('button', { name: 'Qualified', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText('not connected to the server yet')
  const c = await apiGet<{ stage: string }>(page, '/customers/c4')
  expect(c.stage).toBe('Customer')
})

test('buying on the server, three roles: owner orders, the Sharjah storekeeper receives, finance bills and pays', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await dr.getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr.getByRole('combobox').nth(1).selectOption('WH-SHJ')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await dr.locator('input[type=number]').first().fill('10')
  await dr.getByRole('button', { name: 'Issue purchase order' }).click()
  await expect(page.locator('.toast').last()).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  const po = (await apiGet<{ id: string; docNo: string; status: string }[]>(page, '/purchase-orders'))[0]
  expect(po.status).toBe('open')
  await signOut(page)
  // the Sharjah storekeeper receives it
  await signIn(page, 'yousuf')
  const shjBefore = (await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')).find(r => r.sku === 'LED-12' && r.wh === 'WH-SHJ')
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await shot(page, 'srv-07-po-to-receive-warehouse-role')
  await page.getByTestId('po-receive').click()
  await expect(page.locator('.toast').last()).toContainText('Goods received into Sharjah Branch Warehouse')
  const shjAfter = (await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')).find(r => r.sku === 'LED-12' && r.wh === 'WH-SHJ')!
  expect(Number(shjAfter.onHand) - Number(shjBefore?.onHand ?? 0)).toBe(10)
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await page.keyboard.press('F9')
  await expect(page.locator('.toast').last()).toContainText('may not')
  await closeAll(page)
  await signOut(page)
  // finance: the supplier's bill and the payment
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  await page.getByTestId('bill-po').selectOption({ index: 0 })
  await page.getByTestId('bill-ref').fill('CC-88231')
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
  const bill = (await apiGet<{ id: string; supplierInvoiceNo: string; total: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === 'CC-88231')!
  expect(Number(bill.outstanding)).toBeGreaterThan(0)
  await page.keyboard.press('F5')
  await page.getByTestId('pay-supplier').selectOption({ label: 'Coralline Cable Industries FZE' })
  await page.getByTestId('pay-amount').fill(bill.outstanding)
  await shot(page, 'srv-08-supplier-payment-finance-role')
  await page.getByTestId('pay-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Supplier payment .+ recorded/)
  const paid = (await apiGet<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(b => b.id === bill.id)!
  expect(Number(paid.outstanding)).toBe(0)
})

test('server mode keyboard: F8 full-screen voucher, Ctrl+A posts it to the server, Esc back', async ({ page }) => {
  await signIn(page, 'layla')
  await page.keyboard.press('F8')
  await expect(page.locator('.drawer.drawer-full')).toBeVisible()
  await page.getByTestId('so-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('BLB-09')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.keyboard.press('Control+a')
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  const invs = await apiGet<{ customerName: string; delivered: boolean }[]>(page, '/sales-invoices')
  expect(invs.some(i => i.customerName === 'Blue Dhow Hospitality Group' && i.delivered)).toBe(true)
  await shot(page, 'srv-09-keyboard-invoice')
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
})
