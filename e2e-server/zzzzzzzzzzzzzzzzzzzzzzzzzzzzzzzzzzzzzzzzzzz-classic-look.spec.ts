import { test, expect, type Page } from '@playwright/test'

/* Classic look (24 Dec): a fourth choice beside Company theme, Daylight and Midnight. It follows the person's login, Reset
   display takes it off, print is not changed, and it is a personal choice, not a company theme. Every role. */
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const choose = async (page: Page, id: string) => { await page.getByTestId('user-menu').click(); await page.getByTestId(id).click() }
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme)
const radius = (page: Page) => page.evaluate(() => getComputedStyle(document.querySelector('.search')!).borderRadius)

for (const who of ['layla', 'yousuf', 'aisha', 'arjun', 'mariam']) test(`classic look · ${who}`, async ({ page, browser }) => {
  await signIn(page, who)
  await choose(page, 'look-daylight')
  await expect.poll(() => theme(page)).toBe('daylight')
  expect(await radius(page)).not.toBe('0px')
  const before = await page.locator('.topnav').evaluate(e => getComputedStyle(e).backgroundColor)
  await choose(page, 'look-classic')
  await expect.poll(() => theme(page)).toBe('classic')
  expect(await radius(page)).toBe('0px')
  // kept with the login: another browser shows it
  await expect.poll(async () => JSON.stringify(await (await page.request.get('/api/me/settings')).json())).toContain('classic')
  const ctx = await browser.newContext(); const other = await ctx.newPage()
  await signIn(other, who)
  await expect.poll(() => theme(other)).toBe('classic')
  await ctx.close()
  // paper keeps the standard look
  await page.emulateMedia({ media: 'print' })
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--face').trim())).toBe('')
  await page.emulateMedia({ media: 'screen' })
  // back to the standard look, with nothing of Classic left behind
  await choose(page, 'display-reset')
  await expect.poll(() => theme(page)).toBe('daylight')
  await page.mouse.move(700, 600)
  expect(await page.locator('.topnav').evaluate(e => getComputedStyle(e).backgroundColor)).toBe(before)
})
test('classic is a personal choice, not in the company theme list', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/company')
  await expect(page.getByTestId('theme-daylight')).toBeVisible()
  await expect(page.getByTestId('theme-classic')).toHaveCount(0)
})
