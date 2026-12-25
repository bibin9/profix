import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BRD v1.3, stream E (BR-91, BR-97, BR-99): the tax code on sales order, purchase order and bill lines, from the Tax Codes
   master, on the screens and as each role: sales (sales orders, quotation to order), the owner (delivers and invoices,
   purchase orders, overseas supplier), finance (bill from the order, codes changed on the bill) and the warehouse
   (receives, sees no codes to change). A line left alone keeps the code the server gives it today. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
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
const scan = async (page: Page, sku: string) => { await addItem(page, sku); await expect(page.getByTestId(`qty-${sku}`)).toBeVisible() }
const aed = (s: string) => Number(s.replace(/[^0-9.-]/g, ''))

let soNo = '', poId = '', poNo = ''

test.beforeEach(() => forgetBranches())

test('sales: a new sales order shows a Tax code column; a line changed to ZR drops its VAT; the saved order keeps ZR', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, 'LED-12'); await scan(page, 'MCB-32')
  await page.getByTestId('qty-LED-12').fill('10'); await page.getByTestId('amt-LED-12').fill('40')
  await page.getByTestId('qty-MCB-32').fill('2'); await page.getByTestId('amt-MCB-32').fill('30')
  await expect(page.getByTestId('line-tax-head')).toBeVisible()
  // the tax code adds no height of its own (BR-49); since 25 Dec a line also holds the item's description box and the
  // price with tax under the one without, which is what sets its height now
  expect((await page.locator('table.line-table tbody tr').first().boundingBox())!.height).toBeLessThanOrEqual(106)
  // each line starts as the item's code, standard rated, as the server would give it
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('SR')
  await expect(page.getByTestId('tax-LED-12').locator('option:checked')).toContainText('VAT 5%')
  // reverse charge is for purchases only, so it is not offered on a sale
  await expect(page.getByTestId('tax-LED-12').locator('option[value=RC]')).toHaveCount(0)
  const totals = page.getByTestId('so-totals')
  await expect(totals).toContainText('23.00') // VAT 5% of 400 + 60
  await shot(page, 'tax-01-so-new-tax-column-default-sr')
  await page.getByTestId('tax-LED-12').selectOption('ZR')
  await expect(page.getByTestId('tax-LED-12').locator('option:checked')).toContainText('VAT 0%')
  await expect(totals.locator('.pt-grand')).toContainText('463.00') // 460 + VAT 3.00 on MCB-32 only
  await shot(page, 'tax-02-so-line-changed-to-zr-vat-updated')
  const sent: Row[] = []
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/sales-orders')) sent.push(r.postDataJSON()) })
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Sales order SO-\d{4}-\d{5} confirmed/)
  soNo = (await toast(page).innerText()).match(/SO-\d{4}-\d{5}/)![0]
  // only the line the user changed carries a code; the other is left to the server, as before
  const lines = sent[0]!.lines as Row[]
  expect(lines.find(l => l.sku === 'LED-12')!.taxCode).toBe('ZR')
  expect(lines.find(l => l.sku === 'MCB-32')!.taxCode).toBeUndefined()
  await expect(page.getByTestId('so-tax-LED-12')).toHaveText('VAT 0%')
  await expect(page.getByTestId('so-tax-MCB-32')).toHaveText('VAT 5%')
  await expect(page.getByTestId('so-view-vat')).toContainText('3.00')
  await expect(page.getByTestId('so-view-total')).toContainText('463.00')
  await shot(page, 'tax-03-so-saved-shows-zr-and-vat')
})

test('owner: the order is delivered and invoiced; the invoice line is ZR with no VAT', async ({ page }) => {
  await signIn(page, 'layla')
  const so = (await apiGet<Row[]>(page, '/sales-orders')).find(o => o.docNo === soNo)!
  const inv = await post(page, `/sales-orders/${so.id}/invoice`, { date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), deliver: true })
  const d = await apiGet<Row>(page, `/sales-invoices/${inv.id}`)
  const led = (d.lines as Row[]).find(l => l.sku === 'LED-12')!
  expect(led.taxCode).toBe('ZR'); expect(led.vat).toBe('0.00')
  expect(d.vat).toBe('3.00')
  await page.goto('/#/sales/invoices')
  await page.getByText(inv.docNo).first().click()
  await expect(drawer(page)).toContainText(inv.docNo)
  await shot(page, 'tax-04-invoice-from-so-zr-line-no-vat')
})

test('sales: quotation to sales order: the order opens with each line\'s code, a code changed there is kept', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await post(page, '/quotations', { customerId: 'c2', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3 }, { sku: 'MCB-32', qty: 1 }] })
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await expect(page.getByTestId('so-copy-quote-pick')).toBeVisible()
  await page.getByTestId('so-copy-quote-pick').selectOption({ label: new RegExp(q.docNo) as unknown as string }).catch(async () => {
    const val = await page.getByTestId('so-copy-quote-pick').locator('option', { hasText: q.docNo }).getAttribute('value')
    await page.getByTestId('so-copy-quote-pick').selectOption(val!)
  })
  await expect(page.getByTestId('so-from-quote')).toContainText(q.docNo)
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('SR')
  await page.getByTestId('tax-MCB-32').selectOption('EX')
  await expect(page.getByTestId('tax-MCB-32').locator('option:checked')).toContainText('EXEMPT')
  await shot(page, 'tax-05-quote-to-so-line-changed-to-ex')
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(new RegExp(`${q.docNo} accepted`))
  await expect(page.getByTestId('so-tax-MCB-32')).toHaveText('EXEMPT')
  await expect(page.getByTestId('so-tax-LED-12')).toHaveText('VAT 5%')
  await shot(page, 'tax-06-so-from-quote-keeps-ex')
})

test('sales: an export (zero-rated) customer\'s lines start as ZR and standard rate is not offered', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await page.request.post('/api/customers', { data: { name: 'Tax E Export Buyer LLC', contact: 'Ali', phone: '+968 2455 0101', email: 'buy@taxe.example', city: 'Muscat', country: 'OM', creditDays: 30, vatTreatment: 'zero' } })
  expect([200, 201, 409], await r.text()).toContain(r.status())
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Tax E Export Buyer LLC' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, 'LED-12')
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('ZR')
  await expect(page.getByTestId('tax-LED-12').locator('option[value=SR]')).toHaveCount(0)
  await shot(page, 'tax-07-export-customer-starts-zr')
  await page.keyboard.press('Escape')
})

// client notes 17 Dec: the direct sales invoice now has the Tax code column too, like the order and the purchase screens
test('sales: the direct sales invoice has the Tax code column; the line starts on its item code', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await scan(page, 'LED-12')
  await expect(page.getByTestId('line-tax-head')).toBeVisible()
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('SR')
  await shot(page, 'tax-08-direct-invoice-tax-column')
})

test('owner: a purchase order line changed to EX adds no VAT; the order keeps EX', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = drawer(page)
  await page.getByTestId('po-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await dr.getByRole('combobox').nth(1).selectOption('WH-SHJ')
  await scan(page, 'MCB-32'); await scan(page, 'SWT-1G')
  await page.getByTestId('qty-MCB-32').fill('10'); await page.getByTestId('amt-MCB-32').fill('20')
  await page.getByTestId('qty-SWT-1G').fill('10'); await page.getByTestId('amt-SWT-1G').fill('5')
  await expect(page.getByTestId('tax-MCB-32')).toHaveValue('SR')
  await expect(page.getByTestId('po-vat')).toContainText('12.50')
  await page.getByTestId('tax-MCB-32').selectOption('EX')
  await expect(page.getByTestId('po-vat')).toContainText('2.50')
  await expect(page.getByTestId('po-total')).toContainText('252.50')
  await shot(page, 'tax-09-po-line-changed-to-ex')
  await page.getByTestId('po-issue').click()
  const ok = page.getByTestId('buy-confirm-issue')
  await Promise.race([ok.waitFor({ timeout: 4000 }).then(() => ok.click()).catch(() => {}), toast(page).waitFor({ timeout: 4000 }).catch(() => {})])
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5}/)
  poNo = (await toast(page).innerText()).match(/PO-\d{4}-\d{5}/)![0]
  await expect(page.getByTestId('po-tax-MCB-32')).toHaveText('EXEMPT')
  await expect(page.getByTestId('po-view-vat')).toContainText('2.50')
  await shot(page, 'tax-10-po-saved-shows-ex')
  poId = (await apiGet<Row[]>(page, '/purchase-orders')).find(p => p.docNo === poNo)!.id
})

test('owner: an overseas supplier\'s lines are reverse charge by default (VAT-RCM IMPORT); VAT 0% and UNREG can be chosen, VAT 5% cannot (client answer 15 Dec 4.8)', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ label: 'Brightway Lighting Manufacturing Co.' })
  await scan(page, 'LED-12')
  await expect(page.getByTestId('tax-LED-12')).toHaveValue('RC')
  await expect(page.getByTestId('tax-LED-12')).toBeEnabled()
  const choices = await page.getByTestId('tax-LED-12').locator('option').allInnerTexts()
  expect(choices).toEqual(expect.arrayContaining(['VAT 0%', 'UNREG', 'VAT-RCM IMPORT']))
  expect(choices).not.toContain('VAT 5%')
  await expect(page.getByTestId('tax-LED-12').locator('option:checked')).toContainText('VAT-RCM IMPORT')
  await shot(page, 'tax-11-overseas-supplier-rc-default')
  await page.keyboard.press('Escape')
})

test('warehouse: receives the order; the goods receipt is not changed by tax codes', async ({ page }) => {
  await signIn(page, 'layla')
  if ((await apiGet<Row>(page, `/purchase-orders/${poId}`)).status === 'draft') await post(page, `/purchase-orders/${poId}/confirm`, {})
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByText(poNo).first().click()
  await expect(page.getByTestId('po-receive')).toBeVisible()
  await shot(page, 'tax-12-warehouse-po-view-tax-codes-read-only')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/Goods received/)
})

test('finance: the bill from the order brings each line\'s code; one changed on the bill is posted as changed', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByTestId('bill-new').click()
  const val = await page.getByTestId('bill-po').locator('option', { hasText: poNo }).getAttribute('value')
  await page.getByTestId('bill-po').selectOption(val!)
  await expect(page.getByTestId('bill-tax-head')).toBeVisible()
  await expect(page.getByTestId('bill-po-tax-MCB-32')).toHaveValue('EX')
  await expect(page.getByTestId('bill-po-tax-SWT-1G')).toHaveValue('SR')
  await expect(page.getByTestId('bill-po-vat')).toContainText('2.50')
  await page.getByTestId('bill-po-tax-SWT-1G').selectOption('ZR')
  await expect(page.getByTestId('bill-po-vat')).toContainText('0.00')
  await page.getByRole('dialog').locator('input').filter({ hasNot: page.locator('[type=number],[type=date]') }).first().fill('TAXE-BILL-1').catch(() => {})
  await shot(page, 'tax-13-bill-from-po-codes-carried-one-changed')
  await page.getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .* recorded/)
  const bill = (await apiGet<Row[]>(page, '/purchase-bills')).find(b => b.poId === poId || (b.poIds ?? []).includes?.(poId)) ?? (await apiGet<Row[]>(page, '/purchase-bills')).at(-1)!
  const bl = await apiGet<Row[]>(page, `/purchase-bills/${bill.id}/lines`)
  expect(bl.map(l => l.taxCode).sort()).toEqual(['EX', 'ZR'])
  expect(aed(String(bill.vat ?? '0'))).toBe(0)
})
