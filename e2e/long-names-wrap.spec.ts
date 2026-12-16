import { test, expect, type Page } from '@playwright/test'

/* 16 Dec client feedback: a long customer, supplier or item name wraps onto more lines and shows in full in its box,
   instead of being cut off and shown only on hover; a short name stays on one line. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })
const LONG = 'Marwa Coast Electrical Abu Dhabi LLC (group)'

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
