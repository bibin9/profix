import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, KEEPER, KPW, makeKeeper, post, shot, signIn, toast, uniq } from './acceptance-helpers'

/* 30 Dec (client: "keep multiple barcodes for one unit, but don't make it confusing"): one small link under a unit's barcode
   opens a side panel with its other barcodes; any of them, scanned or typed anywhere, picks that unit of that item. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), SKU = `TWIN-${n}`, PC = `${n}001`, PC2 = `${n}002`, BX = `${n}012`, BX2 = `${n}013`, BX3 = `NEW-${n}`, SHJ = 'WH-SHJ', DXB = 'WH-DXB-MAIN'
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
/** The link stays under its box and inside its column. */
const underBox = async (page: Page, id: string) => { const a = (await page.getByTestId(id).boundingBox())!, b = (await page.getByTestId(`${id}-more`).boundingBox())!; expect(Math.abs(b.x - a.x)).toBeLessThanOrEqual(2); expect(b.y).toBeGreaterThanOrEqual(a.y + a.height); expect(b.x + b.width).toBeLessThanOrEqual(a.x + a.width) }
const enter = async (page: Page, code: string) => { await page.getByTestId('line-add-item').last().focus(); await page.keyboard.type(code, { delay: 5 }); await page.keyboard.press('Enter'); await expect(page.getByTestId('select-search')).toHaveCount(0) }
const newDoc = async (page: Page, url: string) => { await go(page, url); await page.getByRole('button', { name: /^New |^Create/ }).first().click(); await expect(page.getByTestId('line-add-item').last()).toBeVisible() }
const edit = async (page: Page) => { await go(page, '/#/inventory/items'); await page.getByText(SKU, { exact: true }).first().click(); await page.getByTestId('item-edit-btn').click(); await expect(page.getByTestId('iu-barcode-0')).toBeAttached() }
const save = async (page: Page) => { await drawer(page).getByRole('button', { name: /^Save/ }).first().click(); await expect(toast(page)).toContainText('Item updated') }
const panel = (page: Page) => page.getByTestId('more-barcodes')
const mix = (page: Page) => page.getByTestId(`qty-mix-${SKU}`)

test.beforeAll(async ({ browser }) => { await makeKeeper(browser) })

test('Warehouse adds a second barcode to the box and the piece from the item form', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: `Twin soap ${n}`, uom: 'PCS', barcode: PC, stdCost: '3', salePrice: '5', units: [{ uom: 'BOX', factor: '12', barcode: BX, price: '55' }, { uom: 'CTN', factor: '144', barcode: null, price: '600' }] })
  await post(page, '/opening-stock', { lines: [{ sku: SKU, wh: DXB, qty: '500', cost: '3' }, { sku: SKU, wh: SHJ, qty: '300', cost: '3' }] })
  await signIn(page, 'yousuf'); await edit(page)
  await expect(page.getByTestId('iu-barcode-1-more')).toHaveCount(0) // the carton has no barcode yet, so nothing to add to
  await page.getByTestId('iu-barcode-0').scrollIntoViewIfNeeded(); await underBox(page, 'iu-barcode-0'); await underBox(page, 'item-barcode'); await page.getByTestId('iu-barcode-0').scrollIntoViewIfNeeded(); await shot(page, '01-item-form-link')
  await page.getByTestId('iu-barcode-0-more').click(); const code = page.getByTestId('mb-code'); await expect(code).toBeFocused()
  await code.fill('100002'); await code.press('Enter'); await expect(page.getByTestId('mb-bad')).toContainText('100002 already belongs to LED-12'); await shot(page, '02-panel-refused')
  await code.fill(PC); await code.press('Enter'); await expect(page.getByTestId('mb-bad')).toContainText('already on this item, for PCS')
  await code.fill('a!'); await page.getByTestId('mb-done').click(); await expect(page.getByTestId('mb-bad')).toContainText('4 to 40'); await expect(panel(page)).toBeVisible()
  await code.fill(BX2); await code.press('Enter'); await expect(code).toHaveValue(''); await expect(code).toBeFocused()
  await code.fill(BX3); await expect(page.getByTestId('mb-list').locator('li')).toHaveCount(2); await page.getByTestId('mb-add').click(); await expect(page.getByTestId('mb-list').locator('li')).toHaveCount(3); await shot(page, '03-panel-list')
  await page.getByTestId('mb-done').click(); await expect(panel(page)).toHaveCount(0); await expect(page.getByTestId('iu-barcode-0-more')).toHaveText('+2 more')
  await page.getByTestId('item-barcode-more').click(); await code.fill(PC2); await page.getByTestId('mb-done').click() // typed and Done without Enter: still added
  await expect(page.getByTestId('item-barcode-more')).toHaveText('+1 more'); await shot(page, '04-item-form-piece')
  await save(page); expect((await get(page, `/items/${SKU}`)).moreBarcodes).toEqual([{ uom: 'BOX', barcode: BX2 }, { uom: 'BOX', barcode: BX3 }, { uom: 'PCS', barcode: PC2 }].sort((a, b) => a.uom.localeCompare(b.uom) || a.barcode.localeCompare(b.barcode)))
  await go(page, '/#/inventory/items'); await page.getByText(SKU, { exact: true }).first().click(); const t = page.getByTestId('item-units-table'); await expect(t).toContainText(BX3); await t.scrollIntoViewIfNeeded(); await shot(page, '05-item-page')
})

test('Sales: the old and the new box barcode count up the same line', async ({ page }) => {
  await signIn(page, 'aisha'); await newDoc(page, '/#/sales/orders')
  await enter(page, BX); await enter(page, BX2); await expect(page.getByTestId(`qty-${SKU}`)).toHaveValue('2'); await expect(page.getByTestId(`uom-${SKU}`)).toHaveValue('BOX')
  await enter(page, PC2); await expect(mix(page)).toHaveValue('2 BOX 1 PCS'); await shot(page, '06-sales-order')
  await page.getByTestId('line-find-items').click(); const s = page.getByTestId('ip-search'); await s.fill(BX3); await s.press('Enter'); await expect(s).toHaveValue('')
  await page.getByTestId('ip-add-selected').click(); await expect(mix(page)).toHaveValue('3 BOX 1 PCS')
})
test('Finance: the same on a purchase order', async ({ page }) => {
  await signIn(page, 'arjun'); await newDoc(page, '/#/procurement/orders'); await enter(page, BX2); await enter(page, PC2); await expect(mix(page)).toHaveValue('1 BOX 1 PCS'); await shot(page, '07-purchase-order')
})
for (const [who, pw, wh, tag] of [['yousuf', undefined, SHJ, '08-sharjah'], [KEEPER, KPW, DXB, '09-dubai']] as const) test(`Stock count, ${tag}: each barcode adds its own unit; scanning anywhere opens the item`, async ({ page }) => {
  await signIn(page, who, pw); await go(page, '/#/inventory/count'); await page.getByTestId('count-wh').selectOption(wh); const s = page.getByTestId('count-scan')
  for (const c of [BX, BX2, BX3, PC, PC2]) { await s.fill(c); await s.press('Enter') }
  await expect(page.getByTestId(`count-${SKU}`)).toHaveValue('3 BOX 2 PCS'); await shot(page, `${tag}-count`)
  await go(page, '/#/inventory/items'); await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.type(BX2); await page.keyboard.press('Enter'); await expect(drawer(page)).toContainText(SKU)
  const q = page.locator('.search input').first(); await go(page, '/#/inventory/items'); await q.fill(BX3); await q.press('Enter'); await expect(drawer(page)).toContainText(SKU)
})
test('Sales: the till charges the box price on either barcode', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/company'); const retail = page.getByTestId('industry-retail')
  if (await retail.getAttribute('aria-pressed') !== 'true') { await retail.click(); await expect(retail).toHaveAttribute('aria-pressed', 'true') }
  const till = await post(page, '/pos/terminals', { name: `Till ${n}`, wh: DXB }); await post(page, '/pos/shifts', { terminalId: till.id, float: '0', date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10) })
  await signIn(page, 'aisha'); await go(page, '/#/sales/pos'); const s = page.getByTestId('pos-scan'); for (const c of [BX, BX2]) { await s.fill(c); await s.press('Enter') }
  await expect(page.getByTestId('pos-total')).toHaveText('AED 115.50'); await shot(page, '10-till')
})
test('Owner: the items file brings two barcodes in one cell, and says when one is taken', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/import'); await page.getByTestId('imp-kind-items').click()
  await page.getByTestId('imp-file').setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from(`SKU,Item name,Barcode,Unit,Standard cost,List price,Pack 1 unit,Pack 1 holds,Pack 1 barcode,Pack 1 price\nF-${n},File soap,"${n}501, ${n}502",PCS,3,5,BOX,12,"${n}511, ${n}512",55\nG-${n},Taken,"${n}601, ${BX2}",PCS,3,5,,,,\n`) })
  await expect(page.locator('body')).toContainText(`Barcode ${BX2} is already used by another item`); await page.getByText(`Barcode ${BX2} is already used`).first().scrollIntoViewIfNeeded(); await shot(page, '11-import'); await page.getByTestId('imp-run').click(); await expect(page.getByTestId('imp-done')).toBeVisible()
  const it = await get(page, `/items/F-${n}`); expect([it.barcode, it.units[0].barcode, it.moreBarcodes]).toEqual([`${n}501`, `${n}511`, [{ uom: 'BOX', barcode: `${n}512` }, { uom: 'PCS', barcode: `${n}502` }]])
})
test('Owner: a removed barcode no longer finds the item; clearing the main one moves the next one up', async ({ page }) => {
  await signIn(page, 'layla'); await edit(page); await page.getByTestId('iu-barcode-0-more').click(); await page.getByTestId(`mb-remove-${BX3}`).click(); await page.getByTestId('mb-done').click(); await page.getByTestId('iu-barcode-0').fill(''); await expect(page.getByTestId('iu-barcode-0-more')).toHaveText('+1 more')
  await save(page); const it = await get(page, `/items/${SKU}`); expect(it.units[0].barcode).toBe(BX2); expect(it.moreBarcodes).toEqual([{ uom: 'PCS', barcode: PC2 }])
  for (const c of [BX, BX3]) expect((await page.request.get(`/api/barcodes/${c}`)).status()).toBe(404)
})
test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('Warehouse: the link and the panel', async ({ page }) => {
    await signIn(page, 'yousuf'); await edit(page); await page.getByTestId('iu-barcode-0-more').scrollIntoViewIfNeeded(); await fits(page); await underBox(page, 'iu-barcode-0'); await shot(page, '12-phone-form')
    await page.getByTestId('iu-barcode-0-more').click(); const code = page.getByTestId('mb-code'); await code.fill(BX); await code.press('Enter'); await fits(page); await expect(page.getByTestId(`mb-remove-${BX}`)).toBeInViewport(); await expect(page.getByTestId('mb-done')).toBeInViewport(); await shot(page, '13-phone-panel')
    await page.getByTestId('mb-done').click(); await save(page); expect((await get(page, `/items/${SKU}`)).moreBarcodes).toHaveLength(2)
  })
  test('Sales: the second barcode on an order', async ({ page }) => { await signIn(page, 'aisha'); await newDoc(page, '/#/sales/orders'); await enter(page, BX); await expect(page.getByTestId(`uom-${SKU}`)).toHaveValue('BOX'); await fits(page); await page.getByTestId(`uom-${SKU}`).scrollIntoViewIfNeeded(); await shot(page, '14-phone-order') })
})
