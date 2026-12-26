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
