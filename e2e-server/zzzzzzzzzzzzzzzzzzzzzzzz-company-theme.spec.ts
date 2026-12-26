import { test, expect, type Page } from '@playwright/test'

/* UAT 14 Dec: picking a theme or brand colour on Settings › Company Profile said "This step is not connected to the
   server yet, so it was not saved." It is now saved for the company on the server: the Owner picks a theme and a brand
   colour, both survive a reload and a new sign-in, and changing the industry afterwards keeps them. Warehouse, Sales,
   Finance and HR see the company's theme marked but cannot change it, and are told why. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const toast = (page: Page) => page.locator('.toast').last()
const features = async (page: Page) => ((await (await page.request.get('/api/company')).json()) as { features: Record<string, unknown> | null }).features ?? {}
const openThemes = async (page: Page) => { await page.goto('/#/settings/company'); await page.getByTestId('theme-plum').scrollIntoViewIfNeeded() }

test('the owner picks a theme and a brand colour: saved on the server, kept after reload, sign-in and an industry change', async ({ page }) => {
  await signIn(page, 'layla')
  await openThemes(page)
  await page.getByTestId('theme-plum').click()
  await expect(toast(page)).toContainText('Theme changed to Aubergine & Rose.')
  await expect(page.locator('.toast.err, .toast-err')).toHaveCount(0)
  await expect(page.getByTestId('theme-plum')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'plum')
  await shot(page, 'theme-01-owner-picked-theme-saved')
  expect((await features(page)).theme).toBe('plum')
  await page.reload()
  await openThemes(page)
  await expect(page.getByTestId('theme-plum')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'plum')
  // own brand colour
  await page.getByTestId('brand-color').fill('#7a3e9d')
  await page.getByTestId('brand-apply').click()
  await expect(toast(page)).toContainText('Theme changed to your brand colour.')
  await expect(page.getByText('In use now.')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'custom')
  await shot(page, 'theme-02-owner-brand-colour-saved')
  let f = await features(page)
  expect(f.theme).toBe('custom'); expect(f.brandColor).toBe('#7a3e9d')
  // the industry tick (already saved on the server) keeps the theme
  // (earlier tests may have ticked Retail already, so it is switched one way and back)
  const retail = page.getByTestId('industry-retail')
  const had = (await retail.getAttribute('aria-pressed')) === 'true'
  await retail.click()
  await expect(toast(page)).toContainText(had ? 'Retail removed.' : 'Retail added.')
  f = await features(page)
  expect(f.theme).toBe('custom'); expect((f.industries as string[]).includes('retail')).toBe(!had)
  await retail.click()
  await expect(toast(page)).toContainText(had ? 'Retail added.' : 'Retail removed.')
  expect((await features(page)).theme).toBe('custom')
  // a new sign-in still shows it
  await signOut(page)
  await signIn(page, 'layla')
  await openThemes(page)
  await expect(page.getByText('In use now.')).toBeVisible()
  await expect(page.getByTestId('brand-color')).toHaveValue('#7a3e9d')
  await shot(page, 'theme-03-owner-after-sign-in')
  // back to Daylight for the tests after this one
  await page.getByTestId('theme-daylight').click()
  await expect(toast(page)).toContainText('Theme changed to Daylight Violet & Teal.')
  expect((await features(page)).theme).toBe('daylight')
})

for (const [who, role] of [['yousuf', 'warehouse'], ['aisha', 'sales'], ['arjun', 'finance'], ['mariam', 'hr']] as const) {
  test(`${role} sees the company theme but cannot change it`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/settings/company')
    await expect(page.getByText('Loading your books')).toHaveCount(0)
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    await page.waitForLoadState('networkidle')
    const card = page.getByTestId('theme-daylight')
    // the role cannot open Company Profile at all; the server refuses the theme too
    if (await card.count() === 0) {
      await expect(page.getByText('No access')).toBeVisible()
      await shot(page, `theme-04-${role}-no-access`)
      expect((await page.request.put('/api/company/theme', { data: { theme: 'plum' } })).status()).toBe(403)
      return
    }
    await card.scrollIntoViewIfNeeded()
    await expect(card).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('theme-plum')).toBeDisabled()
    await expect(page.getByTestId('brand-apply')).toBeDisabled()
    await expect(page.getByText('Only an administrator can change this.').first()).toBeVisible()
    await shot(page, `theme-04-${role}-read-only`)
    expect((await page.request.put('/api/company/theme', { data: { theme: 'plum' } })).status()).toBe(403)
  })
}
