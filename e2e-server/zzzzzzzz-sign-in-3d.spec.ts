import { test, expect, type Page } from '@playwright/test'

/* Sign-in redesign (10 Dec): Daylight and Midnight looks, the 3D wordmark and the CSS-3D scene; every sign-in path still works. */
const PW = 'Profix-e2e-2026'
// the motion is part of what is tested here; the reduced-motion case has its own test below
test.use({ reducedMotion: 'no-preference' })
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const open = async (page: Page, look?: string, lang = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(([look, lang]) => {
    const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}')
    if (look) v.look = look; else delete v.look
    v.lang = lang; localStorage.setItem('qanat.prefs', JSON.stringify(v))
  }, [look ?? '', lang])
  await page.reload()
  await expect(page.getByTestId('login-email')).toBeVisible()
}

for (const look of ['daylight', 'midnight'] as const) {
  test(`${look}: the 3D wordmark, the scene and the card logo show; the main button uses the look's colour; the owner signs in`, async ({ page }) => {
    await open(page, look)
    await expect(page.locator('html')).toHaveAttribute('data-theme', look)
    await expect(page.getByTestId('login-logo-3d')).toBeVisible()
    expect((await page.getByTestId('login-logo').locator('.lv-logo3d-face svg').boundingBox())!.height).toBeGreaterThanOrEqual(60)
    await expect(page.getByTestId('login-scene')).toBeVisible()
    await expect(page.getByTestId('login-scene').locator('.lv-box')).toHaveCount(9)
    await expect(page.getByTestId('login-card-logo').locator('svg')).toBeVisible()
    const btn = await page.getByTestId('login-submit').evaluate(e => getComputedStyle(e).backgroundImage)
    expect(btn).toContain(look === 'daylight' ? 'rgb(97, 70, 217)' : 'rgb(183, 165, 255)')
    await expect(page.getByTestId('login-tagline')).toHaveText('Your business, professionally fixed.')
    await expect(page.locator('.login-brand h1')).toContainText('Your whole business')
    await expect(page.getByTestId('login-promise')).toContainText('We adapt to you. Not the other way round.')
    await expect(page.getByTestId('login-eyebrow')).toHaveText('Built around you')
    // the pointer turns the logo and the scene a little
    await page.mouse.move(150, 150)
    await expect.poll(() => page.locator('.login-brand').evaluate(e => (e as HTMLElement).style.getPropertyValue('--tx'))).not.toBe('')
    await shot(page, `sign-in-3d-${look}`)
    await page.getByTestId('login-email').fill('layla@marwacoast.example')
    await page.getByTestId('login-password').fill(PW)
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  })
}

test('show password, wrong password message, then the right one signs in', async ({ page }) => {
  await open(page, 'daylight')
  await page.getByTestId('login-email').fill('mariam@marwacoast.example')
  await page.getByTestId('login-password').fill('not-it')
  await page.getByTestId('login-show').click()
  await expect(page.getByTestId('login-password')).toHaveAttribute('type', 'text')
  await page.getByTestId('login-submit').click()
  await expect(page.locator('.toast').last()).toContainText('Email or password is wrong')
  await shot(page, 'sign-in-3d-wrong-password')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
})

test('a new user must choose their own password on the redesigned card', async ({ page }) => {
  const tag = String(Date.now() % 100000)
  await open(page, 'daylight')
  await page.getByTestId('login-email').fill('layla@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const email = `si${tag}@marwacoast.example`
  expect((await page.request.post('/api/users', { data: { email, name: `Sara Iqbal ${tag}`, roleId: 'sales', branches: 'all', password: 'Temp-pass-2026' } })).status()).toBe(200)
  await open(page, 'midnight')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill('Temp-pass-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('login-change-note')).toBeVisible()
  await page.getByTestId('login-new-password').fill('Own-choice-2026x')
  await page.getByTestId('login-new-password2').fill('Own-choice-2026y')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('login-change-err')).toContainText('do not match')
  await shot(page, 'sign-in-3d-choose-password')
  await page.getByTestId('login-new-password2').fill('Own-choice-2026x')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
})

test('Arabic: right to left, the wordmark stays whole and reads PROfixs', async ({ page }) => {
  await open(page, 'daylight', 'ar')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('login-tagline')).toHaveText('أعمالك، مُنجزة باحتراف.')
  await expect(page.getByTestId('login-promise')).toContainText('نحن نتكيّف معك.')
  const dir = await page.getByTestId('login-card-logo').locator('svg').evaluate(e => getComputedStyle(e).direction)
  expect(dir).toBe('ltr')
  // the text part of the mark ends before the "i": no gap from right-to-left layout
  const gap = await page.getByTestId('login-card-logo').locator('svg').evaluate(svg => {
    const t = svg.querySelector('text')!.getBBox(), r = svg.querySelector('rect')!.getBBox()
    return r.x - (t.x + t.width)
  })
  expect(gap).toBeLessThan(20)
  await shot(page, 'sign-in-3d-arabic')
})

test('reduced motion: nothing moves', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await open(page, 'daylight')
  const anim = await page.locator('.lv-logo3d-face').evaluate(e => getComputedStyle(e).animationName)
  expect(anim).toBe('none')
  await page.mouse.move(150, 150)
  await page.waitForTimeout(300)
  expect(await page.locator('.login-brand').evaluate(e => (e as HTMLElement).style.getPropertyValue('--tx'))).toBe('')
  await ctx.close()
})

test('phone: no scene, the form fits, and signing in works', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await open(page, 'daylight')
  await expect(page.getByTestId('login-scene')).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, 'sign-in-3d-phone')
  await page.getByTestId('login-email').fill('aisha@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await ctx.close()
})
