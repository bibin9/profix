import { test, expect, devices, type Browser, type Page } from '@playwright/test'

/* The report filter bar's side arrow (20 Dec, from the ServiceDesk screens the user shared). On a wide screen the arrow at
   the end of the filter bar slides the bar away to the side and leaves a small tab with the number of filters in use;
   the tab slides it back. It is the same switch as Hide filters, so the two buttons always agree. Phones keep their own
   Filters button and show no arrow. Every role, in English and Arabic, on a desktop, an Android phone (Pixel 7) and an
   iPhone-sized screen (iPhone 15). The iPhone size runs on Chromium here, since this machine cannot fetch WebKit. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const REPORTS = ['#/reports/receivables-aging', '#/reports/stock-valuation', '#/reports/sales-margin', '#/reports/procurement-status', '#/reports/low-stock'] as const
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, android: strip(devices['Pixel 7']), iphone: strip(devices['iPhone 15']) } as const
type Dev = keyof typeof DEVICES

async function open(browser: Browser, dev: Dev, motion: 'reduce' | 'no-preference' = 'reduce') {
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: motion,
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }] }] } })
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
    test(`report side arrow · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
      test.setTimeout(180_000)
      const { ctx, page } = await open(browser, dev)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(String(e)))
      await signIn(page, who, lang)
      let opened = 0
      for (const hash of REPORTS) {
        await page.goto('/' + hash)
        if (!(await page.getByTestId('report-full-view').waitFor({ timeout: 8_000 }).then(() => true, () => false))) continue
        opened++
        const bar = page.locator('.report .toolbar[role="search"]')
        const arrow = page.getByTestId('report-filters-slide'), tab = page.getByTestId('report-filters-slide-open')
        if (phone) {
          // phones: the Filters button as before, no side arrow
          await expect(arrow).toHaveCount(0); await expect(tab).toHaveCount(0)
          await expect(page.getByTestId('report-filters-toggle')).toBeVisible()
          if (opened === 1) await shot(page, `slide-${dev}-${who}-${lang}-${hash.split('/').pop()}`)
          continue
        }
        // the arrow sits at the end of the filter bar and is the bar's last control
        await expect(bar).toBeVisible()
        await expect(arrow).toBeVisible()
        await expect(arrow).toHaveAttribute('aria-expanded', 'true')
        await expect(tab).toHaveCount(0)
        const barBox = (await bar.boundingBox())!, arrowBox = (await arrow.boundingBox())!
        if (lang === 'en') expect(arrowBox.x + arrowBox.width).toBeGreaterThan(barBox.x + barBox.width - 60)
        else expect(arrowBox.x).toBeLessThan(barBox.x + 60)
        if (opened === 1) await shot(page, `slide-${dev}-${who}-${lang}-${hash.split('/').pop()}-open`)
        // slide it away: the bar goes, the tab is left, and Hide filters now reads Show filters
        await arrow.click()
        await expect(bar).toBeHidden()
        await expect(tab).toBeVisible()
        await expect(page.getByTestId('report-filters-hide')).toHaveAttribute('aria-expanded', 'false')
        if (opened === 1) await shot(page, `slide-${dev}-${who}-${lang}-${hash.split('/').pop()}-away`)
        // the table and its totals are still there
        await expect(page.locator('.report table').first()).toBeVisible()
        // slide it back with the tab
        await tab.click()
        await expect(bar).toBeVisible()
        await expect(tab).toHaveCount(0)
        await expect(page.getByTestId('report-filters-hide')).toHaveAttribute('aria-expanded', 'true')
        // Hide filters and the arrow are one switch: Hide filters leaves the tab, the tab brings the bar back
        await page.getByTestId('report-filters-hide').click()
        await expect(bar).toBeHidden(); await expect(tab).toBeVisible()
        await tab.click()
        await expect(bar).toBeVisible()
        // the keyboard reaches it: Enter on the arrow slides the bar away, Enter on the tab brings it back
        await arrow.focus(); await page.keyboard.press('Enter')
        await expect(tab).toBeVisible(); await tab.focus(); await page.keyboard.press('Enter')
        await expect(bar).toBeVisible()
      }
      // HR opens none of these standard reports (its reports are payroll screens); every other role opens at least one
      if (who !== 'mariam') expect(opened, `${who} opens at least one report`).toBeGreaterThan(0)
      expect(errors, 'no script errors').toEqual([])
      await ctx.close()
    })
  }
}

test('the slide plays when motion is allowed, and ends with the bar away or back', async ({ browser }) => {
  test.setTimeout(120_000)
  const { ctx, page } = await open(browser, 'desktop', 'no-preference')
  await signIn(page, 'layla', 'en')
  await page.goto('/#/reports/receivables-aging')
  const bar = page.locator('.report .toolbar[role="search"]')
  await expect(bar).toBeVisible()
  await page.getByTestId('report-filters-slide').click()
  await expect(bar).toHaveClass(/rv-slide-out/)
  await expect(bar).toBeHidden()
  await page.getByTestId('report-filters-slide-open').click()
  await expect(bar).toBeVisible()
  await expect(bar).not.toHaveClass(/rv-slide-(in|out)/)
  await ctx.close()
})

// found in the offline run (20 Dec): with the arrow's room at the end of the bar, a 1280-wide screen wraps the bar so that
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
        await expect(page.getByTestId('report-filters-slide')).toBeVisible({ timeout: 15_000 })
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
