import { test, expect, type Page } from '@playwright/test'

/* QA report, Test Case 8: PF8-012 (a master or transaction card says how many records its list has; Employees said 0 beside six
   people) and PF8-013 (search, open a result, close it, search again at once: the results stay). The normal Save workflow. */
test.use({ storageState: { cookies: [], origins: [] } })
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const OWN = 'Date palms by the creek 26'
const signIn = async (page: Page, who = 'layla') => {
  await page.context().clearCookies()
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: who === 'dxb.people' ? OWN : 'Profix-e2e-2026' } }); expect(r.status(), await r.text()).toBe(200)
}
const go = async (page: Page, to: string) => { await page.goto('about:blank'); await page.goto(`/#/${to}`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle').catch(() => {}) }
const badge = (page: Page, card: string) => page.getByTestId(card).locator('.ws-count')

/** An HR person of Dubai only: made once, with the starting password changed as they would do it. */
const branchPerson = async (page: Page) => {
  await signIn(page)
  const made = await page.request.post('/api/users', { data: { name: 'Dubai People', email: 'dxb.people@marwacoast.example', roleId: 'hr', branches: ['BR-DXB'], password: 'Temp-pass-2026' } })
  expect(made.status(), await made.text()).toBe(200)
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: 'dxb.people@marwacoast.example', password: 'Temp-pass-2026' } })).status()).toBe(200)
  const r = await page.request.post('/api/auth/change-password', { data: { current: 'Temp-pass-2026', next: OWN } }); expect(r.status(), await r.text()).toBe(200)
}
for (const who of ['layla', 'arjun', 'mariam', 'dxb.people']) {
  test(`PF8-012: ${who} reads the true number of people, departments, units and currencies, wide and on a phone`, async ({ page }) => {
    if (who === 'dxb.people') await branchPerson(page)
    await signIn(page, who)
    const staff = ((await (await page.request.get('/api/employees')).json()) as { rows: unknown[] }).rows.length
    const depts = ((await (await page.request.get('/api/departments')).json()) as { departments: unknown[] }).departments.length
    expect(staff).toBeGreaterThan(0)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      await go(page, 'masters/hr')
      await expect(badge(page, 'ms-open-employees')).toHaveText(String(staff))
      await expect(badge(page, 'ms-open-departments')).toHaveText(String(depts))
      await shot(page, `pf8-012-${who}-${width}`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1)
      await page.getByTestId('ms-open-employees').click()
      await expect(page.getByTestId('hr-headcount')).toContainText(String(staff))
      await expect(page.getByTestId('emp-list').locator('tbody tr')).toHaveCount(staff)
    }
  })
}

test('PF8-012: a new employee is counted after saving, and a role without HR gets no number of staff', async ({ page }) => {
  await signIn(page)
  const was = ((await (await page.request.get('/api/employees')).json()) as { rows: { branchId: string }[] }).rows
  await go(page, 'masters/home')
  await expect(badge(page, 'ms-open-employees')).toHaveText(String(was.length))
  for (const id of ['units', 'currencies']) expect(Number(await badge(page, `ms-open-${id}`).textContent()), id).toBeGreaterThan(5)
  const r = await page.request.post('/api/employees', { data: { name: 'Counted Person', nationality: 'UAE', department: 'Counting', designation: 'Counter', branchId: was[0]!.branchId, joinDate: '2026-12-01', basic: '3000', payMethod: 'cash', visaExpiry: '2028-01-01', eidExpiry: '2028-01-01', passportExpiry: '2030-01-01' } })
  expect(r.status(), await r.text()).toBe(200)
  await go(page, 'masters/home')
  await expect(badge(page, 'ms-open-employees')).toHaveText(String(was.length + 1))
  await signIn(page, 'aisha')
  expect(Object.keys((await (await page.request.get('/api/books/counts')).json()) as object)).not.toContain('employees')
  await go(page, 'masters/home')
  await expect(page.getByTestId('masters-home')).toBeVisible()
  await expect(page.getByTestId('ms-open-employees')).toHaveCount(0)
})

test('PF8-012: a transaction card counts what its list holds, and says no number where the list is not one of records', async ({ page }) => {
  await signIn(page)
  const emp = ((await (await page.request.get('/api/employees')).json()) as { rows: { id: string }[] }).rows[0]!
  const r = await page.request.post('/api/leaves', { data: { empId: emp.id, type: 'Annual', from: '2027-02-01', to: '2027-02-02', note: '' } })
  expect(r.status(), await r.text()).toBe(200)
  const n = ((await (await page.request.get('/api/leaves')).json()) as { rows: unknown[] }).rows.length
  await go(page, 'transactions/home')
  await expect(badge(page, 'tx-open-leave')).toHaveText(String(n))
  await expect(badge(page, 'tx-open-checkin')).toHaveCount(0)
  await expect(badge(page, 'tx-open-opening-stock')).toHaveCount(0)
  await shot(page, 'pf8-012-transactions-1440')
})

for (const [where, box] of [['reports/home', 'home-search'], ['inventory/items', 'global-search']] as const) {
  test(`PF8-013: search, open, close and search again at once, ten times over, from ${where}`, async ({ page }) => {
    await signIn(page)
    await go(page, where)
    const input = page.getByTestId(box), pop = page.locator('.search-pop')
    const words = ['LED-12', 'MCB-32', 'Al Majaz', 'Brightway']
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Control+k')
      await input.fill(words[i % 4]!)
      await expect(pop.getByRole('option').first()).toBeVisible()
      await page.keyboard.press('Enter')
      const panel = page.locator('aside.drawer').last()
      await expect(panel).toBeVisible()
      // close, Ctrl+K and type within the moment the box used to close itself
      await panel.locator('button[aria-label^="Close"]').first().click()
      await page.keyboard.press('Control+k')
      await input.fill(words[(i + 1) % 4]!)
      await page.waitForTimeout(400)
      await expect(input).toBeFocused()
      await expect(pop.getByRole('option').first(), `round ${i + 1}`).toBeVisible()
      if (i === 0) await shot(page, `pf8-013-${box}`)
      await page.keyboard.press('Escape')
      await expect(pop).toHaveCount(0)
    }
  })
}

test('PF8-013: leaving the search and coming straight back keeps the results; really leaving closes them; the mouse still opens one', async ({ page }) => {
  await signIn(page)
  await go(page, 'inventory/items')
  const input = page.getByTestId('global-search'), pop = page.locator('.search-pop')
  await input.fill('LED')
  await expect(pop.getByRole('option').first()).toBeVisible()
  await input.evaluate((e: HTMLInputElement) => { e.blur(); e.focus() })
  await page.waitForTimeout(400)
  await expect(pop).toBeVisible()
  await page.locator('main h1').first().click()
  await expect(pop).toHaveCount(0)
  await input.click()
  await expect(pop).toBeVisible()
  await pop.getByRole('option').first().click()
  await expect(page.locator('aside.drawer').last()).toBeVisible()
  await expect(input).toHaveValue('')
})
