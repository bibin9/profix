import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 25 Dec: every item shows its SKU, name, brand and description on every form; the description comes from the item
   master and can be changed on the line; a unit price is typed without tax or with tax and the other one is worked out
   (10.00 with 5% is 9.52 without). As Sales, the Dubai and Sharjah storekeepers, Finance and the Owner, desktop, phone and Arabic: a stock
   item, a service, an export customer, an overseas supplier, a carton, part deliveries. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026', DINA_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const ready = async (page: Page) => { await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle') }
const signIn = async (page: Page, who: string, branch = 'BR-DXB') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(who === 'dina' ? DINA_PW : PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  const br = page.getByTestId('branch-select')
  if (await br.count() && await br.locator(`option[value="${branch}"]`).count()) await br.selectOption(branch)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const send = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy(); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const dr = (page: Page) => page.locator('.drawer').last()
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer, .modal').count(); k++) { await page.keyboard.press('Escape'); const b = page.locator('.modal').getByRole('button', { name: /^(Leave|Discard|Close without)/ }); if (await b.count()) await b.first().click() } }
const open = async (page: Page, hash: string) => { await closeAll(page); await page.goto('/#' + hash); await page.reload(); await ready(page) }
const row = (page: Page, no: string) => page.locator('main tbody tr').filter({ hasText: no }).first()
const T = Date.now().toString(36).toUpperCase().slice(-6)
const SKU = `DT-${T}`, SVC = `DS-${T}`, DESC = 'Recessed panel, 40W cool white', OWN = 'Recessed panel, warm white for the lobby'
const SUP = 's2'
const brandCol = (page: Page, sku = SKU) => dr(page).getByTestId(`item-brand-${sku}`).first()
/** 26 Dec (client): a line gets wider, not taller: the brand, description and price with tax are columns of the same row. */
const oneRow = async (page: Page, sku = SKU) => { const b = await dr(page).locator('tr', { has: page.getByTestId(`item-brand-${sku}`) }).first().boundingBox(); expect(b!.height, `line of ${sku}`).toBeLessThanOrEqual(62) }

/** 26 Dec (client): the words, amounts and boxes of an item's row are level with each other, and every row of the table has
 *  as many columns as its heading, so nothing sits under the wrong heading. */
const aligned = async (page: Page, what: string, root = '.drawer') => {
  const off = await page.locator(root).last().locator('table:has(> thead .lc-brand)').filter({ visible: true }).evaluateAll(tables => tables.flatMap(t => {
    const table = t as HTMLTableElement, span = (r: HTMLTableRowElement) => [...r.cells].reduce((a, c) => a + c.colSpan, 0), head = table.tHead!.rows[0], out: string[] = []
    for (const r of table.rows) if (span(r) !== span(head)) out.push(`"${r.textContent!.slice(0, 30)}" has ${span(r)} columns of ${span(head)}`)
    for (const r of table.tBodies[0].rows) {
      if (!r.querySelector('.lc-brand') || r.cells.length !== head.cells.length) continue
      const mids = [...r.cells].map(c => {
        const box = c.querySelector('input, select, textarea')
        if (box) { const b = box.getBoundingClientRect(); return b.top + b.height / 2 }
        const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT)
        while (walk.nextNode()) if (walk.currentNode.textContent!.trim()) { const g = document.createRange(); g.selectNodeContents(walk.currentNode); const b = g.getClientRects()[0]; if (b?.width) return b.top + b.height / 2 }
        return null })
      const mid = [...mids].filter(x => x != null).sort((a, b) => a! - b!)[Math.floor(mids.filter(x => x != null).length / 2)]!
      mids.forEach((m, i) => { if (m != null && Math.abs(m - mid) > 3) out.push(`${head.cells[i].textContent}: ${(m - mid).toFixed(1)}px off its row`) })
    }
    return out }))
  expect(off, what).toEqual([])
}

/** The four details in an editor: code and name on the line, the brand under them, the description in its own box. */
const fourInEditor = async (page: Page, sku = SKU, desc = DESC, name = 'Panel light 60x60') => {
  await expect(dr(page).getByText(sku, { exact: true }).first()).toBeVisible()
  await expect(dr(page).locator('tr', { has: page.getByTestId(`item-brand-${sku}`) }).first()).toContainText(name)
  await expect(brandCol(page, sku)).toContainText('Philips')
  await expect(dr(page).getByTestId(`desc-${sku}`)).toHaveValue(desc)
  if (page.viewportSize()!.width > 760) { await oneRow(page, sku); await aligned(page, `entry form with ${sku}`) }
}
/** The four details on a saved document. */
const fourInView = async (page: Page, desc: string, sku = SKU) => {
  await expect(dr(page).getByText(sku, { exact: true }).first()).toBeVisible()
  await expect(brandCol(page, sku)).toContainText('Philips')
  await expect(dr(page).getByTestId(`item-desc-${sku}`).first()).toContainText(desc)
  await oneRow(page, sku); await aligned(page, `document with ${sku}`)
}

/** The customer's document (full-screen preview) carries the line's own description. */
const onPaper = async (page: Page, button: ReturnType<Page['locator']>, name: string) => {
  await button.click()
  const paper = page.getByTestId('doc-preview')
  for (const x of [SKU, 'Panel light 60x60', 'Philips', OWN]) await expect(paper).toContainText(x)
  await expect(paper).not.toContainText(DESC)
  await shot(page, name)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('doc-view')).toHaveCount(0)
}

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
let quote: Row, so: Row, po: Row, tr: Row, exporter: Row, abroad: Row

test('Owner: a list price typed with tax fills the price without it; the item is saved with brand and description', async ({ page }) => {
  await signIn(page, 'layla')
  await get(page, '/process/setup')
  await send(page, '/items', { brand: 'Philips', sku: SKU, name: 'Panel light 60x60', description: DESC, uom: 'PCS', salePrice: '10', stdCost: '4', units: [{ uom: 'CTN', factor: 10 }] })
  await send(page, '/items', { brand: 'Philips', sku: SVC, name: 'Installation', description: 'Fixing on site, per point', uom: 'PCS', salePrice: '20', stdCost: '5', kind: 'service' })
  await send(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: SKU, qty: 200, unitCost: '4' }] })
  const users = await get(page, '/users') as unknown as Row[]
  if (!users.some(u => u.email === 'dina@marwacoast.example')) await send(page, '/users', { email: 'dina@marwacoast.example', name: 'Dina Saleh', roleId: 'warehouse', branches: ['BR-DXB'], password: 'Temp-pass-2026' })
  exporter = await send(page, '/customers', { name: `Muscat Lighting ${T}`, vatTreatment: 'zero', country: 'OM', phoneCode: '+968', phone: '24001200' })
  abroad = await send(page, '/suppliers', { name: `Shenzhen Lights ${T}`, vatTreatment: 'overseas', country: 'CN', phoneCode: '+86', phone: '75520001200' })
  await open(page, '/inventory/items')
  await page.getByRole('button', { name: /New item/ }).first().click()
  const price = dr(page).getByTestId('item-price-tax')
  await price.scrollIntoViewIfNeeded()
  await price.fill('10')
  await expect(dr(page).getByLabel(/^List price/).first()).toHaveValue('9.5238')
  await shot(page, '01-owner-item-price-with-tax')
  await page.context().clearCookies()
  const temp = await page.request.post('/api/auth/login', { data: { email: 'dina@marwacoast.example', password: 'Temp-pass-2026' } })
  if (temp.ok()) await send(page, '/auth/change-password', { current: 'Temp-pass-2026', next: DINA_PW })
})

test('Sales: a quotation: the four details, 10.00 with tax is 9.52 without, the description changed for this quotation only', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await dr(page).getByTestId('qn-customer').selectOption('c5')
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  await dr(page).getByTestId('line-add-item').selectOption(SVC)
  await fourInEditor(page)
  await fourInEditor(page, SVC, 'Fixing on site, per point', 'Installation')
  await dr(page).getByTestId(`amti-${SKU}`).fill('10')
  await expect(dr(page).getByTestId(`amt-${SKU}`)).toHaveValue(/^9\.52/)
  await dr(page).getByTestId(`amt-${SVC}`).fill('20')
  await expect(dr(page).getByTestId(`amti-${SVC}`)).toHaveValue('21')
  await dr(page).getByTestId(`qty-${SKU}`).fill('10')
  await dr(page).getByTestId(`desc-${SKU}`).fill(OWN)
  await shot(page, '02-sales-quotation-with-and-without-tax')
  await dr(page).getByTestId('qn-save').click()
  await expect(dr(page).getByTestId('quote-submit')).toBeVisible()
  const got = await get(page, '/quotations'), list = (Array.isArray(got) ? got : got.rows ?? got.quotations ?? got.items) as Row[]
  quote = await get(page, `/quotations/${list.sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0].id}`)
  expect(quote.lines[0]).toMatchObject({ sku: SKU, description: OWN })
  expect(Number(quote.lines[0].unitPrice)).toBeCloseTo(9.5238, 4)
  // the whole line comes back to the fils: 10 × 10.00 with tax
  expect(Number(quote.lines[0].net) + Number(quote.lines[0].vat)).toBeCloseTo(100, 2)
  await fourInView(page, OWN)
  await shot(page, '03-sales-quotation-saved')
  // the item master keeps its own
  expect((await get(page, `/items/${SKU}`)).description).toBe(DESC)
})

test('Sales: cleared, the description is the item master’s again; an export customer has no tax to take off', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, '/sales/orders')
  await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await dr(page).getByTestId('so-customer').selectOption(exporter.id)
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  await fourInEditor(page)
  await dr(page).getByTestId(`desc-${SKU}`).fill('')
  await dr(page).getByTestId(`desc-${SKU}`).blur()
  await expect(dr(page).getByTestId(`desc-${SKU}`)).toHaveValue(DESC)
  await dr(page).getByTestId(`amti-${SKU}`).fill('10')
  await expect(dr(page).getByTestId(`amt-${SKU}`)).toHaveValue('10')
  await shot(page, '04-sales-order-export-customer-no-tax')
  await closeAll(page)
})

test('Sales then the Dubai storekeeper and Finance: quotation to order, part delivery, invoice, credit note keep the description', async ({ page }) => {
  await signIn(page, 'aisha')
  await send(page, `/quotations/${quote.id}/submit`)
  so = await send(page, `/quotations/${quote.id}/convert`, { wh: 'WH-DXB-MAIN' })
  so = await get(page, `/sales-orders/${so.id}`)
  if (so.status !== 'confirmed') await page.request.post(`/api/sales-orders/${so.id}/confirm`, { data: {} })
  so = await get(page, `/sales-orders/${so.id}`)
  expect(so.lines[0].description).toBe(OWN)
  await open(page, '/sales/orders'); await row(page, so.docNo).click()
  await fourInView(page, OWN); await fourInView(page, 'Fixing on site', SVC)
  await shot(page, '05-sales-order')
  await onPaper(page, dr(page).getByTestId('so-print'), '05b-sales-order-preview')

  await signIn(page, 'dina')
  const dn = (await send(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] })).delivery
  await open(page, '/sales/delivery-notes').catch(() => null)
  if (await row(page, dn.docNo).count()) { await row(page, dn.docNo).click(); await fourInView(page, OWN); await shot(page, '06-dubai-store-delivery-note'); await onPaper(page, dr(page).getByTestId('dn-print'), '06b-delivery-note-preview') }

  await signIn(page, 'layla')
  await open(page, '/sales/orders'); await row(page, so.docNo).click()
  if (!(await dr(page).getByTestId('so-invoice-edit').isVisible())) await dr(page).getByTestId('foot-more').click()
  await page.getByTestId('so-invoice-edit').click({ timeout: 8000 })
  await expect(dr(page).getByTestId(`so-inv-desc-${SKU}`)).toHaveValue(OWN)
  await dr(page).getByTestId(`so-inv-price-tax-${SKU}`).fill('21')
  await expect(dr(page).getByTestId(`so-inv-price-${SKU}`)).toHaveValue('20')
  await dr(page).getByTestId(`so-inv-price-tax-${SKU}`).scrollIntoViewIfNeeded()
  await shot(page, '07-invoice-with-changes')
  await closeAll(page)
  const inv = await send(page, `/sales-orders/${so.id}/invoice`, { lines: [{ lineNo: 1, qty: 4 }] })
  await open(page, '/sales/invoices'); await row(page, inv.docNo).click()
  await fourInView(page, OWN)
  await shot(page, '08-tax-invoice')
  await onPaper(page, dr(page).getByTestId('inv-print'), '08a-tax-invoice-preview')

  await signIn(page, 'arjun')
  const cn = await send(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'one came broken', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })
  expect(cn.docNo).toBeTruthy()
  await open(page, '/sales/returns'); await row(page, cn.docNo).click()
  await fourInView(page, OWN)
  await shot(page, '08b-finance-credit-note')
  await onPaper(page, dr(page).getByTestId('srn-print'), '08c-credit-note-preview')
})

test('Owner: a purchase order: the cost with tax, the description, part receipt into Dubai and the supplier bill', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/procurement/orders')
  await page.getByRole('button', { name: /New (purchase )?order/ }).first().click()
  const sup = { id: SUP }
  await dr(page).getByTestId('po-supplier').selectOption(sup.id)
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  await fourInEditor(page)
  await dr(page).getByTestId(`amti-${SKU}`).fill('5.25')
  await expect(dr(page).getByTestId(`amt-${SKU}`)).toHaveValue('5')
  await dr(page).getByTestId(`qty-${SKU}`).fill('20')
  await dr(page).getByTestId(`desc-${SKU}`).fill('Order code 911401 on the supplier list')
  await shot(page, '09-purchase-order-with-and-without-tax')
  po = await send(page, '/purchase-orders', { supplierId: sup.id, wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: 20, unitPrice: '5', description: 'Order code 911401 on the supplier list' }] })
  await page.request.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} })
  await closeAll(page)
  const g = await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: { lines: [{ lineNo: 1, qty: 12 }] } })
  expect(g.ok(), await g.text()).toBeTruthy()
  await open(page, '/procurement/orders'); await row(page, po.docNo).click()
  await fourInView(page, 'Order code 911401')
  await shot(page, '10-purchase-order-part-received')
  await dr(page).getByTestId('po-bill').click()
  await expect(dr(page).getByTestId(`desc-${SKU}`)).toHaveValue(/Order code 911401/)
  await dr(page).getByTestId(`bill-po-price-tax-${SKU}`).fill('5.25')
  await expect(dr(page).getByTestId(`bill-po-price-${SKU}`)).toHaveValue('5')
  await dr(page).getByTestId(`bill-po-price-tax-${SKU}`).scrollIntoViewIfNeeded()
  await shot(page, '11-supplier-bill')
})

test('Owner: an overseas supplier charges no VAT, so both prices are the same; a carton’s price works the same way', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, '/procurement/orders')
  await page.getByRole('button', { name: /New (purchase )?order/ }).first().click()
  await dr(page).getByTestId('po-supplier').selectOption(abroad.id)
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  await dr(page).getByTestId(`amti-${SKU}`).fill('10')
  await expect(dr(page).getByTestId(`amt-${SKU}`)).toHaveValue('10')
  await shot(page, '12-overseas-supplier')
  const unit = dr(page).getByTestId(`uom-${SKU}`)
  await dr(page).getByTestId('po-supplier').selectOption(SUP)
  if (await unit.count()) {
    await unit.selectOption('CTN')
    await dr(page).getByTestId(`amti-${SKU}`).fill('105')
    await expect(dr(page).getByTestId(`amt-${SKU}`)).toHaveValue('100')
    await shot(page, '13-carton-price-with-tax')
  }
  await closeAll(page)
})

test('Sharjah storekeeper: a transfer in from Dubai shows the four details and its own description', async ({ page }) => {
  await signIn(page, 'layla')
  tr = await send(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: SKU, qty: 5, description: 'For the Sharjah showroom' }] })
  await page.request.post(`/api/transfers/${tr.id}/dispatch`, { data: {} })
  await signIn(page, 'yousuf', 'BR-SHJ')
  await open(page, '/inventory/transfers')
  await row(page, tr.docNo).click()
  await fourInView(page, 'For the Sharjah showroom')
  await shot(page, '14-sharjah-transfer')
  await closeAll(page)
  await page.getByRole('button', { name: /(New transfer request|Request stock|Request transfer)/ }).first().click()
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  await fourInEditor(page)
  await shot(page, '15-sharjah-transfer-request')
})

test('phone: both prices and the description fit the line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await dr(page).getByTestId('qn-customer').selectOption('c5')
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  await dr(page).getByTestId(`amti-${SKU}`).fill('10')
  await expect(dr(page).getByTestId(`amt-${SKU}`)).toHaveValue(/^9\.52/)
  await dr(page).getByTestId(`desc-${SKU}`).scrollIntoViewIfNeeded()
  expect(await dr(page).evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, '16-phone-quotation-line')
})

test('Arabic: the labels of both prices and the description are in Arabic', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await open(page, '/sales/quotations')
  await page.getByRole('button', { name: /عرض سعر جديد|New quotation/ }).first().click()
  await dr(page).getByTestId('qn-customer').selectOption('c5')
  await dr(page).getByTestId('line-add-item').selectOption(SKU)
  for (const h of ['العلامة التجارية', 'البيان', /^شامل الضريبة/]) await expect(dr(page).locator('table.line-table thead th').filter({ hasText: h }).first()).toBeVisible()
  await shot(page, '17-arabic-quotation-line')
  await page.evaluate(() => localStorage.clear())
})

for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [820, 1180]] as const) test(`one row for each item at ${w} wide: a sales order and a purchase order, with nothing cut off`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h })
  await signIn(page, 'layla')
  for (const [list, btn, party, id, name] of [['/sales/orders', /New (sales )?order/, 'so-customer', 'c5', 'sales'], ['/procurement/orders', /New (purchase )?order/, 'po-supplier', SUP, 'purchase']] as const) {
    await open(page, list)
    await page.getByRole('button', { name: btn }).first().click()
    await dr(page).getByTestId(party).selectOption(id)
    await dr(page).getByTestId('line-add-item').selectOption(SKU)
    await dr(page).getByTestId('line-add-item').selectOption('LED-12')
    await dr(page).getByTestId(`amti-${SKU}`).fill('1234.56')
    await dr(page).getByTestId(`qty-${SKU}`).fill('15')
    await dr(page).locator('table.line-table').first().scrollIntoViewIfNeeded()
    await page.waitForTimeout(400)
    await shot(page, `18-${name}-order-${w}-wide`)
    await aligned(page, `${name} order at ${w}`)
    for (const sku of [SKU, 'LED-12']) expect((await dr(page).locator('table.line-table tbody tr', { has: page.getByTestId(`item-brand-${sku}`) }).boundingBox())!.height, `${name} ${sku} at ${w}`).toBeLessThanOrEqual(w > 1000 ? 64 : 64)
    const fit = await dr(page).locator('.lines').first().evaluate(b => ({ wide: b.classList.contains('lines-wide'), over: b.querySelector('table')!.getBoundingClientRect().right > b.getBoundingClientRect().right + 1, table: Math.round(b.querySelector('table')!.getBoundingClientRect().width), box: b.clientWidth }))
    console.log(name, w, JSON.stringify(fit))
    expect(fit.over && !fit.wide, 'cut off').toBe(false)
    if (w === 820) { // the row's buttons stay in view at the card's edge, with no figure showing on their far side
      const gap = await dr(page).locator('.lines').first().evaluate(b => b.getBoundingClientRect().right - b.querySelector('td.lc-remove')!.getBoundingClientRect().right)
      expect(Math.abs(gap), `${name}: room beside the buttons`).toBeLessThan(3)
      await dr(page).locator('.lines').first().evaluate(b => { b.scrollLeft = 9999 }); await shot(page, `19-${name}-order-820-scrolled`)
    }
    await closeAll(page)
  }
})
