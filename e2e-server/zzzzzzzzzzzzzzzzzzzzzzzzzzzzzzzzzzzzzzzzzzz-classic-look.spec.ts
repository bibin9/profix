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
  const before = await page.locator('.topnav').evaluate(e => getComputedStyle(e).backgroundColor)
  await choose(page, 'look-classic')
  await expect.poll(() => theme(page)).toBe('classic')
  // 26 Dec, Windows 11 style: small rounded corners, one blue accent, and a frosted menu bar and menus
  expect(await radius(page)).toBe('5px')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim())).toBe('#005fb8')
  await expect.poll(() => page.locator('.topbar').evaluate(e => getComputedStyle(e, '::before').backdropFilter)).toContain('blur')
  await page.getByTestId('user-menu').click()
  expect(await page.locator('.user-pop').evaluate(e => [getComputedStyle(e).backdropFilter.includes('blur'), getComputedStyle(e).borderRadius])).toEqual([true, '8px'])
  await page.keyboard.press('Escape')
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
test('classic, Windows 11 style: the field in use has the accent line, and a long choice shows inside its own box', async ({ page }) => {
  await signIn(page, 'layla')
  await choose(page, 'look-classic')
  await page.goto('/#/finance/receipts')
  await page.locator('main').getByRole('button', { name: /Receive|New/ }).first().click()
  const sel = page.getByTestId('rcpt-customer'), full = page.getByTestId('rcpt-customer-full')
  // 30 Dec: the customer box is two columns wide, so its opening words fit on one line; a really long name still takes more
  await sel.evaluate((e: HTMLSelectElement) => { e.options[e.selectedIndex].text = 'Al Noor Electromechanical Works and Building Maintenance Establishment, Sole Proprietorship, Jebel Ali Free Zone Branch, Dubai'; e.dispatchEvent(new Event('change')) })
  await expect(full).toBeVisible()
  const a = (await sel.boundingBox())!, b = (await full.boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(a.x); expect(b.x + b.width).toBeLessThanOrEqual(a.x + a.width + 1)
  const amount = page.locator('.drawer input[type="number"], .drawer input[inputmode="decimal"]').first()
  await amount.focus()
  expect(await amount.evaluate(e => getComputedStyle(e).borderBottomColor)).toBe('rgb(0, 95, 184)')
  await page.goto('/#/reports/home'); await page.reload()
  await choose(page, 'display-reset')
})
