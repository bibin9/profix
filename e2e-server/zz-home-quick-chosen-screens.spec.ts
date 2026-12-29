import { test, expect, type Page } from '@playwright/test'

/* 28 Dec: a role given screens one by one had no quick buttons on Home, even when it buys, sells and receives. It now
   has the ones its rights on each screen allow; a role that only views has none; roles with module rights are unchanged. */
const ALL = ['view', 'create', 'post', 'export'], START = 'Temp-pass-2026', OWN = 'Own-pass-2026x', SHOTS = process.env.SHOTS_DIR
const WHO = {
  buyer: { perms: { sales: ALL, inventory: ALL, procurement: ALL, reports: ['view', 'export'], 'crm:customers': ALL, 'crm:suppliers': ALL }, bar: ['goods-receipt', 'transfer', 'purchase-order'], more: ['material-issue', 'purchase-return'] },
  viewer: { perms: { 'sales:orders': ['view'], 'sales:quotations': ['view'], 'inventory:stock': ['view'], reports: ['view'] }, bar: [], more: [] },
  // makes quotations but only looks at sales orders: the right on one screen gives no button for the other
  quoter: { perms: { 'sales:quotations': ['view', 'create'], 'sales:orders': ['view'], reports: ['view'] }, bar: ['quotation'], more: [] },
}
const signIn = async (page: Page, email: string, password: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email, password } })).status()).toBe(200)
}
for (const [who, w] of Object.entries(WHO)) test(`home quick buttons: ${who}`, async ({ page }) => {
  await page.goto('/')
  await signIn(page, 'layla@marwacoast.example', 'Profix-e2e-2026')
  const email = `hq-${who}@marwacoast.example`, role = `qa-hq-${who}`
  const r = await page.request.put(`/api/roles/${role}`, { data: { name: `Home ${who}`, description: 'Chosen screens', perms: w.perms } })
  expect(r.status(), await r.text()).toBe(200)
  const u = await page.request.post('/api/users', { data: { email, name: `Home ${who}`, roleId: role, branches: ['BR-DXB'], password: START } })
  expect(u.status(), await u.text()).toBe(200)
  await signIn(page, email, START)
  const c = await page.request.post('/api/auth/change-password', { data: { current: START, next: OWN } })
  expect(c.status(), await c.text()).toBeLessThan(300)
  await signIn(page, email, OWN)
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto('/#/reports/home'); await page.reload()
    await expect(page.getByTestId('home-customize')).toBeVisible({ timeout: 20_000 })
    const phone = width < 640, bar = phone ? w.bar.slice(0, 1) : w.bar, more = phone ? [...w.bar.slice(1), ...w.more] : w.more
    await expect(page.locator('.hd-quick:not(.hd-more-btn)')).toHaveCount(bar.length)
    for (const id of bar) await expect(page.getByTestId(`home-quick-${id}`)).toBeVisible()
    await expect(page.getByTestId('home-quick-more')).toHaveCount(more.length ? 1 : 0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/330-home-quick-${who}-${width}.png` })
    if (more.length) {
      await page.getByTestId('home-quick-more').click()
      const list = page.getByTestId('home-quick-more-list')
      await expect(list.locator('button')).toHaveCount(more.length)
      for (const id of more) await expect(list.getByTestId(`home-quick-more-${id}`)).toBeVisible()
      await page.keyboard.press('Escape')
    }
  }
  // every button on the header opens its form
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const id of w.bar) {
    await page.goto('/#/reports/home'); await page.reload()
    await page.getByTestId(`home-quick-${id}`).click()
    await expect(page.locator('[role="dialog"]').first()).toBeVisible()
    await expect(page.getByText('No access', { exact: true })).toHaveCount(0)
  }
})
