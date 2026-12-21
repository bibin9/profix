import { test, expect, type Page, type APIRequestContext } from '@playwright/test'

/* Universal item search and picker (BRD v1.2, BR-22 to BR-25, BR-64), each scenario from the first step to the last:
   - Sales: a 50+ line invoice across categories from one side panel: word search, filters in any order, pen variants,
     a new unrelated search clearing the filters but keeping the basket, a barcode scan, two pages of notebooks, keyboard
     ticking, quantities and units, the short-stock warning, review / remove before Add selected, then saved and checked
     on the server (lines, total).
   - Purchasing: an item with no stock can still be ordered; the purchase order is issued.
   - Stores: a transfer takes stock items only; rows pasted from Excel are checked first, the unmatched ones listed.
   - Quotation: the same picker on a quotation.
   The panel opens over the document: nothing typed on the document is lost. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-4)
const NB = `NB${n}`
const picker = (page: Page) => page.getByTestId('item-picker')
const search = async (page: Page, text: string) => {
  await picker(page).getByTestId('ip-search').fill(text)
  // the list on screen answers this text, and nothing is still loading
  await expect(picker(page).getByTestId('ip-list')).toHaveAttribute('data-answered', text)
  await expect(picker(page).getByTestId('ip-list')).not.toHaveAttribute('aria-busy', 'true')
}
const count = (page: Page) => picker(page).getByTestId('ip-selected-count')
/** Choose from a native select through the type-to-search list every dropdown has. */
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}
test.describe.configure({ mode: 'serial' })

const post = async (r: APIRequestContext, path: string, data: object) => {
  const x = await r.post('/api' + path, { data })
  expect(x.status(), `${path}: ${await x.text()}`).toBe(200)
  return x.json()
}

test('setup (owner): a stationery catalogue with stock, plus 50 notebooks across two pages', async ({ page }) => {
  await signIn(page, 'layla')
  const r = page.request
  const stat = (await post(r, '/item-categories', { name: `Stationery ${n}` })).id
  const pen = (await post(r, '/item-categories', { name: 'Pen', parentId: stat })).id
  const ball = (await post(r, '/item-categories', { name: 'Ball Pen', parentId: pen })).id
  const paper = (await post(r, '/item-categories', { name: 'Copy Paper', parentId: stat })).id
  const books = (await post(r, '/item-categories', { name: 'Notebooks', parentId: stat })).id
  await post(r, `/item-categories/${pen}/attributes`, { name: 'Ink colour', kind: 'list', options: ['Black', 'Blue', 'Green', 'Red'] })
  await post(r, `/item-categories/${ball}/attributes`, { name: 'Tip size', unit: 'mm', kind: 'number' })
  const stock = (qty: number) => ({ openingStock: { qty: String(qty), unitCost: '2', stores: [{ wh: 'WH-DXB-MAIN', qty: String(qty) }] } })
  const v = (c: string) => ({ values: { 'Ink colour': c }, sku: `FC${n}-${({ Black: 'BK', Blue: 'BL', Green: 'GR', Red: 'RE' } as Record<string, string>)[c]}`, name: `Ball Pen 0.7 Faber Castell 1423 ${c}`, ...(c === 'Blue' ? { barcode: `77${n}10` } : {}) })
  await post(r, '/item-templates', { sku: `FC${n}-FAM`, name: 'Faber Castell Ball Pen 1423', uom: 'PCS', cost: '3', price: '5', brand: 'Faber Castell', catId: ball, spec: { 'Tip size': '0.7', Model: '1423' },
    attributes: [{ name: 'Ink colour', values: ['Black', 'Blue', 'Green', 'Red'].map(value => ({ value })) }], variants: ['Black', 'Blue', 'Green', 'Red'].map(v) })
  for (const c of ['BL', 'BK', 'GR', 'RE']) await post(r, `/items/FC${n}-${c}/opening-stock`, { qty: '200', unitCost: '3', stores: [{ wh: 'WH-DXB-MAIN', qty: '200' }] })
  await post(r, '/items', { sku: `PIL${n}-BL`, name: 'Pilot Ball Pen 0.7 Blue', uom: 'PCS', brand: 'Pilot', catId: ball, spec: { 'Ink colour': 'Blue', 'Tip size': '0.7' }, salePrice: '4', stdCost: '2', ...stock(100) })
  await post(r, '/items', { sku: `A4${n}`, name: 'A4 Copy Paper 80 GSM', uom: 'PCS', brand: 'Double A', catId: paper, salePrice: '4', stdCost: '2', units: [{ uom: 'BOX', factor: 5, barcode: `88${n}05` }], ...stock(500) })
  await post(r, '/items', { sku: `HP${n}-85A`, name: 'HP 85A Black Toner', uom: 'PCS', brand: 'HP', barcode: `88${n}85`, salePrice: '210', stdCost: '2', ...stock(10) })
  await post(r, '/items', { sku: `DELI${n}`, name: 'Deli Stapler No. 10', uom: 'PCS', brand: 'Deli', salePrice: '12', stdCost: '2' })
  for (let i = 1; i <= 50; i++) await post(r, '/items', { sku: `${NB}-${String(i).padStart(2, '0')}`, name: `Notebook ${NB} A5 ${i % 2 ? 'Ruled' : 'Plain'} ${i}`, uom: 'PCS', brand: i % 3 ? 'Oxford' : 'Campap', catId: books, salePrice: '6', stdCost: '2', ...stock(i === 7 ? 2 : 30) })
  await post(r, '/items', { sku: `SVC${n}`, name: `Delivery service ${n}`, uom: 'PCS', kind: 'service', salePrice: '25', stdCost: '2' })
})

test('Sales: a 54-item basket across pens, paper, toner and two pages of notebooks becomes one invoice, saved on the server', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await choose(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
  await choose(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  await expect(page.getByTestId('line-find-items')).toBeVisible()
  await shot(page, 'ip-01-invoice-find-items-button')
  await page.getByTestId('line-find-items').click()
  await expect(picker(page)).toBeVisible()
  await expect(picker(page).getByTestId('ip-search')).toBeFocused()
  await shot(page, 'ip-02-picker-open')

  // words in any order: "ball pen" finds the four Faber Castell variants and the Pilot pen, never the family itself
  await search(page, 'ball pen 0.7')
  await expect(picker(page).getByTestId(`ip-row-FC${n}-BL`)).toBeVisible()
  await expect(picker(page).getByTestId(`ip-row-FC${n}-FAM`)).toHaveCount(0)
  await expect(picker(page).getByTestId('ip-facet-a:Ink colour')).toBeVisible()
  await expect(picker(page).getByTestId(`ip-stock-FC${n}-BL`)).toContainText('200 PCS in this store')
  await shot(page, 'ip-03-search-ball-pen-filters')
  // filters in any order: colour first, then brand
  await picker(page).getByTestId('ip-f-a:Ink colour-Blue').check()
  await expect(picker(page).getByTestId(`ip-row-FC${n}-BK`)).toHaveCount(0)
  await expect(picker(page).getByTestId(`ip-row-PIL${n}-BL`)).toBeVisible()
  await picker(page).getByTestId('ip-f-brand-Faber Castell').check()
  await expect(picker(page).getByTestId(`ip-row-PIL${n}-BL`)).toHaveCount(0)
  await expect(picker(page).getByTestId('ip-chips')).toContainText('Ink colour: Blue')
  await shot(page, 'ip-04-filters-colour-then-brand')
  await picker(page).getByTestId(`ip-tick-FC${n}-BL`).check()
  await picker(page).getByTestId(`ip-qty-FC${n}-BL`).fill('10')
  // widen again: the other variants, Black by keyboard (arrow down, space, plus)
  await picker(page).getByTestId('ip-clear-filters').click()
  await search(page, 'faber castell 1423 black')
  await picker(page).getByTestId('ip-search').press('ArrowDown')
  await page.keyboard.press(' ')
  await page.keyboard.press('+')
  await expect(picker(page).getByTestId(`ip-qty-FC${n}-BK`)).toHaveValue('2')
  await expect(count(page)).toHaveText('2')

  // an unrelated search: the brand filter from the pens is gone, the basket stays
  await search(page, 'faber')
  await picker(page).getByTestId('ip-f-a:Ink colour-Green').check()
  await search(page, 'copy paper')
  await expect(picker(page).getByTestId('ip-chips')).toHaveCount(0)
  await expect(count(page)).toHaveText('2')
  await picker(page).getByTestId(`ip-tick-A4${n}`).check()
  await picker(page).getByTestId(`ip-uom-A4${n}`).selectOption('BOX')
  await picker(page).getByTestId(`ip-qty-A4${n}`).fill('4')
  await shot(page, 'ip-05-new-search-basket-kept-paper-in-boxes')

  // a scanner in the search box: the toner's barcode and Enter puts it straight in the basket
  await picker(page).getByTestId('ip-search').fill(`88${n}85`)
  await picker(page).getByTestId('ip-search').press('Enter')
  await expect(count(page)).toHaveText('4')
  await expect(picker(page).getByTestId('ip-search')).toHaveValue('')

  // 50 notebooks over two pages: every one ticked, the basket keeps page one while on page two
  await search(page, `notebook ${NB}`)
  await expect(picker(page).getByTestId('ip-count')).toContainText('1–25 of 50')
  for (const box of await picker(page).locator('[data-testid^="ip-tick-NB"]').all()) await box.check()
  await expect(count(page)).toHaveText('29')
  await picker(page).getByTestId('ip-next').click()
  await expect(picker(page).getByTestId('ip-count')).toContainText('26–50 of 50')
  for (const box of await picker(page).locator('[data-testid^="ip-tick-NB"]').all()) await box.check()
  await expect(count(page)).toHaveText('54')
  await shot(page, 'ip-06-two-pages-54-selected')

  // review: notebook 7 has 2 in stock, so 5 shows short (sales warn); back to 2. Remove one notebook.
  await picker(page).getByTestId('ip-review').click()
  await picker(page).getByTestId(`ip-bqty-${NB}-07`).fill('5')
  await expect(picker(page).getByTestId(`ip-bshort-${NB}-07`)).toContainText('Short')
  await shot(page, 'ip-07-review-short-stock-warning')
  await picker(page).getByTestId(`ip-bqty-${NB}-07`).fill('2')
  await expect(picker(page).getByTestId(`ip-bshort-${NB}-07`)).toHaveCount(0)
  await picker(page).getByTestId(`ip-bremove-${NB}-50`).click()
  await expect(count(page)).toHaveText('53')
  await expect(picker(page).getByTestId('ip-add-selected')).toHaveText(/Add selected \(53\)/)
  await shot(page, 'ip-08-review-before-add')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(picker(page)).toHaveCount(0)

  // the invoice is still there with its customer, and has the 53 lines in their units
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Desert Rose Interiors')
  await expect(page.locator('.drawer').last().locator('.line-table tbody tr')).toHaveCount(53)
  await expect(page.getByTestId(`qty-FC${n}-BL`)).toHaveValue('10')
  await expect(page.getByTestId(`uom-A4${n}`)).toHaveValue('BOX')
  await expect(page.getByTestId(`qty-A4${n}`)).toHaveValue('4')
  await expect(page.getByTestId(`qty-${NB}-07`)).toHaveValue('2')
  // the old ways in still work beside it: the Add item list adds the stapler... and Find items again adds to a line
  await page.getByTestId('line-find-items').click()
  await search(page, `HP ${n}`)
  await picker(page).getByTestId(`ip-tick-HP${n}-85A`).check()
  await expect(picker(page).getByTestId(`ip-row-HP${n}-85A`)).toContainText('1 PCS already on this document')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(page.getByTestId(`qty-HP${n}-85A`)).toHaveValue('2')
  await expect(page.locator('.drawer').last().locator('.line-table tbody tr')).toHaveCount(53)
  await page.getByTestId(`qty-${NB}-01`).scrollIntoViewIfNeeded()
  await shot(page, 'ip-09-invoice-53-lines')

  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  const no = (await toast(page).textContent())!.match(/INV-\d{4}-\d{5}/)![0]
  const list = await (await page.request.get('/api/sales-invoices')).json() as { id: string; docNo: string }[]
  const inv = await (await page.request.get(`/api/sales-invoices/${list.find(i => i.docNo === no)!.id}`)).json() as { lines: { sku: string; qty: string; price: string }[]; total: string }
  expect(inv.lines.length).toBe(53)
  const line = (s: string) => inv.lines.find(l => l.sku === s)!
  expect(Number(line(`FC${n}-BL`).qty)).toBe(10)
  expect(Number(line(`A4${n}`).qty)).toBe(20) // 4 boxes of 5
  expect(Number(line(`HP${n}-85A`).qty)).toBe(2)
  // pens 10 + 2 at 5, paper 20 PCS at 4, toner 2 at 210, notebooks 48 at 6 and notebook 7 two at 6; plus 5% VAT
  const net = 10 * 5 + 2 * 5 + 20 * 4 + 2 * 210 + 48 * 6 + 2 * 6
  expect(Number(inv.total)).toBeCloseTo(net * 1.05, 2)
  await shot(page, 'ip-10-invoice-saved')
})

test('Purchasing: an item with no stock is offered and ordered; the purchase order is issued', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await choose(page, dr.getByRole('combobox').first(), 'coral', 'Coralline Cable Industries FZE')
  await page.getByTestId('line-find-items').click()
  await expect(picker(page)).toContainText('Purchase: items out of stock can still be ordered')
  await search(page, `stapler deli`)
  await expect(picker(page).getByTestId(`ip-row-DELI${n}`)).toContainText('0 PCS in stock')
  await expect(picker(page).getByTestId(`ip-row-DELI${n}`)).toContainText('Out of stock: can be ordered')
  await picker(page).getByTestId(`ip-tick-DELI${n}`).check()
  await picker(page).getByTestId(`ip-qty-DELI${n}`).fill('30')
  await shot(page, 'ip-11-po-out-of-stock-can-order')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(dr.getByTestId(`qty-DELI${n}`)).toHaveValue('30')
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  const confirm = page.getByTestId('buy-confirm-issue')
  if (await confirm.isVisible().catch(() => false)) await confirm.click()
  await expect(toast(page)).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  await shot(page, 'ip-12-po-issued')
})

test('Stores (Sharjah): a transfer takes stock items only; pasted Excel rows are checked, unmatched rows listed', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await page.getByTestId('line-find-items').click()
  await expect(picker(page)).toContainText('Stock items only')
  await search(page, `delivery service ${n}`)
  await expect(picker(page).getByTestId('ip-count')).toContainText('No items match')
  await picker(page).getByTestId('ip-mode-paste').click()
  await picker(page).getByTestId('ip-paste-text').fill(['Code\tQty\tUnit', 'LED-12\t2', `SVC${n}\t1`, 'no such thing\t3', `A4${n}\t1\tCTN`, `notebook ${NB} plain\t1`].join('\n'))
  await picker(page).getByTestId('ip-paste-check').click()
  await expect(picker(page).getByTestId('ip-pr-1')).toContainText('Matched')
  await expect(picker(page).getByTestId('ip-pr-2')).toContainText('Not allowed here')
  await expect(picker(page).getByTestId('ip-pr-3')).toContainText('Not found')
  await expect(picker(page).getByTestId('ip-pr-4')).toContainText('Unknown unit')
  await expect(picker(page).getByTestId('ip-pr-5')).toContainText('Several match')
  await picker(page).getByTestId('ip-pr-choose-5').selectOption(`${NB}-10`)
  await expect(picker(page).getByTestId('ip-pr-5')).toContainText('Matched')
  await shot(page, 'ip-13-paste-preview-unmatched-rows')
  await picker(page).getByTestId('ip-paste-take').click()
  await expect(count(page)).toHaveText('2')
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('2')
  await expect(page.getByTestId(`qty-${NB}-10`)).toHaveValue('1')
  await shot(page, 'ip-14-transfer-lines-from-paste')
})

test('Quotation: the same picker on a direct quote; Esc closes the picker, never the quotation', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-mode-direct').click()
  await page.getByTestId('line-find-items').click()
  await search(page, '0.7 blue')
  await picker(page).getByTestId(`ip-tick-PIL${n}-BL`).check()
  await page.keyboard.press('Escape')
  await expect(picker(page)).toHaveCount(0)
  await expect(page.locator('.drawer')).toHaveCount(1)
  // the basket waits while the quotation is still open: reopened, the Pilot pen is still ticked
  await page.getByTestId('line-find-items').click()
  await expect(count(page)).toHaveText('1')
  await search(page, '0.7 blue')
  await expect(picker(page).getByTestId(`ip-tick-PIL${n}-BL`)).toBeChecked()
  await picker(page).getByTestId(`ip-tick-FC${n}-BL`).check()
  await picker(page).getByTestId('ip-add-selected').click()
  await expect(page.getByTestId(`qty-PIL${n}-BL`)).toHaveValue('1')
  await expect(page.getByTestId(`qty-FC${n}-BL`)).toHaveValue('1')
  await shot(page, 'ip-15-quotation-lines')
})

test('Find items shows who each item was bought from and the prices paid; sales staff never see purchase prices', async ({ page }) => {
  await signIn(page, 'layla')
  const r = page.request
  // the stapler: bought on two bills from Coralline (12 then 11.50), and ordered from another supplier at 10.75, not billed yet
  await post(r, '/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `SP${n}-1`, wh: 'WH-DXB-MAIN', lines: [{ sku: `DELI${n}`, qty: 10, unitPrice: '12' }] })
  await post(r, '/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `SP${n}-2`, wh: 'WH-DXB-MAIN', lines: [{ sku: `DELI${n}`, qty: 10, unitPrice: '11.5' }] })
  const po = await post(r, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: `DELI${n}`, qty: 20, unitPrice: '10.75' }] })
  await post(r, `/purchase-orders/${po.id}/confirm`, {})
  const nameOf = async (id: string) => ((await (await r.get(`/api/suppliers/${id}`)).json()) as { name: string }).name
  const s1 = await nameOf('s1'), s3 = await nameOf('s3')

  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('line-find-items').click()
  await search(page, 'deli stapler')
  const box = picker(page).getByTestId(`ip-sup-DELI${n}`)
  await expect(box).toContainText(`Last bought from ${s3}`)
  await expect(box).toContainText('10.75 / PCS')
  await picker(page).getByTestId(`ip-sup-more-DELI${n}`).click()
  const tbl = picker(page).getByTestId(`ip-sup-table-DELI${n}`)
  // three suppliers: the order raised in the purchasing scenario above, the two bills from s1 and the order from s3; cheapest first
  await expect(tbl.locator('tbody tr')).toHaveCount(3)
  await expect(tbl.locator('tbody tr').first()).toContainText('Lowest')
  const row = (name: string) => tbl.locator('tbody tr', { hasText: name })
  await expect(row(s1)).toContainText('11.50')
  await expect(row(s1).locator('td').last()).toContainText('11.50')
  await expect(row(s1).getByTestId('ip-sup-times')).toHaveText('bought 2 times')
  await expect(row(s3)).toContainText('10.75')
  await shot(page, 'ip-17-po-suppliers-and-prices')
  // an item never bought says so on a purchase
  await search(page, `HP ${n}`)
  await expect(picker(page).getByTestId(`ip-sup-HP${n}-85A`)).toContainText('Not bought before')

  // sales: the same search on an invoice shows no supplier or purchase price, and the server refuses them
  await page.context().clearCookies()
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('line-find-items').click()
  await search(page, 'deli stapler')
  await expect(picker(page).getByTestId(`ip-row-DELI${n}`)).toBeVisible()
  await expect(picker(page).getByTestId(`ip-sup-DELI${n}`)).toHaveCount(0)
  expect((await page.request.get(`/api/item-search/suppliers?skus=DELI${n}`)).status()).toBe(403)
  await shot(page, 'ip-18-sales-no-purchase-prices')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('the picker fills the phone screen, filters above the results, and adds to the order', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/sales/orders')
    await page.getByRole('button', { name: 'New sales order' }).click()
    await page.getByTestId('line-find-items').click()
    await search(page, 'ball pen 0.7')
    await expect(picker(page).getByTestId('ip-filters')).toBeVisible()
    await picker(page).getByTestId(`ip-tick-PIL${n}-BL`).check()
    await shot(page, 'ip-16-phone-picker')
    await picker(page).getByTestId('ip-add-selected').click()
    await expect(page.getByTestId(`qty-PIL${n}-BL`)).toHaveValue('1')
  })
})
