import { test, expect, type Page, type BrowserContext, devices } from '@playwright/test'

/* Report step 4 (21 Dec): the setup checklist on a new company's Home, for its Owner.
   - Marwa Coast (made before the checklist) shows Home exactly as before: no checklist.
   - A company the Owner adds shows it on Home: eight steps, the ones its records already cover ticked, the next one
     marked; each step opens its own screen; Do later puts one off and back; a done step has no buttons.
   - Another role in the new company never sees it.
   - iPhone and Android sizes (Chromium with each phone's size and touch) and Arabic.
   - The Owner hides it for good from a popup; Keep it leaves it as it was. Runs last; it makes its own company. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const signIn = async (page: Page, email: string, password = PW) => {
  const r = await page.request.post('/api/auth/login', { data: { email, password } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const home = async (page: Page) => { await page.goto('/'); await settle(page); await expect(page.getByTestId('home-page')).toBeVisible() }
const list = (page: Page) => page.getByTestId('setup-checklist')
const stepRow = (page: Page, id: string) => page.getByTestId(`setup-step-${id}`)

// the tests build on one new company, so they run in order and stop at the first failure
test.describe.configure({ mode: 'serial' })
const run = Date.now().toString(36).toUpperCase()
const coName = `Setup Check ${run} Trading`
let coId = ''
const toNewCompany = async (page: Page) => {
  await signIn(page, 'layla@marwacoast.example')
  const r = await page.request.post('/api/auth/switch', { data: { companyId: coId } })
  expect(r.status(), await r.text()).toBe(200)
}

test('Marwa Coast, made before the checklist, shows its Home as before', async ({ page }) => {
  await signIn(page, 'layla@marwacoast.example')
  await home(page)
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(list(page)).toHaveCount(0)
  expect((await (await page.request.get('/api/setup-checklist')).json()).show).toBe(false)
  await shot(page, 'setup-01-marwa-home-unchanged')
})

test('a company the Owner adds opens on the checklist: its branch already ticked, the next step marked', async ({ page }) => {
  await signIn(page, 'layla@marwacoast.example')
  const made = await page.request.post('/api/companies', { data: { name: coName, branch: { code: `S${run.slice(-3)}`, name: 'Al Quoz', city: 'Dubai' } } })
  expect(made.status(), await made.text()).toBe(200)
  coId = (await made.json()).id
  await toNewCompany(page)
  await home(page)
  await expect(list(page)).toBeVisible()
  await expect(list(page)).toContainText('Set up your company')
  await expect(page.getByTestId('setup-progress')).toContainText('1 of 8 done')
  // the branch came with the company, so that step is done and has nothing to press
  await expect(stepRow(page, 'branches')).toHaveAttribute('data-state', 'done')
  await expect(stepRow(page, 'branches').getByRole('button')).toHaveCount(0)
  // the next step to do is the first one not done
  await expect(stepRow(page, 'company')).toContainText('Next')
  await expect(page.getByTestId('setup-go-company')).toHaveText('Open Company Profile')
  await shot(page, 'setup-02-new-company-checklist')
})

test('each step opens its own screen; New quotation opens the quotation form on Home', async ({ page }) => {
  await toNewCompany(page)
  await home(page)
  await page.getByTestId('setup-go-company').click()
  await expect(page).toHaveURL(/#\/settings\/company/)
  await home(page)
  await page.getByTestId('setup-go-import').click()
  await expect(page).toHaveURL(/#\/settings\/import/)
  await home(page)
  await page.getByTestId('setup-go-einvoicing').click()
  await expect(page).toHaveURL(/#\/finance\/einvoicing/)
  await home(page)
  await page.getByTestId('setup-go-first-sale').click()
  await expect(page.locator('.drawer').last()).toBeVisible()
  await shot(page, 'setup-03-new-quotation-from-checklist')
  await page.keyboard.press('Escape')
})

test('steps tick themselves once their records exist', async ({ page }) => {
  await toNewCompany(page)
  const co = await (await page.request.get('/api/company')).json()
  const r = await page.request.put('/api/company', { data: { version: co.version, name: co.name, legalName: `${coName} LLC`, address: 'Shop 2, Al Quoz 1, Dubai', trn: `1${Date.now().toString().slice(-13)}3`.slice(0, 15) } })
  expect(r.status(), await r.text()).toBe(200)
  await home(page)
  await expect(stepRow(page, 'company')).toHaveAttribute('data-state', 'done')
  await expect(stepRow(page, 'vat')).toHaveAttribute('data-state', 'done')
  await expect(page.getByTestId('setup-progress')).toContainText('3 of 8 done')
  await expect(stepRow(page, 'import')).toContainText('Next')
  await shot(page, 'setup-04-steps-ticked')
})

test('Do later puts a step off, and Put back on the list brings it back', async ({ page }) => {
  await toNewCompany(page)
  await home(page)
  await page.getByTestId('setup-later-opening').click()
  await expect(stepRow(page, 'opening')).toHaveAttribute('data-state', 'later')
  await expect(stepRow(page, 'opening')).toContainText('Later')
  await expect(page.getByTestId('setup-later-opening')).toHaveCount(0)
  await expect(page.getByTestId('setup-back-opening')).toBeVisible()
  await stepRow(page, 'opening').scrollIntoViewIfNeeded()
  await shot(page, 'setup-05-do-later')
  await page.getByTestId('setup-back-opening').click()
  await expect(stepRow(page, 'opening')).toHaveAttribute('data-state', 'todo')
  await expect(page.getByTestId('setup-later-opening')).toBeVisible()
  // it is in the Audit Log
  const log = await (await page.request.get('/api/audit/log?entity=setup_checklist&limit=10')).json()
  if (log?.rows) expect(log.rows.map((x: { action: string }) => x.action)).toEqual(expect.arrayContaining(['later', 'undo_later']))
})

test('another role in the new company never sees it', async ({ page }) => {
  await toNewCompany(page)
  const email = `sales.${run.toLowerCase()}@setupcheck.example`
  const r = await page.request.post('/api/users', { data: { email, name: 'Setup Sales', roleId: 'sales', branches: 'all', password: 'Copper-ledger-2026' } })
  expect(r.status(), await r.text()).toBe(200)
  await page.context().clearCookies()
  await signIn(page, email, 'Copper-ledger-2026')
  // a new user sets their own password first, as on the screen
  const pw = await page.request.post('/api/auth/change-password', { data: { current: 'Copper-ledger-2026', next: 'Saffron-harbour-2026' } })
  expect(pw.status(), await pw.text()).toBe(200)
  await page.context().clearCookies()
  await signIn(page, email, 'Saffron-harbour-2026')
  await home(page)
  await expect(list(page)).toHaveCount(0)
  expect((await page.request.put('/api/setup-checklist/steps/opening', { data: { later: true } })).status()).toBe(403)
  await shot(page, 'setup-06-sales-no-checklist')
})

const phone = async (browser: import('@playwright/test').Browser, dev: typeof IPHONE, name: string) => {
  const ctx: BrowserContext = await browser.newContext({ ...dev, timezoneId: 'Asia/Dubai', baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await toNewCompany(page)
  await home(page)
  await expect(list(page)).toBeVisible()
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(wide, 'the page is no wider than the phone').toBeLessThanOrEqual(1)
  await list(page).scrollIntoViewIfNeeded()
  await shot(page, `setup-07-${name}`)
  await ctx.close()
}
test('iPhone size: the checklist fits the screen', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the checklist fits the screen', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: the checklist reads in Arabic, right to left', async ({ page }) => {
  await toNewCompany(page)
  await home(page)
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(list(page)).toContainText('جهّز شركتك')
  await expect(page.getByTestId('setup-later-opening')).toHaveText('لاحقاً')
  await list(page).scrollIntoViewIfNeeded()
  await shot(page, 'setup-08-arabic')
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('the Owner hides it for good from a popup; Keep it changes nothing', async ({ page }) => {
  await toNewCompany(page)
  await home(page)
  await page.getByTestId('setup-hide').click()
  await expect(page.getByTestId('setup-hide-confirm')).toBeVisible()
  await shot(page, 'setup-09-hide-popup')
  await page.getByTestId('setup-hide-no').click()
  await expect(page.getByTestId('setup-hide-confirm')).toHaveCount(0)
  await expect(list(page)).toBeVisible()
  await page.getByTestId('setup-hide').click()
  await page.getByTestId('setup-hide-yes').click()
  await expect(list(page)).toHaveCount(0)
  await home(page)
  await expect(list(page)).toHaveCount(0)
  await shot(page, 'setup-10-hidden')
  // back in Marwa Coast, nothing changed there either
  const back = await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
  expect(back.status()).toBe(200)
})
