import { test, expect, devices, type Page, type Browser } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 26 Dec: the item dropdown itself shows, with no other screen and no (i): the quantity available, which warehouses
   hold it, and what is left of each purchase with its cost. The cost can be hidden role by role in Users & Permissions.
   Checked on every document that has item lines, for each role, on a desktop and a phone, in English and Arabic.
   Screenshots go to SHOTS_DIR when set. */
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
const post = async (page: Page, path: string, data: object) => { const x = await page.request.post('/api' + path, { data }); expect(x.status(), `${path}: ${await x.text()}`).toBe(200); return x.json() }
const supplier = async (page: Page, id: string) => ((await (await page.request.get(`/api/suppliers/${id}`)).json()) as { name: string }).name
const n = String(Date.now()).slice(-5)
const PAD = `PART${n}`, DISC = `ROTOR${n}`, FIT = `SVC${n}`
const MAIN = 'WH-DXB-MAIN'
const list = (page: Page) => page.getByTestId('select-search')
const batches = (page: Page) => list(page).getByTestId('item-batches')
/** "10@100.00 15@112.50": the rows of the purchases table */
const rows = async (page: Page) => (await batches(page).locator('tbody tr').evaluateAll(t => t.map(r => [...r.querySelectorAll('td')].slice(1).map(c => c.textContent).join('@')))).join(' ')
const find = async (page: Page, text: string, sku = PAD) => {
  await page.getByTestId('line-add-item').last().click()
  await page.getByTestId('select-search-input').fill(text)
  await expect(batches(page)).toHaveAttribute('data-sku', sku)
  await expect(batches(page).getByText('Loading…')).toHaveCount(0)
}
/** the item is on the document as a line */
const onDoc = (page: Page, sku: string) => expect(page.getByTestId(`qty-${sku}`).last()).toBeVisible()
/** nothing in the list is cut off sideways or lies over another part of it */
const tidy = async (page: Page) => {
  const bad = await list(page).evaluate(el => {
    const out: string[] = [], vw = document.documentElement.clientWidth, pop = el.getBoundingClientRect()
    if (pop.left < -1 || pop.right > vw + 1) out.push(`list ${pop.left}-${pop.right} of ${vw}`)
    for (const s of ['.ss-list', '.ss-side', '.ss-under']) for (const x of el.querySelectorAll<HTMLElement>(s)) if (x.scrollWidth > x.clientWidth + 1) out.push(`${s} ${x.scrollWidth}>${x.clientWidth}`)
    const l = el.querySelector('.ss-list')!.getBoundingClientRect(), side = el.querySelector('.ss-side')?.getBoundingClientRect()
    if (side && side.left < l.right - 1 && side.right > l.left + 1) out.push('the purchases lie over the list')
    return out
  })
  expect(bad).toEqual([])
}
const newInvoice = async (page: Page) => {
  await page.goto('/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' }); await page.getByTestId('so-wh').selectOption(MAIN)
}
const phone = async (browser: Browser) => { const { defaultBrowserType: _, ...d } = devices['iPhone 13']; return (await browser.newContext({ ...d, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce' })).newPage() }

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): an item bought three times and held in two warehouses, one bought once, one not kept in stock', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: PAD, name: `Brake pad ${n}`, uom: 'PCS', salePrice: '200', stdCost: '100' })
  await post(page, '/items', { sku: DISC, name: `Brake disc ${n}`, uom: 'PCS', salePrice: '300', stdCost: '150' })
  await post(page, '/items', { sku: FIT, name: `Brake fitting charge ${n}`, uom: 'PCS', salePrice: '50', kind: 'nonstock' })
  let k = 0
  for (const [sku, qty, unitPrice] of [[PAD, '10', '100'], [PAD, '15', '112.5'], [PAD, '5', '120'], [DISC, '7', '150']]) await post(page, '/purchase-bills', { supplierId: unitPrice === '120' ? 's3' : 's2', supplierInvoiceNo: `IBD-${n}-${++k}`, branchId: 'BR-DXB', wh: MAIN, lines: [{ sku, qty, unitPrice }] })
  const t = await post(page, '/transfers', { fromWh: MAIN, toWh: 'WH-SHJ', lines: [{ sku: PAD, qty: 12 }] })
  await post(page, `/transfers/${t.id}/dispatch`, {}); await post(page, `/transfers/${t.id}/receive`, {})
})

test('owner, sales invoice: each row has the total and the warehouses, the highlighted one its purchases; the item card stays off the list; the invoice posts and the next list shows what is left', async ({ page }) => {
  await signIn(page, 'layla')
  await newInvoice(page)
  await find(page, `brake ${n}`, PAD)
  // every row, before anything is pressed
  await expect(page.getByTestId(`ss-avail-${PAD}`)).toHaveText('Avail 30')
  await expect(page.getByTestId(`ss-stores-${PAD}`)).toHaveText(/^Dubai Main Warehouse 18.*Sharjah.* 12$/)
  await expect(page.getByTestId(`ss-avail-${DISC}`)).toHaveText('Avail 7')
  await expect(page.getByTestId(`ss-avail-${FIT}`)).toHaveText('Not kept in stock')
  await expect(batches(page).locator('h4')).toHaveText(`${PAD} purchase batches`)
  expect(await rows(page)).toBe('10@100.00 15@112.50 5@120.00')
  await expect(batches(page).getByTestId('ib-average')).toContainText('109.5833')
  await expect(batches(page).getByTestId('ib-supplier-0')).toHaveText(await supplier(page, 's2')); await expect(batches(page).getByTestId('ib-supplier-2')).toHaveText(await supplier(page, 's3'))
  await tidy(page); await shot(page, '01-owner-invoice-dropdown')
  // the arrows move the purchases along, and the item's own card comes under them, not over the rows
  await page.keyboard.press('ArrowDown')
  await expect(batches(page)).toHaveAttribute('data-sku', DISC)
  await expect.poll(() => rows(page)).toBe('7@150.00')
  await expect(page.getByTestId('ss-side-card').getByTestId('record-preview')).toBeVisible()
  await tidy(page); await shot(page, '02-owner-invoice-next-item-with-card')
  await page.keyboard.press('ArrowDown')
  await expect(batches(page).getByTestId('ib-nonstock')).toBeVisible()
  await tidy(page); await shot(page, '03-owner-invoice-non-stock')
  // (i) and the tick boxes work as before
  await page.getByTestId(`ss-info-${PAD}`).click(); await expect(page.getByTestId(`ss-preview-${PAD}`)).toBeVisible(); await page.getByTestId(`ss-info-${PAD}`).click()
  await page.getByTestId(`ss-tick-${PAD}`).click(); await page.getByTestId(`ss-tick-${DISC}`).click()
  await expect(page.getByTestId('ss-multi-count')).toHaveText('2 items selected')
  await page.getByTestId('ss-add-many').click()
  await expect(list(page)).toHaveCount(0)
  await onDoc(page, PAD); await onDoc(page, DISC)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText(/Desert Rose/)
  // sold through the books, so the next look says what is left: the oldest purchase goes first
  const inv = await post(page, '/sales-invoices', { customerId: 'c5', wh: MAIN, lines: [{ sku: PAD, qty: 6, unitPrice: 200 }] })
  if (inv.deliveryStatus !== 'delivered' && !(inv.deliveries ?? []).length) await post(page, `/sales-invoices/${inv.id}/deliver`, {})
  await page.reload(); await newInvoice(page); await find(page, PAD)
  await expect(page.getByTestId(`ss-avail-${PAD}`)).toHaveText('Avail 24')
  expect((await rows(page)).split(' ').reduce((s, r) => s + Number(r.split('@')[0]), 0)).toBe(24)
  await shot(page, '04-owner-after-sale')
  // Enter still adds the highlighted item
  await page.keyboard.press('Enter'); await expect(list(page)).toHaveCount(0)
  await onDoc(page, PAD)
})

/** every document with item lines: how it is opened */
const DOCS: [string, string, (p: Page) => Promise<void>][] = [
  ['deal', '/#/crm/pipeline', async p => { await p.getByTestId('new-deal').click() }],
  ['enquiry', '/#/sales/enquiries', async p => { await p.getByTestId('enq-new').click() }],
  ['quotation', '/#/sales/quotations', async p => { await p.getByTestId('quote-new').or(p.getByTestId('quote-first')).first().click(); await p.getByTestId('qn-mode-new').or(p.getByRole('tab', { name: 'New customer request' })).first().click({ timeout: 2000 }).catch(() => {}) }],
  ['sales-order', '/#/sales/orders', async p => { await p.getByRole('button', { name: 'New sales order' }).click() }],
  ['delivery-note', '/#/sales/orders', async p => { await p.getByTestId('dn-new').click() }],
  ['credit-note', '/#/sales/returns', async p => { await p.getByTestId('srn-new').click(); await p.getByTestId('pick-without-btn').click() }],
  ['material-request', '/#/procurement/requests', async p => { await p.getByTestId('mr-new').click() }],
  ['rfq', '/#/procurement/rfqs', async p => { await p.getByTestId('rfq-new').click() }],
  ['purchase-order', '/#/procurement/orders', async p => { await p.getByRole('button', { name: 'New purchase order' }).click() }],
  ['goods-receipt', '/#/procurement/receipts', async p => { await p.getByTestId('grn-new').click(); await p.getByTestId('pick-without-btn').click() }],
  ['purchase-bill', '/#/finance/bills', async p => { await p.getByTestId('bill-new').click() }],
  ['debit-note', '/#/procurement/returns', async p => { await p.getByTestId('prn-new').click(); await p.getByTestId('pick-without-btn').click() }],
  ['transfer', '/#/inventory/transfers', async p => { await p.getByTestId('new-transfer').click() }],
  ['stock-request', '/#/inventory/transfers', async p => { await p.getByTestId('request-transfer').click() }],
  ['material-issue', '/#/inventory/entries', async p => { await p.getByTestId('ste-new-issue').click() }],
  ['material-receipt', '/#/inventory/entries', async p => { await p.getByTestId('ste-new-receipt').click() }],
  ['damage', '/#/inventory/damage', async p => { await p.getByTestId('dmg-new').click() }],
]
for (const [name, url, open] of DOCS) test(`owner, ${name}: the same list with warehouses and purchases`, async ({ page }) => {
  await signIn(page, 'layla'); await page.goto(url); await open(page)
  await find(page, PAD)
  await expect(page.getByTestId(`ss-avail-${PAD}`)).toHaveText('Avail 24')
  await expect(page.getByTestId(`ss-stores-${PAD}`)).toContainText('Dubai Main Warehouse 12')
  await expect(batches(page).getByTestId('ib-table')).toBeVisible()
  await tidy(page); await shot(page, `10-doc-${name}`)
  await page.keyboard.press('Enter'); await expect(list(page)).toHaveCount(0)
  await onDoc(page, PAD)
})

test('Finance sees the cost; Sales sees it until the owner hides it for Sales, then only the stock by warehouse; shown again, it is back', async ({ page }) => {
  await signIn(page, 'arjun'); await page.goto('/#/finance/bills'); await page.getByTestId('bill-new').click(); await find(page, PAD)
  await expect(batches(page).getByTestId('ib-table')).toBeVisible(); await shot(page, '20-finance-bill')
  await signIn(page, 'aisha'); await newInvoice(page); await find(page, PAD)
  await expect(batches(page).getByTestId('ib-table')).toBeVisible(); await tidy(page); await shot(page, '21-sales-cost-shown')
  const set = async (v: 'yes' | 'no') => {
    await signIn(page, 'layla'); await page.goto('/#/settings/users')
    await page.locator('.role-tabs').getByRole('tab', { name: /^Sales\b(?! M)/ }).first().click()
    const pick = page.getByTestId('role-item-cost-pick'); await expect(pick).toHaveValue(v === 'no' ? 'yes' : 'no')
    await pick.selectOption(v); await expect(page.getByTestId('role-unsaved')).toBeVisible()
    await page.getByTestId('role-item-cost').scrollIntoViewIfNeeded(); await shot(page, `22-owner-role-setting-${v}`)
    await page.getByTestId('role-unsaved').getByRole('button', { name: /^Save/ }).click()
    await expect(page.getByTestId('role-unsaved')).toHaveCount(0)
    await page.reload(); await page.locator('.role-tabs').getByRole('tab', { name: /^Sales\b(?! M)/ }).first().click(); await expect(page.getByTestId('role-item-cost-pick')).toHaveValue(v)
  }
  await set('no')
  await signIn(page, 'aisha'); await newInvoice(page)
  const asked = page.waitForResponse(r => r.url().includes('/api/item-batches'))
  await find(page, PAD)
  expect(await (await asked).text(), 'no cost is sent at all').not.toMatch(/112\.5|"average":"|Coralline/)
  await expect(batches(page).getByTestId('ib-stores')).toBeVisible(); await expect(batches(page).getByTestId('ib-table')).toHaveCount(0)
  await expect(page.getByTestId(`ss-avail-${PAD}`)).toBeVisible()
  await tidy(page); await shot(page, '23-sales-cost-hidden')
  await signIn(page, 'arjun'); await page.goto('/#/finance/bills'); await page.getByTestId('bill-new').click(); await find(page, PAD); await expect(batches(page).getByTestId('ib-table')).toBeVisible()
  await set('yes')
  await signIn(page, 'aisha'); await newInvoice(page); await find(page, PAD); await expect(batches(page).getByTestId('ib-table')).toBeVisible()
})

test('Warehouse (Sharjah only): their own branch\'s stock and purchases, not Dubai\'s', async ({ page }) => {
  await signIn(page, 'yousuf'); await page.goto('/#/inventory/transfers'); await page.getByTestId('request-transfer').click()
  await find(page, PAD)
  await expect(page.getByTestId(`ss-avail-${PAD}`)).toHaveText('Avail 12')
  await expect(page.getByTestId(`ss-stores-${PAD}`)).not.toContainText('Dubai')
  expect((await rows(page)).split(' ').reduce((s, r) => s + Number(r.split('@')[0]), 0)).toBe(12)
  await tidy(page); await shot(page, '30-warehouse-sharjah')
})

test('Find items: the purchases head the details beside the results, and sit under the row on a phone', async ({ page, browser }) => {
  await signIn(page, 'layla'); await newInvoice(page)
  await page.getByTestId('line-find-items').click()
  const p = page.getByTestId('item-picker')
  await p.getByTestId('ip-search').fill(PAD); await p.getByTestId(`ip-row-${PAD}`).hover()
  await expect(p.getByTestId('ip-detail').getByTestId('ib-table')).toBeVisible(); await shot(page, '40-find-items')
  const m = await phone(browser)
  await signIn(m, 'layla'); await newInvoice(m); await m.getByTestId('line-find-items').click()
  await m.getByTestId('ip-search').fill(PAD)
  await expect(m.getByTestId(`ip-row-${PAD}`).getByTestId('ib-table')).toBeVisible()
  expect(await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await shot(m, '41-find-items-phone'); await m.context().close()
})

test('phone: the purchases open under the highlighted item; ticking another moves them there; the items go on the document', async ({ browser }) => {
  const page = await phone(browser)
  await signIn(page, 'layla'); await newInvoice(page)
  await find(page, `brake ${n}`, PAD)
  await expect(page.getByTestId(`ss-stores-${PAD}`)).toContainText('Dubai Main Warehouse 12')
  expect(await rows(page)).not.toBe('')
  await expect(batches(page).getByTestId('ib-supplier-0')).toBeVisible()
  await tidy(page); await shot(page, '50-phone-dropdown')
  await page.getByTestId(`ss-tick-${DISC}`).tap()
  await expect(batches(page)).toHaveAttribute('data-sku', DISC); await expect.poll(() => rows(page)).toBe('7@150.00')
  await tidy(page); await shot(page, '51-phone-ticked')
  await page.getByTestId('ss-add-many').tap(); await expect(list(page)).toHaveCount(0)
  await onDoc(page, DISC)
  await page.goto('/#/procurement/orders'); await page.reload(); await page.getByRole('button', { name: 'New purchase order' }).click()
  await find(page, PAD); await tidy(page); await shot(page, '52-phone-purchase-order')
  await page.context().close()
})

test('Arabic: right to left on a desktop and a phone, with every new word translated', async ({ page, browser }) => {
  const m = await phone(browser)
  for (const [p, name] of [[page, '60-arabic-desktop'], [m, '61-arabic-phone']] as const) {
    await signIn(p, 'layla')
    await p.evaluate(() => localStorage.setItem('profix-lang', 'ar')); await p.reload()
    if (await p.locator('html').getAttribute('dir') !== 'rtl') await p.getByTestId('lang-toggle').first().click()
    await expect(p.locator('html')).toHaveAttribute('dir', 'rtl')
    await newInvoice(p); await p.getByTestId('line-add-item').last().click(); await p.getByTestId('select-search-input').fill(`brake ${n}`)
    await expect(batches(p).getByTestId('ib-table')).toBeVisible()
    await expect(p.getByTestId(`ss-avail-${PAD}`)).toHaveText(/^المتاح \D*24\D*$/)
    expect((await batches(p).innerText()).replaceAll(await supplier(p, 's2'), '').replaceAll(await supplier(p, 's3'), '').replace(/PART\d+|BILL-[\d-]+|AED|PCS|\b(Dec|Dubai|Main|Warehouse)\b/g, '')).not.toMatch(/[A-Za-z]{3,}/)
    await tidy(p); await shot(p, name)
  }
  await m.context().close()
})
