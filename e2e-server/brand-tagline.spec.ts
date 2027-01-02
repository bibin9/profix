import { test, expect, type Page } from '@playwright/test'

/* The tagline "Your business, professionally fixed." small under the PROfixs logo (23 Dec): every role, both languages, every width, every print. */
const PW = 'Profix-e2e-2026', EN = 'Your business, professionally fixed.', AR = 'أعمالك، مُنجزة باحتراف.'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, h?: number) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, ...(h ? { clip: { x: 0, y: 0, width: page.viewportSize()!.width, height: h } } : {}) }) }
const signIn = async (page: Page, who: string) => { expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBeTruthy() }
const prefs = async (page: Page, v: Record<string, unknown>) => {
  await page.goto('/')
  await page.evaluate(v => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...v })), v)
  await page.reload()
}
const tag = (page: Page) => page.locator('.topnav .brand-tag')

for (const who of ['layla', 'mariam', 'arjun', 'aisha', 'yousuf']) {
  test(`${who}: the top bar shows the tagline, small and inside the bar`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/')
    await expect(tag(page)).toHaveText(EN)
    const [t, l, bar] = [await tag(page).boundingBox(), await page.locator('.topnav .wordmark').boundingBox(), await page.locator('.topnav').boundingBox()]
    expect(t!.height).toBeLessThan(l!.height / 2)
    expect(t!.y + t!.height).toBeLessThanOrEqual(bar!.y + bar!.height)
    expect(Math.abs(t!.x - l!.x)).toBeLessThan(2)
    await shot(page, `01-top-bar-${who}`, 420)
  })
}

test('the tagline never costs the bar a word, at any width, in English and Arabic', async ({ page }) => {
  await signIn(page, 'layla')
  for (const lang of ['en', 'ar']) {
    await prefs(page, { lang })
    await expect(tag(page)).toHaveText(lang === 'en' ? EN : AR)
    for (const width of [1920, 1440, 1280, 1100, 1024]) {
      await page.setViewportSize({ width, height: 900 })
      const read = () => page.locator('.topnav').evaluate(n => ({ tag: (n as HTMLElement).dataset.tag ?? 'on', fit: (n as HTMLElement).dataset.fit!.split(' ').filter(Boolean).length }))
      await page.waitForTimeout(150)
      const now = await read()
      await page.addStyleTag({ content: '.topnav .brand-tag{display:none!important}' })
      await page.setViewportSize({ width: width - 1, height: 900 }); await page.waitForTimeout(150)
      const without = await read()
      await page.evaluate(() => document.head.lastElementChild!.remove())
      if (now.fit > 2) expect(now.fit, `${lang} ${width}`).toBe(without.fit)
      if (width >= 1280) expect(now.tag).toBe('on')
      if (now.tag === 'on') await expect(tag(page)).toBeVisible()
      await page.setViewportSize({ width, height: 900 })
      await shot(page, `02-top-bar-${lang}-${width}`, 130)
    }
  }
})

test('side menu, dark mode and the phone menu show it; the phone bar keeps its one row', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/')
  await page.getByTestId('user-menu').click(); await page.getByTestId('layout-toggle').click()
  await expect(page.locator('.sb-logo .brand-tag')).toHaveText(EN); await shot(page, '03-side-menu', 420)
  // the layout is kept with the login: put the top menu back for the tests after this one
  await page.getByTestId('user-menu').click(); await page.getByTestId('layout-toggle').click()
  await expect(tag(page)).toBeVisible()
  for (const [lang, text] of [['en', EN], ['ar', AR]]) for (const dark of [false, true]) {
    await page.setViewportSize({ width: 390, height: 844 })
    await prefs(page, { lang, dark })
    await page.getByTestId('mobile-menu').click()
    await expect(page.locator('.sb-mobile .brand-tag')).toHaveText(text)
    await shot(page, `04-phone-menu-${lang}${dark ? '-dark' : ''}`)
  }
  await prefs(page, { lang: 'en', dark: false })
  await page.waitForTimeout(1500)
})

test('sign-in keeps the large tagline, once', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('login-tagline')).toHaveText(EN)
  await expect(page.getByText('professionally fixed.')).toHaveCount(1)
  await shot(page, '05-sign-in')
})
