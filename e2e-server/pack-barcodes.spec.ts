import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, KEEPER, KPW, kept, list, makeKeeper, onHand, post, shot, signIn, submit, toast, uniq } from './acceptance-helpers'

/* 27 Dec (client: "carton will have one barcode, box will have one barcode, pieces will have different barcode"; "scan or type, both"):
   every pack's barcode is scanned or typed, then Enter. Different packs of one item stay apart on the line at their own prices. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), SKU = `SOAP-${n}`, PC = `${n}001`, BX = `${n}012`, CT = `CTN-${n}A`, DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ'
let soNo = ''
const PHONE = { width: 390, height: 844 }
/** quick keys as a scanner gives them, or slow ones as a person types; both end with Enter */
const enter = async (page: Page, code: string, delay = 5) => { await page.getByTestId('line-add-item').last().focus(); await page.keyboard.type(code, { delay }); if (delay > 50) await expect(page.getByTestId('select-search').getByRole('option').filter({ hasText: SKU }).first()).toBeVisible(); await page.keyboard.press('Enter'); await expect(page.getByTestId('select-search')).toHaveCount(0) }
const mix = (page: Page) => page.getByTestId(`qty-mix-${SKU}`)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
const newDoc = async (page: Page, url: string) => { await go(page, url); await page.getByRole('button', { name: /^New |^Create/ }).first().click(); await expect(page.getByTestId('line-add-item').last()).toBeVisible() }

test.beforeAll(async ({ browser }) => { await makeKeeper(browser) })

test('Owner: the items file brings a box and a carton with their barcodes and prices; a barcode in use is refused', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/import'); await page.getByTestId('imp-kind-items').click()
  await page.getByTestId('imp-file').setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(
    `SKU,Item name,Brand,Barcode,Unit,Standard cost,List price,Opening qty,Opening location,Opening rate,Pack 1 unit,Pack 1 holds,Pack 1 barcode,Pack 1 price,Pack 2 unit,Pack 2 holds,Pack 2 barcode,Pack 2 price\n`
    + `${SKU},Hand soap ${n},Generic,${PC},PCS,3,5,1000,Dubai Main Warehouse,3,BOX,12,${BX},55,CTN,144,${CT},600\nBAD-${n},Copy of the box,Generic,,PCS,3,5,,,,BOX,12,${BX},,,,,\n`) })
  await expect(page.getByTestId('imp-counts')).toBeVisible(); await expect(page.locator('body')).toContainText(`Barcode ${BX} appears twice in the file`); await shot(page, '01-owner-import-checked')
  await page.getByTestId('imp-run').click(); await expect(page.getByTestId('imp-done')).toBeVisible()
  const it = await get(page, `/items/${SKU}`)
  expect(it.units.map((u: { uom: string; factor: string; barcode: string; price: string }) => [u.uom, Number(u.factor), u.barcode, Number(u.price)])).toEqual([['BOX', 12, BX, 55], ['CTN', 144, CT, 600]])
  await post(page, '/opening-stock', { lines: [{ sku: SKU, wh: SHJ, qty: '300', cost: '3' }] })
})

test('Sales: a carton scanned, then a box typed by hand, on one order line at their own prices; saved, submitted and shown the same', async ({ page }) => {
  await signIn(page, 'aisha'); await newDoc(page, '/#/sales/orders')
  await page.getByTestId('so-customer').selectOption('c1')
  await enter(page, CT); await expect(page.getByTestId(`qty-${SKU}`)).toHaveValue('1'); await expect(page.getByTestId(`uom-${SKU}`)).toHaveValue('CTN')
  await enter(page, BX.toLowerCase(), 120); await expect(mix(page)).toHaveValue('1 CTN 1 BOX'); await expect(drawer(page)).toContainText('= 156 PCS')
  await expect(page.getByTestId(`margin-flag-${SKU}`)).toHaveCount(0)
  await page.getByTestId(`disc-${SKU}`).fill(''); await expect(page.getByTestId(`net-${SKU}`)).toHaveText('AED 655.00'); await shot(page, '02-sales-carton-then-box')
  await enter(page, CT); await expect(mix(page)).toHaveValue('2 CTN 1 BOX'); await mix(page).fill('1 CTN 1 BOX'); await expect(page.getByTestId(`net-${SKU}`)).toHaveText('AED 655.00')
  const save = () => drawer(page).getByRole('button', { name: /^Save/ }).first().click()
  await save(); await expect(page.getByTestId('so-submit')).toBeVisible(); await expect(drawer(page)).toContainText('1 CTN 1 BOX'); await shot(page, '03-sales-order-draft')
  await page.getByTestId('so-amend').click(); await expect(mix(page)).toHaveValue('1 CTN 1 BOX'); await save(); await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0); await shot(page, '04-sales-order-submitted')
  soNo = /SO-\d{4}-\d+/.exec(await drawer(page).innerText())![0]
  const so = (await list(page, '/sales-orders')).find(r => r.docNo === soNo)!; const l = (await get(page, `/sales-orders/${so.id}`)).lines[0]
  expect([Number(l.qty), l.uomMix, Number(l.net)]).toEqual([156, true, 655])
})

test('Owner: the margin of a carton line and of the saved order is the real one', async ({ page }) => {
  await signIn(page, 'layla'); await newDoc(page, '/#/sales/orders'); await enter(page, CT)
  await expect(page.getByTestId(`margin-flag-${SKU}`)).toContainText('Margin 28.0%'); await shot(page, '05-owner-margin')
  await go(page, '/#/sales/orders'); await page.getByText(soNo).first().click(); await expect(page.getByTestId(`so-margin-${SKU}`)).toContainText('28.5%'); await shot(page, '06-owner-margin-saved-order')
})

test('Finance: a purchase order takes a carton, a box and a piece; the cost per piece does not move', async ({ page }) => {
  await signIn(page, 'arjun'); await newDoc(page, '/#/procurement/orders')
  for (const c of [CT, BX, PC]) await enter(page, c)
  await expect(mix(page)).toHaveValue('1 CTN 1 BOX 1 PCS'); await expect(page.getByTestId(`amt-${SKU}`)).toHaveValue('3'); await shot(page, '07-finance-purchase-order')
})

test('Sales: Find items keeps a carton and a box of one item apart', async ({ page }) => {
  await signIn(page, 'aisha'); await newDoc(page, '/#/sales/orders'); await page.getByTestId('line-find-items').click()
  const s = page.getByTestId('ip-search')
  for (const c of [CT, BX, BX]) { await s.fill(c); await s.press('Enter'); await expect(s).toHaveValue('') }
  await page.getByTestId('ip-review').click(); await expect(page.getByTestId(`ip-balso-${SKU}-BOX`)).toContainText('+ 2 BOX'); await shot(page, '08-sales-find-items')
  await page.getByTestId('ip-add-selected').click(); await expect(mix(page)).toHaveValue('1 CTN 2 BOX'); await expect(page.getByTestId(`net-${SKU}`)).toContainText(/AED 7(10|09)/)
})

const counting = async (page: Page, wh: string, tag: string, qty: number, book: number) => {
  await go(page, '/#/inventory/count'); await page.getByTestId('count-wh').selectOption(wh)
  const s = page.getByTestId('count-scan'), said = page.getByTestId('count-scanned')
  await s.click(); for (const [c, d] of [[CT, 5], [BX, 100], [BX, 5], [PC, 5]] as const) { await page.keyboard.type(c, { delay: d }); await page.keyboard.press('Enter') }
  await expect(page.getByTestId(`count-${SKU}`)).toHaveValue('1 CTN 2 BOX 1 PCS'); await expect(said).toContainText('Counted so far: 1 CTN 2 BOX 1 PCS'); await shot(page, `${tag}-counted`)
  await page.keyboard.type('NO-SUCH-9'); await page.keyboard.press('Enter'); await expect(said).toContainText('NO-SUCH-9 is not in the item master'); await shot(page, `${tag}-unknown`)
  await s.fill(''); await page.getByTestId('count-post').click(); await kept(page, `${tag}-count`); await submit(page, `${tag}-count`)
  expect(book).not.toBe(qty); expect(await onHand(page, SKU, wh)).toBe(qty)
}
test('Sharjah warehouse: each scan adds to the count, and the count posts', async ({ page }) => { await signIn(page, 'yousuf'); await counting(page, SHJ, '09-sharjah', 169, 300) })
test('Dubai storekeeper: the same in Dubai, and a transfer takes a carton and a box', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await newDoc(page, '/#/inventory/transfers'); await enter(page, CT); await enter(page, BX); await expect(mix(page)).toHaveValue('1 CTN 1 BOX'); await shot(page, '10-dubai-transfer')
  await counting(page, DXB, '11-dubai', 169, 1000)
})

test('Warehouse: a carton scanned with no box open, or typed in the search, opens its item', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, '/#/inventory/items'); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.type(CT); await page.keyboard.press('Enter'); await expect(toast(page)).toContainText('1 CTN = 144 PCS'); await expect(drawer(page)).toContainText(SKU); await shot(page, '12-warehouse-scan-anywhere')
  await go(page, '/#/inventory/items'); const q = page.locator('.search input').first(); await q.fill(BX); await q.press('Enter'); await expect(drawer(page)).toContainText(SKU)
})

test('Sales: the till charges a carton and a box each at its own price', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/company'); const retail = page.getByTestId('industry-retail')
  if (await retail.getAttribute('aria-pressed') !== 'true') { await retail.click(); await expect(retail).toHaveAttribute('aria-pressed', 'true') }
  await post(page, '/opening-stock', { lines: [{ sku: SKU, wh: DXB, qty: '500', cost: '3' }] })
  const till = await post(page, '/pos/terminals', { name: `Till ${n}`, wh: DXB }); await post(page, '/pos/shifts', { terminalId: till.id, float: '0', date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10) })
  await signIn(page, 'aisha'); await go(page, '/#/sales/pos'); const pick = page.locator('main select').first(); if (await pick.isVisible()) await pick.selectOption({ label: `Till ${n}` }).catch(() => {})
  const s = page.getByTestId('pos-scan'); for (const c of [CT, BX]) { await s.fill(c); await s.press('Enter') }
  await expect(page.getByTestId(`pos-packs-${SKU}`)).toHaveText('1 CTN 1 BOX'); await expect(page.getByTestId('pos-total')).toHaveText('AED 687.75'); await shot(page, '13-sales-till')
  await page.getByTestId('pos-cash').fill('700'); await page.getByTestId('pos-charge').click(); await expect(toast(page)).toContainText('Give change of AED 12.25'); await shot(page, '13b-sales-till-paid')
})

/** Types a box price on the open item form: too dear, too cheap, then right. */
const priceRule = async (page: Page, tag: string) => {
  await page.getByTestId('iu-price-0').scrollIntoViewIfNeeded(); const box = page.getByTestId('iu-price-0'), bad = page.getByTestId('iu-price-bad')
  await box.fill('65'); await expect(bad).toContainText('12 PCS cost AED 60.00, so one BOX can cost AED 60.00 at most'); await fits(page); await bad.scrollIntoViewIfNeeded(); await shot(page, `${tag}-box-too-dear`)
  await drawer(page).getByRole('button', { name: /^Save/ }).first().click(); await expect(toast(page)).toContainText('dearer per piece')
  expect(Number((await get(page, `/items/${SKU}`)).units[0].price)).toBe(55)
  await box.fill('4'); await expect(bad).toContainText('must be more than the PCS price'); await box.fill('60'); await expect(bad).toHaveCount(0); await box.fill('55')
  await page.getByTestId('iu-price-1').fill('700'); await expect(bad).toContainText('12 BOX cost AED 660.00'); await page.getByTestId('iu-price-1').fill(''); await expect(bad).toContainText('CTN has no price of its own'); await bad.scrollIntoViewIfNeeded(); await shot(page, `${tag}-carton-blank`)
  await page.getByTestId('iu-price-1').fill('600'); await expect(bad).toHaveCount(0)
}
const editItem = async (page: Page) => { await go(page, `/#/inventory/items`); await page.getByText(SKU, { exact: true }).first().click(); await drawer(page).getByRole('button', { name: /^Edit/ }).first().click(); await expect(page.getByTestId('iu-price-0')).toBeAttached() }
test('Price rule: the item form refuses a box dearer per piece than a piece, for the Owner and the warehouse', async ({ page }) => {
  for (const [who, tag] of [['layla', '18-owner'], ['yousuf', '19-warehouse']] as const) { await signIn(page, who); await editItem(page); await priceRule(page, tag) }
})
test('Price rule: a customer price and the items file are held to it too', async ({ page }) => {
  await signIn(page, 'aisha'); const cust = (await list(page, '/customers'))[0]!, today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
  await post(page, '/customer-prices', { customerId: cust.id, sku: SKU, price: '4.50', validFrom: today })
  const r = await page.request.post('/api/customer-prices', { data: { customerId: cust.id, sku: SKU, uom: 'BOX', price: '56', validFrom: today } }); expect(r.status()).toBe(400); expect((await r.json()).message).toContain('AED 54.00 at most')
  await post(page, '/customer-prices', { customerId: cust.id, sku: SKU, uom: 'BOX', price: '54', validFrom: today })
  await signIn(page, 'layla'); await go(page, '/#/settings/import'); await page.getByTestId('imp-kind-items').click()
  await page.getByTestId('imp-file').setInputFiles({ name: 'prices.csv', mimeType: 'text/csv', buffer: Buffer.from(`SKU,Item name,Unit,List price\n${SKU},Hand soap ${n},PCS,4\n`) })
  await expect(page.locator('body')).toContainText('BOX price AED 55.00 is dearer per piece than PCS'); await page.getByText('is dearer per piece than PCS').first().scrollIntoViewIfNeeded(); await shot(page, '20-owner-import-price-refused')
})

test.describe('phone', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true })
  test('Sales: order line, Find items and till', async ({ page }) => {
    await signIn(page, 'aisha'); await newDoc(page, '/#/sales/orders'); await enter(page, CT); await enter(page, BX); await expect(mix(page)).toHaveValue('1 CTN 1 BOX')
    await mix(page).scrollIntoViewIfNeeded(); await fits(page); await shot(page, '14-phone-order')
    await page.getByTestId('line-find-items').click(); const s = page.getByTestId('ip-search'); for (const c of [CT, BX]) { await s.fill(c); await s.press('Enter'); await expect(s).toHaveValue('') }
    await page.getByTestId('ip-review').click(); await expect(page.getByTestId(`ip-balso-${SKU}-BOX`)).toBeVisible(); await fits(page); await shot(page, '15-phone-find-items')
    await go(page, '/#/sales/pos'); const p = page.getByTestId('pos-scan'); await p.fill(CT); await p.press('Enter'); await p.fill(BX); await p.press('Enter'); await page.getByTestId(`pos-packs-${SKU}`).scrollIntoViewIfNeeded(); await fits(page); await shot(page, '16-phone-till')
  })
  test('Price rule on the item form', async ({ page }) => { await signIn(page, 'yousuf'); await editItem(page); await page.getByTestId('iu-uom-0').scrollIntoViewIfNeeded(); await shot(page, '21-phone-a-units'); await priceRule(page, '21-phone') })
  test('Warehouse: the count', async ({ page }) => {
    await signIn(page, 'yousuf'); await go(page, '/#/inventory/count'); await page.getByTestId('count-wh').selectOption(SHJ); const s = page.getByTestId('count-scan')
    for (const c of [CT, BX]) { await s.fill(c); await s.press('Enter') }
    await expect(page.getByTestId(`count-${SKU}`)).toHaveValue('1 CTN 1 BOX'); await fits(page); await shot(page, '17-phone-count')
  })
})
