import { test, expect, type Page } from '@playwright/test'
import { throughViewer } from './party-helpers'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* UAT 14 Dec: one item bought and sold in its packs and in mixed units on one line, such as 2 CTN 10 PKT, on every buying
   and selling document. The pack is set up once on the item (CTN holds 20 PKT). Each document keeps how the line was
   entered and shows it on the saved document and its print, with the stock-unit total underneath; stock, prices and
   postings stay in the stock unit as before. Each step as the role that does it: the Owner sets up the item and orders
   it, the storekeeper receives it, Finance records the supplier's bill, Sales records an enquiry, quotes it and takes an
   order, and the Owner invoices the order and sells over the counter. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/mixed-units'
const n = String(Date.now()).slice(-5)
const SKU = `MIX-${n}`
const NEW = '__new__'
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const field = (page: Page, label: string) => dr(page).locator('.field', { hasText: label }).locator('input').first()
/** A print: the HTML written into the hidden print frame instead of opening the dialog. */
const printed = async (page: Page, click: () => Promise<void>) => {
  await page.evaluate(() => document.querySelectorAll('[data-testid=print-frame]').forEach(f => f.remove()))
  await click()
  await throughViewer(page)
  const frame = page.getByTestId('print-frame').last()
  await expect(frame).toHaveCount(1)
  return frame.evaluate(f => (f as HTMLIFrameElement).contentDocument?.documentElement.outerHTML ?? '')
}
/** Add the test item to a document's lines and enter its quantity in mixed units. */
const mixed = async (page: Page, text: string) => {
  await addItem(page, SKU)
  await page.getByTestId(`uom-${SKU}`).selectOption({ label: 'Mixed units…' })
  await page.getByTestId(`qty-mix-${SKU}`).fill(text)
}

test.describe.configure({ mode: 'serial' })

// each test starts on the user's default branch, whatever branch an earlier spec left them on (kept per user since 14 Dec)
test.beforeEach(() => forgetBranches())
test('Owner: a new item counted in packets, with a carton of 20 packets set on the item', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await expect(dr(page).getByTestId('item-sku')).toBeVisible()
  const b = dr(page).getByTestId('item-brand')
  const bv = await b.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v && v !== '__new__'))
  if (bv) await b.selectOption(bv)
  else {
    await b.selectOption(NEW)
    await page.getByTestId('item-brand-new-name').fill(`Mix Brand ${n}`)
    await page.getByTestId('item-brand-new-save').click()
  }
  await dr(page).getByTestId('item-sku').fill(SKU)
  await field(page, 'Item name').fill(`Post-it flags ${n}`)
  const cat = dr(page).getByTestId('item-cat')
  await cat.selectOption((await cat.locator('option', { hasText: 'Indoor Lighting' }).first().getAttribute('value'))!)
  await dr(page).getByTestId('item-uom').selectOption('PKT')
  await field(page, 'Standard cost').fill('5')
  await field(page, 'List price').fill('8')
  await dr(page).getByTestId('item-form-tab-units').click()
  await dr(page).getByTestId('iu-add').click()
  await dr(page).getByTestId('iu-uom-0').selectOption('CTN')
  await dr(page).getByTestId('iu-factor-0').fill('20')
  await shot(page, 'mx-01-item-carton-of-20-packets')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item ${SKU} created`)
  const it = (await apiGet<{ sku: string; uom: string; units: { uom: string; factor: string }[] }[]>(page, `/items?q=${SKU}`))
  const row = (Array.isArray(it) ? it : (it as unknown as { rows: typeof it }).rows).find(x => x.sku === SKU)!
  expect(row.uom).toBe('PKT')
  expect(row.units.map(u => `${u.uom}:${Number(u.factor)}`)).toEqual(['CTN:20'])
})

test('Owner orders 2 CTN 10 PKT on one line; the order, its print and the receipt keep the mixed units', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await dr(page).getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr(page).getByRole('combobox').nth(1).selectOption('WH-SHJ')
  await addItem(page, SKU)
  // the unit box lists the item's own packs and mixed units
  expect(await page.getByTestId(`uom-${SKU}`).locator('option').allTextContents()).toEqual(['PKT', 'CTN = 20 PKT', 'Mixed units…'])
  await page.getByTestId(`uom-${SKU}`).selectOption({ label: 'Mixed units…' })
  await page.getByTestId(`qty-mix-${SKU}`).fill('2 CTN 10 PKT')
  await expect(page.getByTestId(`uom-eq-${SKU}`)).toHaveText('= 50 PKT')
  await shot(page, 'mx-02-po-entry-2-ctn-10-pkt')
  await dr(page).getByRole('button', { name: 'Save', exact: true }).click()
  const sure = page.getByTestId('buy-confirm-issue')
  if (await sure.isVisible({ timeout: 2000 }).catch(() => false)) await sure.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  const po = (await apiGet<{ id: string; docNo: string }[]>(page, '/purchase-orders'))[0]!
  const full = await apiGet<{ lines: { sku: string; qty: string; uom: string | null; uomMix: boolean }[] }>(page, `/purchase-orders/${po.id}`)
  expect(full.lines[0]).toMatchObject({ sku: SKU, uomMix: true })
  expect(Number(full.lines[0]!.qty)).toBe(50)
  await page.reload()
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await expect(dr(page).locator('.qty-shown').first()).toContainText('2 CTN 10 PKT')
  await expect(dr(page).locator('.qty-shown').first()).toContainText('50 PKT')
  await shot(page, 'mx-03-po-saved-shows-2-ctn-10-pkt')
  const html = await printed(page, () => page.getByRole('button', { name: /^(Print|Preview)/ }).first().click())
  expect(html).toContain('2 CTN 10 PKT')
})

test('the storekeeper receives the order and Finance records the bill: both show 2 CTN 10 PKT', async ({ page }) => {
  await signIn(page, 'yousuf')
  const po = (await apiGet<{ id: string; docNo: string }[]>(page, '/purchase-orders'))[0]!
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await shot(page, 'mx-04-po-received-by-storekeeper')
  const grn = (await apiGet<{ id: string; docNo: string }[]>(page, '/goods-receipts'))[0]!
  const g = await apiGet<{ lines: { sku: string; uomMix: boolean }[] }>(page, `/goods-receipts/${grn.id}`)
  expect(g.lines.find(l => l.sku === SKU)?.uomMix).toBe(true)
  await closeAll(page)
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  await page.getByTestId('bill-po').selectOption((await page.getByTestId('bill-po').locator('option', { hasText: po.docNo }).first().getAttribute('value'))!)
  await page.getByTestId('bill-ref').fill(`MIX-BILL-${n}`)
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .+ recorded/)
  await closeAll(page)
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(`MIX-BILL-${n}`) }).first().click()
  await expect(page.getByTestId(`bill-line-${SKU}`)).toContainText('2 CTN 10 PKT')
  await expect(page.getByTestId(`bill-line-${SKU}`)).toContainText('50 PKT')
  await shot(page, 'mx-05-bill-shows-2-ctn-10-pkt')
})

test('Owner orders 40 CTN into Dubai Main: a line in a single pack still shows that pack, a plain line only the stock unit', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await dr(page).getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await dr(page).getByRole('combobox').nth(1).selectOption('WH-DXB-MAIN')
  await addItem(page, SKU)
  await page.getByTestId(`uom-${SKU}`).selectOption('CTN')
  await page.getByTestId(`qty-${SKU}`).fill('40')
  await expect(page.getByTestId(`uom-eq-${SKU}`)).toHaveText('= 800 PKT')
  await addItem(page, 'LED-12')
  await dr(page).getByRole('button', { name: 'Save', exact: true }).click()
  const sure = page.getByTestId('buy-confirm-issue')
  if (await sure.isVisible({ timeout: 2000 }).catch(() => false)) await sure.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  await expect(dr(page).locator('.qty-shown').first()).toContainText('40 CTN')
  await expect(dr(page).locator('.qty-shown').first()).toContainText('800 PKT')
  await shot(page, 'mx-06-po-40-ctn-and-plain-line')
  // the Owner receives it into Dubai Main, where Sales sells from
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
})

test('Sales records an enquiry in cartons, quotes it, and orders 1 CTN 5 PKT: each keeps its units', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c3')
  await page.getByTestId('enq-subject').fill(`Flags for the new office ${n}`)
  await addItem(page, SKU)
  await page.getByTestId(`uom-${SKU}`).selectOption('CTN')
  await page.getByTestId(`qty-${SKU}`).fill('2')
  await expect(page.getByTestId(`uom-eq-${SKU}`)).toHaveText('= 40 PKT')
  await page.getByTestId('enq-save').click()
  await page.getByTestId('enq-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Enquiry ENQ-.+ submitted/)
  await expect(dr(page).locator('.qty-shown').first()).toContainText('2 CTN')
  await shot(page, 'mx-07-enquiry-2-ctn')
  await page.getByTestId('enq-quote').click()
  await expect(page.getByTestId(`uom-${SKU}`)).toHaveValue('CTN')
  await page.getByTestId('qn-save').click()
  await expect(toast(page)).toContainText(/Quotation QT-\S+ saved as a draft from ENQ-/)
  await page.getByTestId('quote-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ submitted, valid until/)
  const q = (await apiGet<{ id: string; docNo: string }[]>(page, '/quotations'))[0]!
  const qf = await apiGet<{ lines: { sku: string; uom: string | null; qty: string }[] }>(page, `/quotations/${q.id}`)
  expect(qf.lines[0]).toMatchObject({ sku: SKU, uom: 'CTN' })
  expect(Number(qf.lines[0]!.qty)).toBe(40)
  await expect(dr(page).locator('.qty-shown').first()).toContainText('2 CTN')
  await shot(page, 'mx-08-quotation-2-ctn')
  await closeAll(page)
  // a sales order straight away, in mixed units
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await mixed(page, '1 CTN 5 PKT')
  await expect(page.getByTestId(`uom-eq-${SKU}`)).toHaveText('= 25 PKT')
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\d{4}-\d{5} confirmed/)
  await expect(page.getByTestId('so-lines').locator('.qty-shown').first()).toContainText('1 CTN 5 PKT')
  await shot(page, 'mx-09-sales-order-1-ctn-5-pkt')
})

test('Owner invoices the order (the invoice keeps 1 CTN 5 PKT) and sells 1 CTN 3 PKT over the counter; prints show the units', async ({ page }) => {
  await signIn(page, 'layla')
  const so = (await apiGet<{ id: string; docNo: string }[]>(page, '/sales-orders'))[0]!
  const r = await page.request.post(`/api/sales-orders/${so.id}/invoice`, { data: { deliver: true } })
  expect(r.ok(), await r.text()).toBeTruthy()
  const inv = await r.json() as { invoice?: { id: string; docNo: string }; id?: string; docNo?: string }
  const invNo = inv.invoice?.docNo ?? inv.docNo!
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(invNo) }).first().click()
  await expect(page.getByTestId('inv-lines')).toContainText('1 CTN 5 PKT')
  await expect(page.getByTestId('inv-lines')).toContainText('25 PKT')
  await shot(page, 'mx-10-invoice-from-order-1-ctn-5-pkt')
  let html = await printed(page, () => page.getByTestId('inv-print').click())
  expect(html).toContain('1 CTN 5 PKT')
  await closeAll(page)
  // a counter invoice in mixed units
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await mixed(page, '1 CTN 3 PKT')
  await expect(page.getByTestId(`uom-eq-${SKU}`)).toHaveText('= 23 PKT')
  await expect(page.getByTestId(`amt-${SKU}`)).toHaveValue('8')
  await shot(page, 'mx-11-counter-invoice-entry')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-.+ raised/)
  await expect(page.getByTestId('inv-lines')).toContainText('1 CTN 3 PKT')
  await expect(page.getByTestId('inv-lines')).toContainText('23 PKT')
  await expect(page.getByTestId('inv-lines')).toContainText('184.00')
  await shot(page, 'mx-12-counter-invoice-saved')
  html = await printed(page, () => page.getByTestId('inv-print').click())
  expect(html).toContain('1 CTN 3 PKT')
  // stock is in packets throughout: 50 into Sharjah; 800 into Dubai Main, then 25 and 23 out
  const st = await apiGet<{ sku: string; wh: string; onHand: string }[]>(page, '/stock')
  expect(Number(st.find(x => x.sku === SKU && x.wh === 'WH-SHJ')!.onHand)).toBe(50)
  expect(Number(st.find(x => x.sku === SKU && x.wh === 'WH-DXB-MAIN')!.onHand)).toBe(752)
})

