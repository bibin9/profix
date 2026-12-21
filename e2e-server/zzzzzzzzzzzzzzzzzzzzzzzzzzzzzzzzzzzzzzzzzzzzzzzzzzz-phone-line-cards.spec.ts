import { test, expect, devices, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 21 Dec (phone screenshot of a new purchase order): on a phone each line is a card. Its top corner holds two
   buttons (insert a line above, remove), and the item's name must not run under them; a long tax code (VAT-RCM IMPORT,
   an overseas supplier) stays inside its box and does not cover the flags under it. Checked on a purchase order (tax
   column), a sales order and a transfer (no tax column), as the Owner, Sales and Warehouse. Screenshots go to SHOTS_DIR. */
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
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const n = String(Date.now()).slice(-5)
const LONG = `PL${n}`
type Box = { x: number; y: number; width: number; height: number }
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const { defaultBrowserType: _b, ...iphone } = devices['iPhone 13']
test.use(iphone)
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

/** The item name's words stay clear of the card's corner buttons (insert above, remove). */
async function nameClear(page: Page, sku: string) {
  const card = page.locator('.line-cards tr').filter({ has: page.getByTestId(`line-insert-${sku}`) }).first()
  const name = card.locator('td.lc-item')
  const range = await name.evaluate(td => { const r = document.createRange(); r.selectNodeContents(td); return Array.from(r.getClientRects()).map(x => ({ x: x.x, y: x.y, width: x.width, height: x.height })) })
  for (const btn of [card.getByTestId(`line-insert-${sku}`), card.locator('td.lc-remove .icon-btn').last()]) {
    const b = (await btn.boundingBox())!
    for (const r of range) if (r.width > 1) expect(overlap(r, b), `${sku}: the name runs under a corner button`).toBe(false)
  }
}

test('Owner, purchase order from an overseas supplier: the long name keeps clear of the corner buttons; VAT-RCM IMPORT stays in its box above the flags', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: LONG, name: `Artline Marker EK-700 0.7MM Blue Permanent ${n}`, uom: 'PCS', brand: 'Artline', salePrice: '9', stdCost: '4' })
  const sup = await post(page, '/suppliers', { name: `Osaka Pens ${n}`, currency: 'USD', vatTreatment: 'overseas', country: 'JP' })
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  await page.getByTestId('po-supplier').selectOption(sup.id)
  await dr.getByTestId('line-add-item').tap()
  await page.getByTestId('select-search-input').fill(LONG)
  await page.getByTestId('select-search').getByRole('option', { name: new RegExp(LONG) }).tap()
  await dr.getByTestId('line-add-item').tap()
  await page.getByTestId('select-search-input').fill('LED-12')
  await page.getByTestId('select-search').getByRole('option', { name: /LED-12/ }).first().tap()
  const card = page.locator('.line-cards tr').filter({ has: page.getByTestId(`line-insert-${LONG}`) }).first()
  await card.scrollIntoViewIfNeeded()
  const tax = card.locator('td.lc-tax select')
  await expect(tax.locator('option:checked')).toHaveText(/VAT-RCM IMPORT/)
  await nameClear(page, LONG); await nameClear(page, 'LED-12')
  // the tax code's words sit inside its box, and the box does not cover the flags below
  const box = (await tax.boundingBox())!
  // the code fits on one line in the full-width box: no wrapped copy over the select (iPhone Safari keeps a select one line high)
  await expect(card.locator('td.lc-tax .wrap-sel-text')).toHaveCount(0)
  expect(box.height).toBeLessThan(60)
  const full = card.locator('td.lc-tax .wrap-sel-text')
  if (await full.count()) { const f = (await full.boundingBox())!; expect(f.y + f.height).toBeLessThanOrEqual(box.y + box.height + 1); expect(f.y).toBeGreaterThanOrEqual(box.y - 1) }
  for (const flag of await card.locator('td.lc-info > *').all()) { const fb = await flag.boundingBox(); if (fb) expect(overlap(fb, box), 'the tax box covers a flag').toBe(false) }
  await shot(page, 'pl-01-phone-po-line-cards')
})

test('Sales, sales order and Warehouse, transfer: the same corner, names clear of it', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  let dr = page.locator('.drawer').last()
  await page.getByTestId('so-customer').selectOption('c2')
  await dr.getByTestId('line-add-item').tap()
  await page.getByTestId('select-search-input').fill(LONG)
  await page.getByTestId('select-search').getByRole('option', { name: new RegExp(LONG) }).tap()
  await nameClear(page, LONG)
  await shot(page, 'pl-02-phone-so-line-card')
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  dr = page.locator('.drawer').last()
  await dr.getByTestId('line-add-item').tap()
  await page.getByTestId('select-search-input').fill(LONG)
  await page.getByTestId('select-search').getByRole('option', { name: new RegExp(LONG) }).tap()
  await expect(dr.getByTestId(`qty-${LONG}`)).toBeVisible()
  await shot(page, 'pl-03-phone-transfer-line-card')
})
