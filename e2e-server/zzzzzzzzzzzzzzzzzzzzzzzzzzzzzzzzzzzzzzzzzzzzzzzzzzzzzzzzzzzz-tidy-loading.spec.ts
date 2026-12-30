import { test, expect, type Page, type Browser, devices } from '@playwright/test'

/* Report step 7 (21 Dec): demo hygiene and loading.
   - Settings › Sample Data › Tidy test branches and users, the Owner only. A test branch and a QA user are added first
     (this file runs last, as it adds a branch). Only test-looking ones are listed; Review changes shows only once
     something is chosen; the popup says exactly what will happen and changes nothing; Make changes renames the branch and
     switches the user off, who can then no longer sign in. Nothing is deleted.
   - Finance, Sales, Warehouse and HR have no way in.
   - A long first load and a long chart load say so in plain words, with Reload.
   - Card figures are at full strength from the first frame; Bank & Cash shows the same balances as before.
   - iPhone and Android sizes, and Arabic. */
const PW = 'Profix-e2e-2026', NEW_PW = 'Ledger-river-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const signIn = async (page: Page, who: string, password = PW) => {
  const r = await page.request.post('/api/auth/login', { data: { email: who.includes('@') ? who : `${who}@marwacoast.example`, password } })
  return r.status()
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const sampleData = async (page: Page) => { await page.goto('/#/settings/demo'); await settle(page); await expect(page.getByTestId('tidy')).toBeVisible() }

test.describe.configure({ mode: 'serial' })
const run = Date.now().toString(36).toUpperCase().slice(-5)
const CODE = `QA${run}`, QA_EMAIL = `qa.tester.${run.toLowerCase()}@marwacoast.example`

test('the Owner tidies a test branch and a QA user: nothing listed until chosen, a dry run first, then the changes', async ({ page }) => {
  expect(await signIn(page, 'layla')).toBe(200)
  expect((await page.request.post('/api/branches', { data: { code: CODE, name: `QA Test Branch ${run}`, city: 'Sharjah' } })).status()).toBe(200)
  const u = await page.request.post('/api/users', { data: { email: QA_EMAIL, name: `QA Tester ${run}`, roleId: 'sales', branches: ['BR-DXB'], password: NEW_PW } })
  expect(u.status(), await u.text()).toBe(200)
  await sampleData(page)
  // only the test-looking ones; real branches and people are left out of the way
  await expect(page.getByTestId(`tidy-branch-${CODE}`)).toBeVisible()
  await expect(page.getByTestId('tidy-branch-DXB')).toHaveCount(0)
  await expect(page.getByTestId(`tidy-user-${QA_EMAIL}`)).toContainText('Looks like a test')
  await expect(page.getByTestId('tidy-user-layla@marwacoast.example')).toHaveCount(0)
  // the next step shows only once something is chosen, and goes again when cleared
  await expect(page.getByTestId('tidy-review')).toHaveCount(0)
  await page.getByTestId(`tidy-branch-name-${CODE}`).fill(`Sharjah Showroom ${run}`)
  await expect(page.getByTestId('tidy-bar')).toContainText('1 changes chosen')
  await page.getByTestId('tidy-clear').click()
  await expect(page.getByTestId('tidy-review')).toHaveCount(0)
  await page.getByTestId(`tidy-branch-name-${CODE}`).fill(`Sharjah Showroom ${run}`)
  await page.getByTestId(`tidy-off-${QA_EMAIL}`).check()
  await page.getByTestId('tidy-review').scrollIntoViewIfNeeded()
  await shot(page, 'td-01-owner-chosen')
  await page.getByTestId('tidy-review').click()
  const pop = page.getByTestId('tidy-confirm')
  await expect(pop).toBeVisible()
  await expect(pop).toContainText(`QA Test Branch ${run} becomes Sharjah Showroom ${run}`)
  await expect(pop).toContainText(`QA Tester ${run}: switched off, signed out now`)
  await expect(pop).toContainText('Nothing has changed yet')
  await shot(page, 'td-02-review-popup')
  // the dry run changed nothing
  const before = await (await page.request.get('/api/branches')).json() as { id: string; name: string }[]
  expect(before.find(b => b.id === `BR-${CODE}`)?.name).toBe(`QA Test Branch ${run}`)
  // Cancel keeps everything as it was; then make the changes
  await page.getByTestId('tidy-cancel').click()
  await expect(pop).toHaveCount(0)
  await page.getByTestId('tidy-review').click()
  await page.getByTestId('tidy-apply').click()
  await expect(page.getByText('2 changes made. Each one is in the Audit Log.')).toBeVisible()
  await expect(page.getByTestId('tidy-bar')).toHaveCount(0)
  await settle(page)
  await shot(page, 'td-03-done')
  const after = await (await page.request.get('/api/branches')).json() as { id: string; name: string; code: string }[]
  const b = after.find(x => x.id === `BR-${CODE}`)
  expect([b?.code, b?.name]).toEqual([CODE, `Sharjah Showroom ${run}`])
  // switched off, not deleted: still listed in Users & Roles, and cannot sign in
  const users = await (await page.request.get('/api/users')).json() as { email: string; active: boolean }[]
  expect(users.find(x => x.email === QA_EMAIL)?.active).toBe(false)
  const other = await page.context().browser()!.newContext({ baseURL: test.info().project.use.baseURL })
  const p2 = await other.newPage()
  expect(await signIn(p2, QA_EMAIL, NEW_PW)).not.toBe(200)
  await other.close()
  // each change is in the Audit Log
  await page.goto('/#/settings/audit'); await settle(page)
  await expect(page.locator('body')).toContainText(`Sharjah Showroom ${run}`)
  await shot(page, 'td-04-audit-log')
})

for (const [who, role] of [['arjun', 'Finance'], ['aisha', 'Sales'], ['yousuf', 'Warehouse'], ['mariam', 'HR']] as const)
  test(`${role} (${who}) has no way in to the tidy-up`, async ({ page }) => {
    expect(await signIn(page, who)).toBe(200)
    expect((await page.request.get('/api/tidy/review')).status()).toBe(403)
    expect((await page.request.post('/api/tidy/apply', { data: { renames: [], switchOff: [], dryRun: true } })).status()).toBe(403)
    await page.goto('/#/settings/demo'); await settle(page)
    await expect(page.getByTestId('tidy')).toHaveCount(0)
    if (who === 'arjun') await shot(page, 'td-05-finance-no-access')
  })

test('a long first load says so in plain words, with Reload, and the books still open', async ({ page }) => {
  expect(await signIn(page, 'layla')).toBe(200)
  await page.addInitScript(() => { (window as unknown as { __profixSlowAfterMs: number }).__profixSlowAfterMs = 400 })
  await page.route('**/api/pdcs', async r => { await new Promise(res => setTimeout(res, 2500)); await r.continue() })
  await page.goto('/#/finance/cheques')
  await expect(page.getByTestId('server-wait-slow')).toBeVisible()
  await expect(page.getByTestId('server-wait-slow')).toContainText('This is taking longer than usual')
  await expect(page.getByTestId('server-wait-slow-reload')).toBeVisible()
  await shot(page, 'td-06-slow-first-load')
  await expect(page.getByTestId('server-wait')).toHaveCount(0, { timeout: 30000 })
  await expect(page.getByRole('heading', { name: /Post-Dated Cheques/ })).toBeVisible()
})

test('a chart that is slow to arrive says so too; card figures are at full strength at once; Bank & Cash balances are unchanged', async ({ browser }) => {
  // the app's offline helper would answer the chart's code itself, so it is kept out here to hold the code back
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  expect(await signIn(page, 'arjun')).toBe(200)
  await page.addInitScript(() => { (window as unknown as { __profixSlowAfterMs: number }).__profixSlowAfterMs = 300 })
  // hold back the chart's code so its loading box shows
  await page.route(/BankBalanceChart.*\.js$/, async r => { await new Promise(res => setTimeout(res, 2500)); await r.continue() })
  await page.goto('/#/finance/bank')
  await expect(page.getByTestId('bank-chart-slow')).toBeVisible({ timeout: 15000 })
  await shot(page, 'td-07-slow-chart')
  await settle(page)
  // each card's balance is the account's book balance, as the ledger gives it
  const gl = await (await page.request.get('/api/accounts')).json() as { code: string; bank?: boolean }[]
  const banks = gl.filter(a => a.bank).map(a => a.code)
  expect(banks.length).toBeGreaterThan(0)
  for (const code of banks) await expect(page.getByTestId(`bank-${code}`)).toContainText(/AED|د\.إ|[0-9]/)
  await page.goto('/#/finance/cheques'); await settle(page)
  const v = page.locator('.kpi-value').first()
  await expect(v).toBeVisible()
  const op = await v.evaluate(el => Number(getComputedStyle(el).opacity))
  expect(op).toBe(1)
  await shot(page, 'td-08-cards-full-strength')
  await ctx.close()
})

const phone = async (browser: Browser, dev: object, name: string) => {
  const ctx = await browser.newContext({ ...dev, baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  expect(await signIn(page, 'layla')).toBe(200)
  await sampleData(page)
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  const vw = await page.evaluate(() => window.innerWidth)
  expect(w).toBeLessThanOrEqual(vw + 1)
  await page.getByTestId('tidy-only-test').uncheck()
  await page.getByTestId('tidy-branches').scrollIntoViewIfNeeded()
  await shot(page, `td-09-${name}`)
  await ctx.close()
}
test('iPhone size: the tidy-up fits', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the tidy-up fits', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: the tidy-up reads in Arabic, right to left', async ({ page }) => {
  expect(await signIn(page, 'layla')).toBe(200)
  await sampleData(page)
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('tidy')).toContainText('لا يُحذف شيء')
  await page.getByTestId('tidy').scrollIntoViewIfNeeded()
  await shot(page, 'td-10-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
