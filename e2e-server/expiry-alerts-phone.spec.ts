import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, go, post, shot, signIn, toast, uniq, type Row } from './acceptance-helpers'

/* 26 Dec: "check phone and layouts always, don't congested in phones". Every place an expiry date is typed, and every place
   an expiry is alerted, at 390 px: nothing runs off the screen, the two batch dates say which is which, and no message or
   box covers another. */
test.use({ actionTimeout: 10_000, viewport: { width: 390, height: 844 }, hasTouch: true })
test.describe.configure({ timeout: 120_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
let sku = '', po: Row, po2: Row

const box = async (l: Locator) => (await l.boundingBox())!
/** on the screen from side to side, and wide enough to read a date or tap */
const fits = async (page: Page, l: Locator, what: string, min = 40) => {
  await l.scrollIntoViewIfNeeded(); const b = await box(l), w = page.viewportSize()!.width
  expect(b.x, `${what} starts on the screen`).toBeGreaterThanOrEqual(0); expect(b.x + b.width, `${what} ends on the screen`).toBeLessThanOrEqual(w + 0.5); expect(b.width, `${what} is wide enough`).toBeGreaterThanOrEqual(min)
}
const apart = async (a: Locator, b: Locator, what: string) => { const x = await box(a), y = await box(b); expect(x.x + x.width <= y.x + 0.5 || y.x + y.width <= x.x + 0.5 || x.y + x.height <= y.y + 0.5 || y.y + y.height <= x.y + 0.5, what).toBe(true) }
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  sku = (await post(page, '/items', { sku: `PHN-${n}`, brand: 'Generic', name: `Sealant ${n}`, uom: 'PCS', salePrice: '18', stdCost: '9', batchTracked: true, hasExpiry: true })).sku
  const order = async () => { const o = await post(page, '/purchase-orders', { supplierId: 's4', wh: 'WH-SHJ', lines: [{ sku, qty: 20, unitPrice: '9' }] }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
  po = await order(); po2 = await order()
  await page.close()
})

for (const who of ['layla', 'mariam', 'yousuf', 'aisha', 'arjun'] as const) test(`the bell and every top bar menu open inside the screen: ${who}`, async ({ page }) => {
  await signIn(page, who); await go(page, '/#/'); await page.locator('.notif-btn').click()
  const pop = page.locator('.notif-pop'); await fits(page, pop, 'alerts', 300); await shot(page, `p-bell-${who}`)
  await page.keyboard.press('Escape'); if (await pop.count()) await page.locator('.notif-btn').click()
  const menus = page.locator('.topbar .popover-anchor > button:visible')
  for (let i = 0; i < await menus.count(); i++) { await menus.nth(i).click(); const m = page.locator('.topbar .popover:visible'); if (await m.count()) { await fits(page, m.first(), `menu ${i}`, 150); await shot(page, `p-menu-${who}-${i}`) } if (await page.locator('.click-away').count()) await page.locator('.click-away').first().click({ position: { x: 5, y: 700 } }); else if (await m.count()) await menus.nth(i).click() }
  await noSideScroll(page)
})

test('warehouse receives a batch: each box is named, and the order heading has room', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, '/#/procurement/orders'); await page.getByText(po.docNo).first().click()
  const lot = page.getByTestId(`po-lot-${sku}`)
  const title = drawer(page).locator('.drawer-titles'); await expect(title).toContainText(po.docNo); expect((await box(title)).width).toBeGreaterThan(300); expect((await box(title)).height).toBeLessThan(80)
  await shot(page, 'p-receipt-top')
  await page.getByTestId(`po-batch-${sku}`).fill(`P-${n}`)
  for (const w of ['Batch no.', 'Made on', 'Expiry *']) await expect(lot.locator('label', { hasText: w })).toBeVisible()
  for (const id of ['batch', 'mfg', 'exp']) await fits(page, page.getByTestId(`po-${id}-${sku}`), id, 150)
  await expect(page.getByTestId(`po-exp-missing-${sku}`)).toBeVisible(); await fits(page, page.getByTestId(`po-exp-missing-${sku}`), 'message'); await shot(page, 'p-receipt-batch')
  await noSideScroll(page)
})

test('warehouse receives two orders at once: the batch boxes are named and on the screen', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, '/#/procurement/receipts'); await page.getByTestId('grn-new').click(); await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption('s4'); for (const o of [po, po2]) await page.getByTestId(`grn-multi-pick-${o.docNo}`).check()
  const b = page.getByTestId(`grn-multi-batch-${po.docNo}-1`); await b.fill(`P-${n}`); await b.scrollIntoViewIfNeeded(); await shot(page, 'p-receipt-two-orders'); await fits(page, b, 'batch', 150)
  const e = page.getByLabel(`Expiry for ${po.docNo} line 1`, { exact: true }); await fits(page, e, 'expiry', 150); await expect(page.locator('.po-lot label', { hasText: 'Expiry *' }).first()).toBeVisible(); await shot(page, 'p-receipt-two-orders')
})

test('opening stock: the batch expiry on the item form and on the opening stock page', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/inventory/opening-stock'); await page.getByTestId('os-add').selectOption(sku)
  await page.getByTestId('os-qty-0').fill('5'); await fits(page, page.getByTestId('os-exp-0'), 'opening stock expiry', 120); await shot(page, 'p-opening-stock-page')
  await go(page, '/#/inventory/items'); await page.getByRole('button', { name: 'New item' }).click()
  const d = drawer(page); await d.getByTestId('item-form-tab-tracking').click(); await d.getByTestId('item-batch').check(); await d.locator('.check-row', { hasText: /expir/i }).locator('input').first().check(); await d.getByTestId('item-form-tab-opening').click()
  await fits(page, d.getByTestId('item-os-exp-0'), 'item opening expiry', 120); await shot(page, 'p-item-opening-batch')
})

test('sales adds a customer in the popup: the message does not cover its Save', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/quotations'); await page.getByRole('button', { name: /New quotation/ }).first().click()
  await page.getByTestId('so-customer').or(page.getByTestId('qn-customer')).first().selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last(); await pop.getByTestId('party-name').fill(`Phone Popup ${n}`); await pop.getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Trade licence expiry'); await pop.getByTestId('party-licence-expiry').scrollIntoViewIfNeeded(); await fits(page, pop.getByTestId('party-licence-expiry'), 'licence expiry', 200)
  await apart(toast(page), pop.getByTestId('party-save'), 'the message is clear of Save'); await shot(page, 'p-popup-licence')
})

test('owner sets the days: On and Off sit in the same place on every row', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/assist')
  const right: number[] = []
  for (const id of ['licenceExpiry', 'staffDocs', 'batchExpiry', 'quoteExpiry', 'lcExpiry', 'missingExpiry']) { const s = page.getByTestId(`as-${id}`).locator('.seg'); await fits(page, s, id); right.push(Math.round((await box(s)).x)) }
  await shot(page, 'p-settings'); expect(new Set(right), String(right)).toHaveProperty('size', 1); await noSideScroll(page)
})
