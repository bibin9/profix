import { test, expect, type Page } from '@playwright/test'

/* 27 Dec: the browser tab kept saying "Marwa Coast Trading" after the company was renamed. It read this browser's own saved
   list of sample companies, never the company on the server. Every test here opens in a browser that still holds such a list. */
const PW = 'Profix-e2e-2026', START = 'Temp-pass-2026', OWN = 'Karama-Lorry-2026', STALE = 'Old Name Kept By The Browser'
const NONE = 'PROfixs · Business ERP'
const PHONE = { width: 390, height: 844 }
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const mail = (who: string) => `${who}@marwacoast.example`
const login = async (page: Page, who: string) => {
  await page.getByTestId('login-email').fill(mail(who))
  await page.getByTestId('login-password').fill(who.startsWith('tab.') ? OWN : PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('login-submit')).toHaveCount(0, { timeout: 20_000 })
}
const signIn = async (page: Page, who: string) => { await page.context().clearCookies(); await page.goto('/'); await login(page, who) }
// the trade name the screens show: until a profile is saved, the server's name without its LLC
const companyName = async (page: Page) => (await (await page.request.get('/api/auth/me')).json() as { company: { name: string } }).company.name.replace(/ LLC$/, '')
const rename = async (page: Page, name: string) => {
  await page.goto('/#/settings/company')
  await page.getByTestId('company-name').fill(name)
  await page.getByTestId('company-save').click()
  await expect(page.locator('.toast').last()).toContainText('Company profile saved')
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(name => {
    localStorage.setItem('profix.tenants', JSON.stringify([{ id: 'marwa', name, slug: 'marwa-coast', plan: 'business', status: 'active', industries: ['trading'], country: 'ae', owner: { name: 'x', email: 'x@x.example' }, start: 'sample', createdOn: '2026-08-01' }]))
  }, STALE)
})

for (const [device, size] of [['desktop', { width: 1440, height: 900 }], ['phone', PHONE]] as const) {
  test(`${device}: the tab follows Company Profile at once, after a reload, and after signing out and in`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.goto('/')
    await expect(page.getByTestId('login-email')).toBeVisible()
    await expect(page).toHaveTitle(NONE)
    await login(page, 'layla')
    const was = await companyName(page)
    await expect(page).toHaveTitle(`${was} · PROfixs`)
    const name = `Palm Gate Trading ${device}`
    try {
      await rename(page, name)
      await expect(page).toHaveTitle(`${name} · PROfixs`)
      await shot(page, `${device}-renamed`)
      await page.reload()
      await expect(page).toHaveTitle(`${name} · PROfixs`)
      await page.goto('/#/sales/invoices')
      await expect(page.locator('main h1').first()).toBeVisible()
      await expect(page).toHaveTitle(`${name} · PROfixs`)
      await page.getByTestId('user-menu').click()
      await page.getByTestId('sign-out-top').click()
      await expect(page.getByTestId('login-email')).toBeVisible()
      await expect(page).toHaveTitle(NONE)
      await login(page, 'layla')
      await expect(page).toHaveTitle(`${name} · PROfixs`)
    } finally { await rename(page, was) }
    await expect(page).toHaveTitle(`${was} · PROfixs`)
  })
}

test('a group of companies: the tab changes with the company picked in the top bar', async ({ page }) => {
  await signIn(page, 'layla')
  const first = await companyName(page), sister = `Palm Gate Logistics ${Date.now() % 100000}`
  const r = await page.request.post('/api/companies', { data: { name: sister, branch: { code: 'JAF', name: 'Jebel Ali' }, warehouse: { code: 'JAF', name: 'Jebel Ali Store' } } })
  expect(r.ok(), await r.text()).toBe(true)
  await page.reload()
  const pick = page.getByTestId('company-select')
  await pick.selectOption({ label: sister })
  await expect(page).toHaveTitle(`${sister} · PROfixs`)
  await shot(page, 'desktop-switched-company')
  await pick.selectOption({ label: first })
  await expect(page).toHaveTitle(`${first} · PROfixs`)
})

test('the session ends with work open: the tab keeps the company behind the sign-in', async ({ page }) => {
  await signIn(page, 'layla')
  const name = await companyName(page)
  await page.goto('/#/settings/company')
  await expect(page.getByTestId('company-save')).toBeVisible()
  await page.context().clearCookies()
  await page.getByTestId('company-save').click()
  await expect(page.getByTestId('session-held')).toBeVisible()
  await expect(page).toHaveTitle(`${name} · PROfixs`)
})

test('every role sees the company\'s name in the tab', async ({ page }) => {
  test.setTimeout(180_000)
  await signIn(page, 'layla')
  const name = await companyName(page)
  const made = { 'tab.manager': 'branch_manager', 'tab.purchaser': 'purchaser', 'tab.admin': 'user_admin' }
  for (const [who, roleId] of Object.entries(made)) {
    await signIn(page, 'layla')
    const r = await page.request.post('/api/users', { data: { email: mail(who), name: `Tab ${roleId}`, roleId, branches: roleId === 'branch_manager' ? ['BR-SHJ'] : 'all', password: START } })
    if (r.status() === 409) continue
    expect(r.status(), await r.text()).toBe(200)
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: START } })).status()).toBe(200)
    expect((await page.request.post('/api/auth/change-password', { data: { current: START, next: OWN } })).status()).toBe(200)
  }
  for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam', ...Object.keys(made)]) for (const size of [{ width: 1440, height: 900 }, PHONE]) {
    await page.setViewportSize(size)
    await signIn(page, who)
    await expect(page, who).toHaveTitle(`${name} · PROfixs`)
  }
})
