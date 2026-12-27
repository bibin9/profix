import { test, expect, type Page } from '@playwright/test'

/* 24 Dec test run: a typed or shared address of a group page or report the role has nothing in opened an empty list ("No
 * report matches", "No unpaid invoices for this selection"), which reads as "there are no records". It says No access, with
 * no Export or WhatsApp beside it; the pages the role does have open as before. Desktop, phone and Arabic. */
const PW = 'Profix-e2e-2026', START = 'Temp-pass-2026', OWN = 'Karama-Lorry-2026'
const SHOTS = process.env.SHOTS_DIR
const mail = (who: string) => `${who}@marwacoast.example`
const MADE: Record<string, string> = { 'closed.admin': 'user_admin', 'closed.buyer': 'purchaser' }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(mail(who))
  await page.getByTestId('login-password').fill(MADE[who] ? OWN : PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

const ROLES: { who: string; closed: string[]; open: string[] }[] = [
  { who: 'yousuf', closed: ['reports/finance', 'reports/hr', 'reports/crm', 'masters/hr', 'masters/crm', 'masters/general', 'transactions/hr', 'transactions/crm'], open: ['reports/inventory', 'reports/purchase', 'masters/inventory', 'transactions/inventory', 'reports/stock-valuation'] },
  { who: 'aisha', closed: ['reports/finance', 'reports/hr', 'reports/purchase', 'masters/hr', 'transactions/finance', 'transactions/hr'], open: ['reports/sales', 'reports/crm', 'masters/crm', 'transactions/sales', 'reports/category-brand'] },
  { who: 'mariam', closed: ['reports/finance', 'reports/sales', 'reports/inventory', 'masters/finance', 'transactions/sales', 'transactions/inventory'], open: ['reports/hr', 'masters/hr', 'transactions/hr'] },
  { who: 'arjun', closed: [], open: ['reports/finance', 'masters/finance', 'transactions/finance', 'reports/receivables-aging'] },
  { who: 'layla', closed: [], open: ['reports/finance', 'reports/hr', 'reports/crm', 'masters/general', 'masters/hr', 'transactions/crm', 'reports/category-brand', 'settings/deleted'] },
  { who: 'closed.buyer', closed: ['reports/finance', 'reports/sales', 'masters/crm', 'transactions/sales'], open: ['reports/purchase', 'reports/inventory', 'transactions/purchase'] },
  { who: 'closed.admin', closed: ['reports/stock-valuation', 'reports/receivables-aging', 'reports/sales-reports', 'reports/report-hub', 'reports/finance', 'masters/finance', 'settings/deleted'], open: ['reports/home', 'reports/approvals', 'reports/help', 'settings/users'] },
]
const noAccess = (page: Page) => page.locator('main .empty-title', { hasText: /^No access$/ })

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  for (const [who, roleId] of Object.entries(MADE)) {
    await signIn(page, 'layla')
    const r = await page.request.post('/api/users', { data: { email: mail(who), name: who === 'closed.admin' ? 'Salem Nasser' : 'Rashid Omar', roleId, branches: 'all', password: START } })
    if (r.status() === 409) continue
    expect(r.status(), await r.text()).toBe(200)
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: START } })).status()).toBe(200)
    expect((await page.request.post('/api/auth/change-password', { data: { current: START, next: OWN } })).status()).toBe(200)
  }
  await page.close()
})

for (const r of ROLES) {
  test(`${r.who}: a group page with nothing in it for the role says No access; the role's own pages open`, async ({ page }) => {
    await signIn(page, r.who)
    for (const route of r.closed) {
      await page.goto(`/#/${route}`)
      await expect(noAccess(page), route).toBeVisible()
      await expect(page.locator('main h1'), route).toHaveCount(0)
      await expect(page.locator('.crumbs-help').getByRole('button', { name: /Export|WhatsApp/ }), route).toHaveCount(0)
    }
    if (r.closed.length) await shot(page, `closed-${r.who}-desktop`)
    for (const route of r.open) {
      await page.goto(`/#/${route}`)
      await expect(page.locator('main h1').first(), route).toBeVisible()
      await expect(noAccess(page), route).toHaveCount(0)
    }
  })
}

test('User Administrator: Home does not offer the Report Library it cannot open', async ({ page }) => {
  await signIn(page, 'closed.admin')
  await page.goto('/#/reports/home')
  await expect(page.locator('main').getByText('My Tasks').first()).toBeVisible()
  await expect(page.locator('main').getByText('Report Library')).toHaveCount(0)
  await expect(page.locator('.hw-skeleton'), 'the charts have loaded').toHaveCount(0)
  await shot(page, 'closed-admin-home')
})

test('on a phone and in Arabic the message fits and is translated', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'yousuf')
  await page.goto('/#/reports/finance')
  await expect(noAccess(page)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await shot(page, 'closed-phone')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('main .empty-text')).toContainText(/[\u0600-\u06FF]{3,}/)
  await expect(page.locator('main').getByText(/cannot open this screen|No access/)).toHaveCount(0)
  await shot(page, 'closed-phone-arabic')
})
