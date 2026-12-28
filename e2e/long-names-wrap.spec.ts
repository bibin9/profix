import { test, expect, type Page } from '@playwright/test'

/* 16 Dec client feedback: a long customer, supplier or item name wraps onto more lines and shows in full in its box,
   instead of being cut off and shown only on hover; a short name stays on one line. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })
const LONG = 'Delmon Electrical Abu Dhabi LLC (group)'

for (const [w, h] of [[390, 844], [1000, 900], [1280, 900]] as const) test(`long names show in full at ${w}px: customer box and item line wrap, short names stay one line`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h })
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  const dlg = page.getByRole('dialog')
  const cust = dlg.locator('.ms-pick').first()
  // a short name: no overlay, the select shows it on one line
  await cust.locator('select').selectOption({ label: 'Qasba Retail Fit-Out' })
  await expect(cust.locator('.ms-sel-text')).toHaveCount(0)
  await cust.locator('select').selectOption({ label: LONG })
  const full = cust.locator('.ms-sel-text')
  if (w < 761) {
    // the phone box is narrower than the name: it shows in full on two lines, and clicks still reach the list
    await expect(full).toHaveText(LONG)
    const box = await full.boundingBox()
    expect(box!.height).toBeGreaterThan(36)
    const sel = await cust.locator('select').boundingBox()
    expect(sel!.height).toBeGreaterThanOrEqual(box!.height - 2)
    expect(await full.evaluate(e => getComputedStyle(e).pointerEvents)).toBe('none')
  } else {
    await expect(full).toHaveCount(0)
  }
  await page.getByTestId('line-add-item').click()
  await page.getByTestId('select-search').getByRole('option', { name: /^DBA-12 ·/ }).click()
  const item = dlg.locator('td.lc-item').first()
  await expect(item).toContainText('Distribution Board 12 Way, wired and tested')
  // the whole name is visible: nothing clipped, no "…"
  expect(await item.evaluate(e => [getComputedStyle(e).whiteSpace, getComputedStyle(e).textOverflow, e.scrollWidth <= e.clientWidth + 1])).toEqual(['normal', 'clip', true])
  await item.scrollIntoViewIfNeeded()
  await shot(page, `long-names-wrap-${w}`)
})

// (since Calibri became the standard font the text wraps at every width)
// the unit box beside a quantity wraps the same way, keeps its place and width, and stays centred on the quantity row
// on a phone the unit has a row of its own, where the whole text fits in the box: nothing is laid over it
for (const [w, h, wraps] of [[390, 844, false], [1000, 900, true], [1440, 900, true]] as const) test(`a long unit (BOX = 2400 PCS) shows in full at ${w}px without moving the quantity row`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h })
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await page.getByTestId('line-add-item').selectOption({ label: '+ New item…' })
  const itf = page.getByRole('dialog', { name: 'New item' })
  await itf.getByLabel('SKU').fill('CBL-TIE-24')
  await itf.getByLabel('Item name').fill('Cable tie 200 mm, black')
  await itf.getByLabel('List price (AED)').fill('0.5')
  await page.getByTestId('iu-add').click()
  await page.getByTestId('iu-uom-0').selectOption('BOX')
  await page.getByTestId('iu-factor-0').fill('2400')
  await page.getByTestId('item-sell-uom').selectOption('BOX')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const unit = page.getByTestId('uom-CBL-TIE-24')
  await expect(unit).toHaveValue('BOX')
  const full = page.getByTestId('uom-CBL-TIE-24-full')
  if (!wraps) { await expect(full).toHaveCount(0); expect((await unit.boundingBox())!.width).toBeGreaterThan(160); await shot(page, `long-unit-wrap-${w}`); return }
  await expect(full).toHaveText('BOX = 2400 PCS')
  const [u, f, q] = [await unit.boundingBox(), await full.boundingBox(), await page.getByTestId('qty-CBL-TIE-24').boundingBox()]
  // the full text sits inside the unit box, and the box is centred on the quantity box beside it
  expect(f!.x).toBeGreaterThanOrEqual(u!.x - 1); expect(f!.x + f!.width).toBeLessThanOrEqual(u!.x + u!.width + 1)
  expect(f!.y).toBeGreaterThanOrEqual(u!.y - 1); expect(f!.y + f!.height).toBeLessThanOrEqual(u!.y + u!.height + 1)
  expect(Math.abs((u!.y + u!.height / 2) - (q!.y + q!.height / 2))).toBeLessThanOrEqual(2)
  // the list still opens and changes the unit
  await unit.selectOption('PCS')
  await expect(full).toHaveCount(0)
  await unit.scrollIntoViewIfNeeded()
  await unit.selectOption('BOX')
  await expect(full).toBeVisible()
  await shot(page, `long-unit-wrap-${w}`)
})
