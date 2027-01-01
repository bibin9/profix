import { test, expect, devices, type Browser, type Page } from '@playwright/test'

/* A report's Filters button (31 Dec; it took the place of the side arrow and Hide filters of 20 Dec). The dates always
   stand at the top; the button beside them opens and closes everything else. Every role, in English and Arabic, on a
   desktop, an Android phone (Pixel 7) and an iPhone-sized screen (iPhone 15), which runs on Chromium here. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const REPORTS = ['#/reports/receivables-aging', '#/reports/stock-valuation', '#/reports/sales-margin', '#/reports/procurement-status', '#/reports/low-stock'] as const
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, android: strip(devices['Pixel 7']), iphone: strip(devices['iPhone 15']) } as const
type Dev = keyof typeof DEVICES

async function open(browser: Browser, dev: Dev) {
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }] }] } })
  return { ctx, page: await ctx.newPage() }
}
async function signIn(page: Page, who: string, lang: 'en' | 'ar') {
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

for (const dev of Object.keys(DEVICES) as Dev[]) {
  const phone = dev !== 'desktop'
  for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
    test(`report Filters button · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
      test.setTimeout(180_000)
      const { ctx, page } = await open(browser, dev)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(String(e)))
      await signIn(page, who, lang)
      let opened = 0
      for (const hash of REPORTS) {
        await page.goto('/' + hash)
        if (!(await page.getByTestId('share-full').waitFor({ timeout: 8_000 }).then(() => true, () => false))) continue
        opened++
        const bar = page.locator('.report .toolbar[role="search"]'), rest = page.locator('.report .rf-btn ~ .popover-anchor').first()
        const btn = page.getByTestId('report-filters')
        // these scripts start with the filters open
        await expect(btn).toHaveAttribute('aria-expanded', 'true')
        await expect(rest).toBeVisible()
        if (opened === 1) await shot(page, `slide-${dev}-${who}-${lang}-${hash.split('/').pop()}-open`)
        const dates = bar.locator('input[type="date"]:visible'), had = await dates.count()
        // closed: the dates stay, the rest is gone, and the table with its totals is still there
        await btn.click()
        await expect(btn).toHaveAttribute('aria-expanded', 'false')
        await expect(rest).toBeHidden()
        await expect(bar).toBeVisible()
        // on a phone the dates fold away too, and the button says them (1 Jan, the bar at the bottom)
        await expect(dates).toHaveCount(phone ? 0 : had); if (phone && had) await expect(btn).toHaveAttribute('data-when', /\d{4}/)
        if (opened === 1) await shot(page, `slide-${dev}-${who}-${lang}-${hash.split('/').pop()}-away`)
        if (!phone) await expect(page.locator('.report table').first()).toBeVisible()
        // the keyboard reaches it
        await btn.focus(); await page.keyboard.press('Enter')
        await expect(rest).toBeVisible()
        if (phone) await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
      }
      // HR opens none of these standard reports (its reports are payroll screens); every other role opens at least one
      if (who !== 'mariam') expect(opened, `${who} opens at least one report`).toBeGreaterThan(0)
      expect(errors, 'no script errors').toEqual([])
      await ctx.close()
    })
  }
}

// found in the offline run (20 Dec): a 1280-wide screen wraps the bar so that
// Columns starts a line; its list must still open fully on the screen, in English and Arabic, at every common laptop width
for (const lang of ['en', 'ar'] as const) {
  test(`the Columns list stays on the screen when the bar wraps · ${lang}`, async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } })
    const page = await ctx.newPage()
    await signIn(page, 'layla', lang)
    for (const w of [1280, 1366, 1440, 1024]) {
      await page.setViewportSize({ width: w, height: 800 })
      for (const r of ['#/reports/stock-valuation', '#/reports/receivables-aging']) {
        await page.goto(`/${r}`)
        await expect(page.getByTestId('report-filters')).toBeVisible({ timeout: 15_000 })
        await page.locator('.report .toolbar .popover-anchor > button').first().click()
        const pop = page.locator('.report .popover[role="dialog"]')
        await expect(pop).toBeVisible()
        const box = (await pop.boundingBox())!
        expect(box.x, `${r} at ${w}`).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, `${r} at ${w}`).toBeLessThanOrEqual(w)
        // a tick in the list lands
        const first = pop.locator('input[type="checkbox"]:not([disabled])').first()
        const was = await first.isChecked()
        await first.click()
        await expect(first).toBeChecked({ checked: !was })
        await first.click()
        if (w === 1280) await shot(page, `slide-columns-${lang}-${r.split('/').pop()}-${w}`)
        await page.keyboard.press('Escape')
      }
    }
    await ctx.close()
  })
}
