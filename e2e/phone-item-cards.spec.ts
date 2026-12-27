import { test, expect, type Page } from '@playwright/test'

/* Client, 26 Dec: item lists on a document read as cards on a phone, never a table that slides sideways (the documents the
   server build is tested on are in e2e-server/zzzzzz-phone-item-cards.spec.ts). */
const SHOTS = process.env.SHOTS_DIR
test.use({ viewport: { width: 390, height: 844 } })
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })
const sliding = (page: Page) => page.locator('.drawer').last().evaluate(el => [...el.querySelectorAll<HTMLElement>('table.dt')].filter(t => t.getBoundingClientRect().height > 2 && !t.closest('details:not([open])') && t.scrollWidth > t.clientWidth + 1).map(t => t.querySelector('thead')?.textContent ?? ''))

for (const [name, url, row] of [['material-request', '/#/procurement/requests', /MR-/], ['bom', '/#/manufacturing/boms', /BOM-/], ['work-order', '/#/manufacturing/work-orders', /WO-/], ['project', '/#/projects/list', /PRJ-/]] as const) {
  test(`${name}: its lines are cards on a phone`, async ({ page }) => {
    if (url.includes('manufacturing')) { // switched off for a trading company until its Company Profile says it also makes things
      await page.goto('/#/settings/company'); const b = page.getByTestId('industry-manufacturing')
      await b.click(); await expect(b).toHaveAttribute('aria-pressed', 'true')
    }
    await page.goto(url)
    await page.locator('.content table.dt tbody tr').filter({ hasText: row }).first().locator('td').first().click()
    const cards = page.locator('.drawer').last().locator('table.dt.dt-stack').first()
    await expect(cards).toBeVisible()
    expect(await cards.locator('tbody tr').first().evaluate(e => getComputedStyle(e).display)).toBe('block')
    if (SHOTS) { await cards.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/demo-${name}.png` }) }
    expect(await sliding(page)).toEqual([])
  })
}

test('opening stock: its lines are cards on a phone', async ({ page }) => {
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'item', sku: 'LED-12' }))}#/home`)
  await page.locator('.drawer').last().getByText(/^OPN-/).first().click()
  const panel = page.locator('.drawer').last(); await expect(panel.locator('h2').first()).toContainText('Opening stock')
  const cards = panel.locator('table.dt.dt-stack').first(); await expect(cards.locator('td[data-stack-label="Unit cost"]').first()).toBeVisible()
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/demo-opening-stock.png` }) }
  expect(await sliding(page)).toEqual([])
})

test('a dollar journal: its amounts in both currencies are cards on a phone', async ({ page }) => {
  await page.goto('/#/finance/journal'); await page.getByRole('button', { name: /New/ }).first().click()
  await page.getByTestId('jv-currency').selectOption('USD'); await page.getByTestId('jv-rate').fill('3.6725')
  await page.getByTestId('jv-memo').fill('USD software subscription accrual'); await page.getByTestId('jv-dr-0').fill('1250.50'); await page.getByTestId('jv-cr-1').fill('1250.50')
  await page.getByTestId('jv-save').click()
  const cards = page.getByTestId('jv-fx-lines'); await expect(cards.locator('td[data-stack-label="Debit (USD)"]').first()).toBeVisible()
  if (SHOTS) { await cards.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/demo-journal-usd.png` }) }
  expect(await sliding(page)).toEqual([])
})
