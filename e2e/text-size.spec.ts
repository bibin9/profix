import { test, expect, type Page } from '@playwright/test'

/* 27 Dec: every step of Text size is larger than the one before it in every look, it reaches the big figures and the
   chart labels, and larger text keeps the Status column of the everyday lists in view. */
const SIZES = ['smaller', 'small', 'normal', 'large', 'larger'] as const
async function open(page: Page, hash: string, prefs: Record<string, unknown>) {
  await page.addInitScript(() => sessionStorage.setItem('qanat.auth', 'u1'))
  await page.goto('/#/masters')
  await expect(page.getByTestId('masters-home')).toBeVisible()
  await page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), prefs)
  await page.goto(`/${hash}`)
  await page.reload()
}
const px = (page: Page, sel: string) => page.locator(sel).first().evaluate(e => parseFloat(getComputedStyle(e).fontSize))
async function pick(page: Page, id: string) {
  await page.getByTestId('user-menu').click()
  await page.getByTestId(`text-size-${id}`).click()
  await expect(page.getByTestId(`text-size-${id}`)).toHaveClass(/\bon\b/)
  await page.keyboard.press('Escape')
}

for (const look of [undefined, 'midnight', 'classic']) test(`the five text sizes go up step by step, look ${look ?? 'standard'}`, async ({ page }) => {
  await open(page, '#/sales/orders', { look })
  await expect(page.locator('.dt tbody td').first()).toBeVisible()
  const cell: number[] = [], button: number[] = []
  for (const s of SIZES) { await pick(page, s); cell.push(await px(page, '.dt tbody td')); button.push(await px(page, '.page-header .btn-primary')) }
  for (const list of [cell, button]) for (let i = 1; i < list.length; i++) expect(list[i]!, `${SIZES[i]} above ${SIZES[i - 1]}: ${list.join(', ')}`).toBeGreaterThan(list[i - 1]!)
})

test('Company Insights: the title, the big figures and the chart labels follow the text size', async ({ page }) => {
  await open(page, '#/reports/insights', {})
  const what = ['.insights .page-header h1', '.insights .kpi-value', '.insights .recharts-surface text[font-size]', '.insights .recharts-legend-item-text']
  await expect(page.locator(what[2]!).first()).toBeVisible()
  const at = async (s: string) => { await pick(page, s); return Promise.all(what.map(w => px(page, w))) }
  const small = await at('smaller'), normal = await at('normal'), large = await at('larger')
  what.forEach((w, i) => { expect(small[i]!, w).toBeLessThan(normal[i]!); expect(large[i]!, w).toBeCloseTo(normal[i]! * 1.2, 0) })
})

test('the largest text keeps the last column of the sales and purchase lists in view', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1440, 'a narrower window scrolls the list sideways')
  for (const hash of ['#/sales/orders', '#/sales/invoices', '#/sales/quotations', '#/sales/enquiries', '#/procurement/orders']) {
    await open(page, hash, { textSize: 'larger' })
    const table = page.locator('.dt').first()
    await expect(table.locator('tbody td').first()).toBeVisible()
    expect(await table.evaluate(t => t.parentElement!.scrollWidth - t.parentElement!.clientWidth), hash).toBeLessThanOrEqual(1)
  }
})
