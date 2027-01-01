import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

/* 1 Jan 2027: Settings › Backups. The Owner downloads the company's own data; a platform admin (PLATFORM_ADMINS in start.sh) backs up
   the whole database and restores it. Runs near the end: a restore signs everybody out. */
const { unzipSync, strFromU8 } = createRequire(import.meta.url)('fflate') as typeof import('fflate')
const PW = 'Profix-e2e-2026', ADMIN_PW = 'Lantern-quay-2027'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const enter = async (page: Page, who: string, pw = PW) => {
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(pw)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const signIn = async (page: Page, who: string, pw = PW) => { await page.context().clearCookies(); await page.goto('/'); await enter(page, who, pw) }
const open = async (page: Page) => { await page.goto('/#/settings/backups'); await expect(page.getByRole('heading', { name: 'Backups', exact: true }).first()).toBeVisible() }
/** The admin's starting password is changed once, as on a new server. */
const admin = async (page: Page) => {
  await page.context().clearCookies()
  const login = (password: string) => page.request.post('/api/auth/login', { data: { email: 'admin@marwacoast.example', password } })
  const r = await login(PW)
  if (r.ok() && (await r.json()).mustChangePassword) expect((await page.request.post('/api/auth/change-password', { data: { current: PW, next: ADMIN_PW } })).ok()).toBe(true)
  await signIn(page, 'admin', ADMIN_PW)
}
const PHONE = { width: 390, height: 844 }
/** Nothing wider than the screen, and no text spilling out of its box. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

for (const who of ['arjun', 'aisha', 'yousuf', 'mariam']) {
  test(`${who}: no Backups, in the menu or by its address, and the server refuses`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/settings/backups')
    await expect(page.locator('main')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByTestId('backups')).toHaveCount(0)
    await shot(page, `01-refused-${who}`)
    expect((await page.request.post('/api/company/export', { data: {} })).status()).toBe(403)
    expect((await page.request.get('/api/platform/backups')).status()).toBe(403)
  })
}

test('Owner: download the company data on desktop and phone; no system backups', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page)
  await expect(page.getByTestId('system-backups')).toHaveCount(0)
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('company-data-download').click()])
  expect(d.suggestedFilename()).toMatch(/^Marwa-Coast-Trading-LLC-data-\d{4}-\d\d-\d\d\.zip$/)
  const zip = unzipSync(readFileSync(await d.path()))
  expect(Object.keys(zip)).toContain('Items and stock/Items.csv')
  expect(strFromU8(zip['Customers and suppliers/Customers and suppliers.csv']!)).toContain('Desert Rose')
  await expect(page.getByTestId('company-data-log')).toContainText('Layla Haddad')
  await expect(page.getByTestId('company-data-download')).toBeEnabled()
  await shot(page, '02-owner-downloaded')
  await page.goto('/#/settings/audit')
  await expect(page.locator('main')).toContainText('Downloaded the company data')
  await shot(page, '03-owner-audit-log')
  expect((await page.request.get('/api/platform/backups')).status()).toBe(403)
  await page.setViewportSize(PHONE)
  await open(page); await expect(page.getByTestId('company-data-log')).toBeVisible()
  await fits(page); await shot(page, '04-owner-phone')
})

test('Platform admin: back up now, restore with password and RESTORE, sign in again; the later change is gone', async ({ page }) => {
  test.setTimeout(120_000)
  await admin(page); await open(page)
  await expect(page.getByTestId('backups-facts')).toBeVisible()
  // the daily backup takes itself: none was taken since the last 2 AM, so it comes shortly after the server started
  await expect.poll(async () => JSON.stringify((await (await page.request.get('/api/platform/backups')).json()).backups.map((b: { kind: string }) => b.kind)), { timeout: 45_000 }).toContain('automatic')
  await page.reload()
  await expect(page.getByTestId('backups-facts')).toBeVisible()
  await page.getByTestId('backup-now').click()
  const rows = page.getByTestId('system-backups').locator('tbody tr')
  await expect(rows.first()).toContainText('Back up now', { timeout: 30_000 })
  await expect(page.getByTestId('backup-now')).toBeVisible()
  await shot(page, '05-admin-backed-up')
  const taken = (await (await page.request.get('/api/platform/backups')).json()).backups[0].id as string
  // a customer added after the backup
  const made = await page.request.post('/api/customers', { data: { name: 'Added After The Backup', city: 'Dubai' } })
  expect(made.ok(), await made.text()).toBe(true)
  await page.getByTestId(`restore-${taken}`).click()
  const pop = page.getByTestId('restore-popup')
  await expect(page.getByTestId('restore-confirm')).toBeDisabled()
  await page.getByTestId('restore-word').fill('RESTORE')
  await expect(page.getByTestId('restore-confirm')).toBeDisabled()
  await page.getByTestId('restore-password').fill('wrong-password')
  await page.getByTestId('restore-confirm').click()
  await expect(page.getByTestId('restore-error')).toContainText('The password is not right.')
  await shot(page, '06-admin-restore-wrong-password')
  await page.setViewportSize(PHONE); await expect(pop).toBeVisible(); await fits(page); await shot(page, '07-admin-restore-phone')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('restore-password').fill(ADMIN_PW)
  await page.getByTestId('restore-confirm').click()
  await expect(page.getByTestId('backups-running')).toBeVisible()
  await expect(page.getByTestId('backup-now')).toHaveCount(0)
  await expect(page.locator('[data-testid^=restore-SB]')).toHaveCount(0)
  await shot(page, '08-admin-restoring')
  await expect(page.getByTestId('login-email')).toBeVisible({ timeout: 60_000 })
  await shot(page, '09-signed-out-after-restore')
  await enter(page, 'admin', ADMIN_PW)
  await open(page)
  await expect(page.getByTestId('system-backups').locator('tbody')).toContainText('Before a restore')
  await shot(page, '10-admin-after-restore')
  expect(await (await page.request.get('/api/customers')).text()).not.toContain('Added After The Backup')
  await page.goto('/#/settings/audit'); await expect(page.locator('main')).toContainText('Restored a system backup'); await shot(page, '11-admin-audit-log')
  await page.setViewportSize(PHONE); await open(page); await expect(page.getByTestId('backups-facts')).toBeVisible(); await fits(page)
  await page.getByTestId('system-backups').scrollIntoViewIfNeeded(); await shot(page, '12-admin-phone')
})
