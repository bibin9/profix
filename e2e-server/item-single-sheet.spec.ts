import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, KEEPER, KPW, list, makeKeeper, onHand, post, type Row, shot, signIn, toast, uniq } from './acceptance-helpers'

/* 2 Jan (client: one sheet to bring in a whole item: category, packs, attributes such as brand, colour and size): the workbook
   handed over, loaded as it is, with every column saved; more of a family from a second file; mistakes named; other roles; approval. */
test.use({ actionTimeout: 15_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const PHONE = { width: 390, height: 844 }, DXB = 'WH-DXB-MAIN', FAM = 'Faber-Castell Ball Pen 1423', N = uniq()
const t = (page: Page, id: string) => page.getByTestId(id)
const open = async (page: Page) => { await go(page, '/#/settings/import'); await t(page, 'imp-kind-items').click(); await t(page, 'imp-wh').selectOption(DXB) }
const load = async (page: Page, file: string | Row[]) => {
  const buffer = typeof file === 'string' ? readFileSync(file) : Buffer.from([Object.keys(Object.assign({}, ...file)), ...file.map(r => Object.keys(Object.assign({}, ...file)).map(k => String(r[k] ?? '')))].map(r => r.map(x => `"${x}"`).join(',')).join('\n'))
  await t(page, 'imp-file').setInputFiles({ name: typeof file === 'string' ? 'items.xlsx' : 'items.csv', mimeType: 'application/octet-stream', buffer }); await expect(t(page, 'imp-counts')).toBeVisible()
}
const item = (page: Page, sku: string) => get(page, `/items/${sku}`)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
const BOOK = 'e2e-server/fixtures/item-single-sheet.xlsx'

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla'); expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200); await page.close()
})

test('Owner: the workbook is read whole; what is missing is added with one click, then every row is ready', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  await t(page, 'imp-cols-toggle').click(); await expect(t(page, 'imp-cols').locator('tbody tr')).toHaveCount(50); await shot(page, '01-what-goes-in-each-column'); await t(page, 'imp-cols-toggle').click()
  await load(page, BOOK)
  await expect(t(page, 'imp-map')).toContainText('Matched 50 columns'); await expect(t(page, 'imp-map')).not.toContainText('Not used')
  const box = t(page, 'imp-missing'); for (const s of ['Category: Stationery, Cleaning, Electrical', 'Stationery › Pens › Ball Pen', 'Attribute · Stationery › Pens › Ball Pen: Colour, Tip size (mm)']) await expect(box).toContainText(s)
  await box.scrollIntoViewIfNeeded(); await shot(page, '02-not-on-your-lists-yet')
  await page.setViewportSize(PHONE); await box.scrollIntoViewIfNeeded(); await fits(page); await shot(page, '02p-not-on-your-lists-yet-phone'); await page.setViewportSize({ width: 1440, height: 900 })
  await t(page, 'imp-add-missing').click(); await expect(toast(page)).toContainText('Added:', { timeout: 30_000 }); await expect(box).toHaveCount(0)
  await expect(t(page, 'imp-counts')).toContainText('6 new'); await expect(t(page, 'imp-counts')).toContainText('0 with errors'); await expect(t(page, 'imp-rows')).toContainText(`Product family ${FAM} will be made`)
  await t(page, 'imp-rows').scrollIntoViewIfNeeded(); await shot(page, '03-every-row-ready')
  await page.setViewportSize(PHONE); await t(page, 'imp-counts').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '03p-every-row-ready-phone'); await page.setViewportSize({ width: 1440, height: 900 })
  await t(page, 'imp-run').click(); await expect(t(page, 'imp-done')).toBeVisible({ timeout: 40_000 }); expect(await t(page, 'imp-server-failed').allInnerTexts()).toEqual([]); await expect(t(page, 'imp-done')).toContainText('6 added'); await t(page, 'imp-done').scrollIntoViewIfNeeded(); await shot(page, '04-imported')
  await page.setViewportSize(PHONE); await t(page, 'imp-done').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '04p-imported-phone')
})

test('every value of the sheet is on the items: tree, packs, attributes, family, VAT, service, expiry, stock', async ({ page }) => {
  await signIn(page, 'layla')
  const tree = await get(page, '/item-categories'), path = (id: string) => tree.nodes.find((x: Row) => x.id === id)?.path
  const b = await item(page, 'FC-1423-BLU')
  expect(path(b.catId)).toBe('Stationery › Pens › Ball Pen'); expect([b.category, b.group]).toEqual(['Stationery', 'Pens']); expect(b.spec).toEqual({ Colour: 'Blue', 'Tip size': '1.0' })
  expect(b.units.map((u: Row) => [u.uom, Number(u.factor), u.barcode, Number(u.price)])).toEqual([['BOX', 12, '6291000000518', 17], ['CTN', 144, '6291000000525', 195]])
  expect([b.brand, b.uom, b.buyUom, b.sellUom, b.barcode, b.partNumber, b.oldCode, b.hsCode, b.origin, b.bin, b.taxCode, b.kind, b.variantOf]).toEqual(['Faber-Castell', 'PCS', 'CTN', 'BOX', '6291000000501', '1423BL', 'PEN-0012', '9608.10.00', 'DE', 'A-02-1', 'SR', 'stock', 'FABER-CASTELL-BALL-PEN'])
  expect([b.stdCost, b.salePrice, b.minPrice, b.reorderLevel].map(Number)).toEqual([0.85, 1.5, 1.2, 100])
  expect(tree.attributes.filter((a: Row) => path(a.catId) === 'Stationery › Pens › Ball Pen').map((a: Row) => [a.name, a.unit, a.required])).toEqual([['Colour', '', false], ['Tip size', 'mm', false]])
  const f = await get(page, `/item-templates/${b.variantOf}`); expect([f.name, f.brand, f.spec, f.attributes.map((a: Row) => [a.name, a.values.map((v: Row) => v.value)])]).toEqual([FAM, 'Faber-Castell', { 'Tip size': '1.0' }, [['Colour', ['Blue', 'Red']]]]); expect(f.variants.map((v: Row) => v.sku)).toEqual(['FC-1423-BLU', 'FC-1423-RED'])
  const p = await item(page, 'PPR-A4-80'); expect([path(p.catId), p.spec, p.variantOf]).toEqual(['Stationery › Paper', { Size: 'A4', GSM: '80', Colour: 'White', Sheets: '500' }, null])
  const s = await item(page, 'CLN-SOAP-5L'); expect([s.batchTracked, s.hasExpiry, s.shelfLifeDays]).toEqual([true, true, 730])
  expect((await item(page, 'SRV-DEL')).kind).toBe('service')
  expect(await Promise.all(['FC-1423-BLU', 'FC-1423-RED', 'PPR-A4-80', 'CBL-3X25'].map(x => onHand(page, x, DXB)))).toEqual([500, 500, 120, 350])
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: 'FC-1423-BLU' }))}`); await expect(drawer(page)).toContainText('Faber-Castell Ball Pen 1423 Blue'); await shot(page, '05-item-with-everything')
  await page.setViewportSize(PHONE); await fits(page); await shot(page, '05p-item-with-everything-phone'); await page.setViewportSize({ width: 1440, height: 900 })
  await go(page, '/#/inventory/variants'); await t(page, 'var-template').selectOption('FABER-CASTELL-BALL-PEN'); await expect(t(page, 'var-list')).toContainText('FC-1423-RED'); await shot(page, '06-product-family')
})

test('the same file again updates and adds no item twice; the downloaded items come back clean', async ({ page }) => {
  await signIn(page, 'layla'); const before = (await list(page, '/items?active=all&limit=500')).length
  await open(page); await load(page, BOOK); await expect(t(page, 'imp-missing')).toHaveCount(0); await expect(t(page, 'imp-counts')).toContainText('0 new'); await expect(t(page, 'imp-counts')).toContainText('6 to update')
  await expect(t(page, 'imp-rows')).toContainText('already has opening stock'); await t(page, 'imp-rows').scrollIntoViewIfNeeded(); await shot(page, '07-same-file-again')
  const [dl] = await Promise.all([page.waitForEvent('download'), t(page, 'imp-current').click()])
  await t(page, 'imp-file').setInputFiles({ name: 'current.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync((await dl.path())!) })
  await expect(t(page, 'imp-map')).toContainText('Matched 50 columns'); await expect(t(page, 'imp-run')).toBeEnabled(); await expect(t(page, 'imp-counts')).toContainText('0 with errors')
  const was = await item(page, 'FC-1423-RED')
  await t(page, 'imp-run').click(); await expect(toast(page)).toContainText(/updated/, { timeout: 60_000 }); await expect(t(page, 'imp-server-failed')).toHaveCount(0)
  const { version: _a, ...x } = was, { version: _b, ...y } = await item(page, 'FC-1423-RED'); expect(y).toEqual(x)
  expect((await list(page, '/items?active=all&limit=500')).length).toBe(before); expect(await onHand(page, 'FC-1423-RED', DXB)).toBe(500)
})

test('a second file: a third colour joins the family with its own packs and half metres; a move, a service at 0% and a third pack', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  const pen = { 'Item name': 'Pen', Unit: 'PCS', Category: 'Stationery', 'Sub category': 'Pens', 'Sub category 2': 'Ball Pen', 'Product family': FAM.toUpperCase(), 'Attribute 1 name': 'colour', Cost: 1, 'Selling price': 2 }
  const rows = [
    { SKU: `G-${N}`, ...pen, 'Attribute 1 value': 'Green', 'Pack 1 unit': 'BOX', 'Pack 1 holds': 10, 'Pack 3 unit': 'PLT', 'Pack 3 holds': 5000, 'Opening qty': 20, 'Opening location': 'WH-SHJ', VAT: '0%', 'Long description': 'Green ink, smooth' },
    { SKU: `G2-${N}`, ...pen, 'Attribute 1 value': 'green' },
    { SKU: `N-${N}`, ...pen },
    { SKU: 'FC-1423-RED', 'Attribute 1 name': 'Colour', 'Attribute 1 value': 'Pink' },
    { SKU: 'CBL-3X25', Category: 'Electrical', 'Sub category': 'Cables' },
    { SKU: `CB-${N}`, 'Item name': 'Cable by the metre', Unit: 'MTR', Cost: 2, 'Selling price': 3, 'Opening qty': 12.5 },
    { SKU: `S-${N}`, 'Item name': 'Site visit', Unit: 'PCS', 'Selling price': 80, 'Item type': 'Service', 'Opening qty': 2 },
    { SKU: `NS-${N}`, 'Item name': 'Courier bag', Unit: 'PCS', 'Selling price': 8, 'Item type': 'Non-stock item', VAT: 'Exempt' },
  ]
  await load(page, rows); await expect(t(page, 'imp-run')).toBeEnabled()
  const cell = (sku: string) => t(page, 'imp-rows').locator('tr').filter({ has: page.locator('td', { hasText: new RegExp(`^${sku} · |^${sku}$`) }) })
  await expect(cell(`G-${N}`)).toContainText('Joins the product family'); await expect(cell(`G2-${N}`)).toContainText(`G-${N} already has Colour green`); await expect(cell(`N-${N}`)).toContainText('enter it for this item too')
  await expect(cell('FC-1423-RED')).toContainText('set by its product family'); await expect(cell('CBL-3X25')).toContainText('Electrical › Cables” is not in the item categories'); await expect(cell(`S-${N}`)).toContainText('Opening qty is for stock items only')
  await cell(`G2-${N}`).scrollIntoViewIfNeeded(); await shot(page, '08-mistakes-named'); await page.setViewportSize(PHONE); await cell(`G2-${N}`).scrollIntoViewIfNeeded(); await fits(page); await shot(page, '08p-mistakes-named-phone'); await page.setViewportSize({ width: 1440, height: 900 })
  await t(page, 'imp-add-missing').click(); await expect(t(page, 'imp-missing')).toHaveCount(0, { timeout: 30_000 })
  await expect(t(page, 'imp-run')).toHaveText(/Import 4 rows, leave out 4 with errors/); await t(page, 'imp-run').click(); await expect(t(page, 'imp-done')).toContainText('3 added, 1 updated', { timeout: 40_000 }); await expect(t(page, 'imp-server-failed')).toHaveCount(0)
  const g = await item(page, `G-${N}`); expect([g.variantOf, g.spec, g.taxCode, g.description, g.units.map((u: Row) => [u.uom, Number(u.factor)])]).toEqual(['FABER-CASTELL-BALL-PEN', { Colour: 'Green' }, 'ZR', 'Green ink, smooth', [['BOX', 10], ['PLT', 5000]]]); expect(await onHand(page, `G-${N}`, 'WH-SHJ')).toBe(20)
  expect((await get(page, `/item-templates/${g.variantOf}`)).attributes[0].values.map((v: Row) => v.value)).toEqual(['Blue', 'Red', 'Green'])
  expect((await item(page, 'CBL-3X25')).group).toBe('Cables'); expect(await onHand(page, `CB-${N}`, DXB)).toBe(12.5); const ns = await item(page, `NS-${N}`); expect([ns.kind, ns.taxCode]).toEqual(['nonstock', 'EX'])
})

test('the other roles: no Data Import in Settings for them, and the server refuses a category from who may not make items', async ({ page }) => {
  for (const [who, pw] of [[KEEPER, KPW], ['aisha'], ['arjun']] as const) {
    await signIn(page, who, pw); await page.goto('/#/settings/import'); await page.reload(); await expect(t(page, 'user-menu')).toBeVisible({ timeout: 20_000 }); await expect(t(page, 'import-page'), who).toHaveCount(0)
    await shot(page, `09-no-import-${who.split(/[.@]/)[0]}`)
  }
  await signIn(page, 'aisha'); expect((await page.request.post('/api/item-categories', { data: { name: `X ${N}`, parentId: null } })).status()).toBe(403)
  // the storekeeper sees the imported pen with its shelf in his branch
  await signIn(page, KEEPER, KPW); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: 'FC-1423-BLU' }))}`); await expect(drawer(page)).toContainText('A-02-1'); await shot(page, '10-storekeeper-sees-the-item')
  await signIn(page, 'aisha'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: 'FC-1423-BLU' }))}`); await expect(drawer(page)).toContainText('Blue'); await shot(page, '11-salesman-sees-the-item')
})

test('when new items need approval, the family comes in waiting, and what was not posted is said on its row', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/process'); await t(page, 'ps-flow-masters').click(); await t(page, 'ps-open-item').click(); await t(page, 'ps-ready').click(); await t(page, 'ready-newrecord').click(); await t(page, 'ready-w1').selectOption('r:finance'); await t(page, 'ready-add').click()
  await t(page, 'ps-panel-done').click(); await t(page, 'ps-publish').click(); await t(page, 'ps-publish-note').fill('Items'); await t(page, 'ps-publish-save').click()
  await expect.poll(async () => (await get(page, '/process/setup')).templates.find((x: Row) => x.id === 'pt-masters').live.definition.approvals?.length ?? 0).toBe(1)
  await open(page); await load(page, ['Red', 'Blue'].map(c => ({ SKU: `W-${c}-${N}`, 'Item name': `Waiting ${c}`, Unit: 'PCS', Cost: 1, 'Selling price': 2, 'Product family': `Waiting ${N}`, 'Attribute 1 name': 'Colour', 'Attribute 1 value': c, 'Old system code': `OLD-${c}-${N}`, ...(c === 'Red' ? { 'Opening qty': 5 } : {}) })))
  await expect(t(page, 'imp-run')).toBeEnabled(); await t(page, 'imp-run').click(); await expect(t(page, 'imp-server-failed')).toContainText('Added, but its opening stock was not posted', { timeout: 30_000 }); await t(page, 'imp-server-failed').scrollIntoViewIfNeeded(); await shot(page, '12-waiting-for-approval')
  const w = await item(page, `W-BLUE-${N}`); expect([w.unapproved, w.oldCode, !!w.variantOf]).toEqual([true, `OLD-Blue-${N}`, true])
  expect((await page.request.put('/api/process/templates/pt-masters/draft', { data: { definition: {} } })).ok()).toBe(true); await post(page, '/process/templates/pt-masters/publish', { note: 'standard again' })
})
