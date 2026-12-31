import { test, expect, type Page, type Locator } from '@playwright/test'

/* 30 Dec (client): "wherever a customer, supplier or item name is shown, show it in full, properly aligned, not going half
   inside; full on mouse over too, and full in the text boxes". Very long names in the lists, documents, forms and boxes, on
   a desktop and a phone: nothing is cut, no name pushes the other columns off the screen, and pointing at a box gives the
   whole name. */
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
const N = '730281'
test.describe.configure({ mode: 'serial' })
const CUST = `Al Noor ${N} Electromechanical Works and Building Maintenance Establishment, Sole Proprietorship`
const SUPP = `Gulf Lines ${N} International Trading and Construction Materials Company LLC, Abu Dhabi Branch`
const ITEM = `Panel ${N} Heavy Duty Industrial Grade, Halogen Free, Grey RAL 7035, Made in United Arab Emirates`
const SKU = `NIF-${N}`
/** the element shows the whole name inside its own box, and its box is inside the window */
const whole = async (el: Locator, name: string) => {
  await expect(el).toContainText(name)
  const m = await el.evaluate(e => { const r = e.getBoundingClientRect(); return { over: e.scrollWidth - e.clientWidth, right: r.right, left: r.left, win: innerWidth, dots: getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1 } })
  expect(m.dots).toBe(false)
  expect(m.over).toBeLessThanOrEqual(1)
  expect(m.left).toBeGreaterThanOrEqual(-1)
  expect(m.right).toBeLessThanOrEqual(m.win + 1)
}
let orderNo = ''

test('Owner: long customer, supplier and item names are saved', async ({ page }) => {
  await signIn(page, 'layla')
  const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.ok(), await r.text()).toBe(true); return r.json() }
  const c = await post('/customers', { name: CUST, contact: 'Huda', phone: `0503${N}`, email: `huda${N}@noor.example`, city: 'Dubai', creditDays: 30 })
  await post('/suppliers', { name: SUPP, city: 'Dubai', phone: '+971 6 555 0102', creditDays: 30 })
  await post('/items', { brand: 'Generic', sku: SKU, name: ITEM, uom: 'PCS', salePrice: '45', stdCost: '20' })
  const o = await post('/sales-orders', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: SKU, qty: '2', unitPrice: '45' }] })
  orderNo = o.orderNo ?? o.no ?? o.docNo
  expect(orderNo).toBeTruthy()
})

for (const who of ['layla', 'arjun']) test(`${who}: the sales order list keeps the long name in its column, and every column after it on the screen`, async ({ page }) => {
  await signIn(page, who)
  await page.goto('/#/sales/orders')
  const row = page.locator('tr', { hasText: orderNo }).first()
  const cell = row.locator('td', { hasText: CUST })
  await whole(cell, CUST)
  const over = await page.locator('.table-wrap').first().evaluate(e => e.scrollWidth - e.clientWidth)
  expect(over, 'the list does not run off its card').toBeLessThanOrEqual(1)
  await shot(page, `nf-01-orders-${who}`)
})

test('masters: the customer, supplier and item lists show the long names in full', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [route, name] of [['masters/customers', CUST], ['masters/suppliers', SUPP], ['masters/items', ITEM]] as const) {
    await page.goto('/#/' + route)
    await page.locator('#main .list-search input').first().fill(N)
    const cell = page.locator('td', { hasText: name }).first()
    await whole(cell, name)
    await shot(page, `nf-02-${route.split('/')[1]}`)
  }
})

test('forms: the customer box is wide enough, shows the whole name, and pointing at it gives the name', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  const box = page.getByTestId('enq-customer')
  const id = await box.locator('option', { hasText: CUST }).getAttribute('value')
  await box.selectOption(id!)
  await whole(page.getByTestId('enq-customer-full'), CUST)
  expect((await box.boundingBox())!.width).toBeGreaterThan(300)
  await box.hover()
  await expect(page.getByTestId('cut-tip')).toHaveText(CUST)
  await shot(page, 'nf-03-enquiry-box')
})

test('a text box with a long name shows all of it, and is still an ordinary box to type in', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.locator('#main .list-search input').first().fill(N)
  await page.locator('tr', { hasText: CUST }).first().click()
  await page.getByRole('button', { name: /^Edit/ }).first().click()
  const box = page.getByTestId('party-name')
  await expect(box).toHaveValue(CUST)
  await whole(page.getByTestId('party-name-full'), CUST)
  const tall = (await box.boundingBox())!.height
  expect(tall).toBeGreaterThan(50)
  await box.scrollIntoViewIfNeeded()
  await shot(page, 'nf-04-phone-name-box')
  // typing: the full-name layer steps aside, the box keeps its height, and what is typed is the value
  await box.click()
  await expect(page.getByTestId('party-name-full')).toBeHidden()
  await box.press('End'); await box.pressSequentially(' X')
  await expect(box).toHaveValue(`${CUST} X`)
  await box.fill('Short name')
  await expect(page.getByTestId('party-name-full')).toHaveCount(0)
})

test('phone: the order list and the order show the long names inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  const row = page.locator('tr', { hasText: orderNo }).first()
  await whole(row.locator('td', { hasText: CUST }), CUST)
  await row.scrollIntoViewIfNeeded()
  await shot(page, 'nf-05-phone-orders')
  await row.click()
  await expect(page.locator('.drawer').last()).toContainText(ITEM)
  await whole(page.locator('.drawer').last().locator('td', { hasText: ITEM }).first(), ITEM)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'nf-06-phone-order')
})

/* 31 Dec (client): "Customer Impo" in the Customer box over the Summarized Sales Report. A name picked in a report's filter box
   shows whole at once, while the box is still the one in use. */
for (const [size, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) test(`${size}: a name picked in a report's filter box shows in full`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h })
  await signIn(page, 'layla')
  await page.goto('/#/reports/report-explorer/lib-selling-summarized-sales-report')
  const box = page.getByTestId('rb-r-customer')
  await expect(page.getByTestId('rb-read')).toBeAttached()
  if (!await box.isVisible()) await page.getByTestId('rb-bar-filters').click()
  // picked from the box's own suggestions, as the browser does it
  const pick = (name: string) => box.evaluate((e: HTMLInputElement, v) => {
    e.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(e, v)
    e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }))
  }, name)
  await pick('Customer Import test')
  await expect(box).toBeFocused()
  // it fits on its line, with room for the arrow
  await expect.poll(() => box.evaluate((e: HTMLInputElement) => {
    const cs = getComputedStyle(e), c = document.createElement('canvas').getContext('2d')!
    c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    return e.offsetWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - c.measureText(e.value).width
  })).toBeGreaterThan(18)
  await shot(page, `nf-07-filter-short-${size}`)
  await pick(CUST)
  const full = page.getByTestId('rb-r-customer-full')
  await whole(full, CUST)
  await expect.poll(async () => { const a = (await full.boundingBox())!, b = (await box.boundingBox())!; return a.height <= b.height + 1 && a.width <= b.width + 1 }).toBe(true)
  await shot(page, `nf-08-filter-long-${size}`)
  // typing goes on as in any box
  await box.press('End'); await box.pressSequentially('Z')
  await expect(full).toBeHidden()
  await expect(box).toHaveValue(`${CUST}Z`)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})
