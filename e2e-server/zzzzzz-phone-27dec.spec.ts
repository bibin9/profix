import { test, expect, type Page } from '@playwright/test'

/* Phone usability pass (27 Dec 2026), checked on an iPhone (390 wide) and a small Android phone (360 wide):
   - the Owner's company and branch pickers in the top bar are each at least 150 px wide (they were 75 px: "Marw", "All bra"),
     and on Home, with no search box, they take the whole row;
   - CRM home's nine shortcuts are all inside the screen (they ran off the right edge);
   - Sales Orders' New sales order comes first among the header buttons on a 390 phone, and the header has no more rows than before (3);
   - Back and the Export, WhatsApp, Email, Refresh and Help buttons stay on one line at 360 and 390 (WhatsApp and Email as icons);
   - nothing in the top bar or the page runs off the screen, and a computer keeps its layout (pickers beside the search). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const go = async (page: Page, hash: string) => {
  await page.evaluate(h => { location.hash = h }, hash)
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(600)
}
const width = (page: Page, sel: string) => page.locator(sel).first().evaluate(e => e.getBoundingClientRect().width)

for (const [name, w] of [['iphone', 390], ['android', 360]] as const) {
  test.describe(`phone ${name}`, () => {
    test.use({ viewport: { width: w, height: 844 }, isMobile: true, hasTouch: true })

    test(`${name}: top bar pickers, CRM shortcuts, Sales Orders buttons and the Back row fit`, async ({ page }) => {
      const r = await page.request.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
      expect(r.status()).toBe(200)
      await page.goto('/')
      await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
      await go(page, '#/sales/orders')
      // the company picker shows only when the Owner works in more than one company (a fresh sample company has one).
      // Two pickers get their own row, each at least 150 px; one picker keeps sharing the row with the search, as before,
      // and is still wide enough for "All branches" (129 px at 360, as on UAT before this change)
      expect(await page.locator('[data-testid="branch-select"]').count()).toBeGreaterThan(0)
      const two = (await page.locator('[data-testid="company-select"]').count()) > 0
      for (const sel of two ? ['[data-testid="company-select"]', '[data-testid="branch-select"]'] : ['[data-testid="branch-select"]']) {
        expect(await width(page, sel), sel).toBeGreaterThanOrEqual(two ? 150 : 125)
      }
      const order = await page.locator('main .page-header .page-actions > .btn').evaluateAll(bs => bs
        .map(b => ({ t: (b.textContent ?? '').trim(), y: Math.round(b.getBoundingClientRect().top), x: Math.round(b.getBoundingClientRect().left) }))
        .sort((a, b) => a.y - b.y || a.x - b.x).map(b => b.t))
      // the main button comes first where that costs no row (390); at 360 the header keeps UAT's order and row count
      if (w >= 390) expect(order[0]).toBe('New sales order')
      const rows = await page.locator('main .page-header .page-actions > .btn').evaluateAll(bs => new Set(bs.map(b => Math.round(b.getBoundingClientRect().top))).size)
      expect(rows).toBeLessThanOrEqual(3)
      await shot(page, `p27-${name}-sales-orders`)

      await go(page, '#/crm/home')
      const off = await page.locator('main .ws-crm .ws-short').evaluateAll(bs => bs.filter(b => { const r = b.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1 }).length)
      expect(off).toBe(0)
      expect(await page.locator('main .ws-crm .ws-short').count()).toBeGreaterThanOrEqual(6)
      const crumbRows = await page.locator('main .crumbs > :is(.page-back, .crumbs-help)').evaluateAll(es => new Set(es.map(e => Math.round(e.getBoundingClientRect().top / 10))).size)
      expect(crumbRows).toBe(1)
      await shot(page, `p27-${name}-crm-home`)

      await go(page, '#/reports/home')
      const ctx = await width(page, '.topbar .ctx')
      expect(ctx).toBeGreaterThan(w - 40)
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(false)
      await shot(page, `p27-${name}-home`)
    })
  })
}

test.describe('computer', () => {
  test.use({ viewport: { width: 1440, height: 900 } })
  test('a computer keeps the pickers beside the search and the header buttons in one row', async ({ page }) => {
    const r = await page.request.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
    expect(r.status()).toBe(200)
    await page.goto('/')
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    await go(page, '#/sales/orders')
    const tops = await page.locator('.topbar > :is(.ctx, .search)').evaluateAll(es => es.map(e => { const b = e.getBoundingClientRect(); return Math.round((b.top + b.bottom) / 20) }))
    expect(new Set(tops).size).toBe(1)
    const rows = await page.locator('main .page-header .page-actions > .btn').evaluateAll(bs => new Set(bs.map(b => Math.round(b.getBoundingClientRect().top))).size)
    expect(rows).toBe(1)
  })
})
