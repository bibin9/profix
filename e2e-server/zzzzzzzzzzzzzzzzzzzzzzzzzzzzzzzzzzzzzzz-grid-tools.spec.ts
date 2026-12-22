import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/* Grid and report tools, round 1 (20 Dec, from the ServiceDesk screens the user shared): each status tab shows how many
   records it holds, a Refresh button loads the list again from the server, Full screen gives a list or a report the whole
   window (and Exit brings the menus back), a wide report can hide its filters, phones get a Sort by list (their rows are
   cards with no headings to click), and the Display menu has a text size and Reset display.
   Checked in every role, on a desktop, an Android phone (Pixel 7) and an iPhone-sized screen (iPhone 15), in English and
   in Arabic. The iPhone size runs on Chromium here, since this machine cannot fetch Safari's engine (WebKit). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const LISTS = ['#/sales/quotations', '#/sales/invoices', '#/sales/orders', '#/procurement/orders', '#/inventory/transfers', '#/finance/bills'] as const
const REPORTS = ['#/reports/stock-valuation', '#/reports/receivables-aging'] as const
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 } },
  android: strip(devices['Pixel 7']),
  iphone: strip(devices['iPhone 15']),
} as const
type Dev = keyof typeof DEVICES

async function open(browser: Browser, dev: Dev) {
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }] }] } })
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
// Arabic screens write their counts in Arabic digits: read those as numbers too
const digits = (x: string) => x.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
const num = (s: string | null) => Number(digits(s ?? '').replace(/[^\d]/g, '') || 'NaN')
/** The list opened for this role: false where the role may not open it. */
async function openList(page: Page, hash: string) {
  await page.goto('/' + hash)
  return page.getByTestId('list-count').waitFor({ timeout: 8_000 }).then(() => true, () => false)
}

test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })

for (const dev of Object.keys(DEVICES) as Dev[]) {
  const phone = dev !== 'desktop'
  for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
    test(`grid tools · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
      test.setTimeout(240_000)
      const { ctx, page } = await open(browser, dev)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(String(e)))
      await signIn(page, who, lang)
      let lists = 0, firstShot = true
      for (const hash of LISTS) {
        if (!(await openList(page, hash))) continue
        lists++
        const name = hash.replace(/[#/]+/g, '-').replace(/^-/, '')
        if (phone) {
          const t = page.getByTestId('list-filters-toggle')
          if (await t.isVisible()) await t.click()
        }
        // every tab carries its count, and the count is what the tab lists (no search typed)
        const counts = page.locator('[role="tablist"] .tab-count')
        const tabs = await counts.count()
        expect(tabs, `${hash}: tabs with counts`).toBeGreaterThan(0)
        for (let i = 0; i < tabs; i++) {
          const badge = counts.nth(i)
          const n = num(await badge.textContent())
          expect(Number.isFinite(n), `${hash}: a number on tab ${i}`).toBe(true)
          // the tab's spoken name is still the status alone
          const tab = badge.locator('xpath=..')
          await expect(tab).not.toHaveAccessibleName(/\d/)
          if (n > 0 && i < 4) {
            await tab.click()
            await expect(page.getByTestId('list-count')).toHaveAttribute('data-count', String(n))
          }
        }
        // Refresh loads the list again from the server and the list is still there
        await page.getByTestId('screen-refresh').click()
        await expect(page.getByTestId('screen-refresh')).toBeEnabled({ timeout: 20_000 })
        await expect(page.getByTestId('list-count')).toBeVisible()
        if (phone) {
          // Sort by, for the cards
          const key = page.getByTestId('list-sort-key')
          await expect(key).toBeVisible()
          const opts = await key.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).filter(Boolean))
          expect(opts.length).toBeGreaterThan(1)
          await key.selectOption(opts[0])
          const dir = page.getByTestId('list-sort-dir')
          const before = await dir.getAttribute('aria-label')
          await dir.click()
          await expect(dir).not.toHaveAttribute('aria-label', before!)
        }
        if (firstShot) await shot(page, `r1-${dev}-${who}-${lang}-${name}-counts`)
        // Full screen: menus and top bar fold away; Exit brings them back
        await page.getByTestId('full-view').click()
        await expect(page.locator('html')).toHaveClass(/full-view/)
        await expect(page.locator('.topbar')).toBeHidden()
        await expect(page.getByTestId('full-view-exit')).toBeVisible()
        if (firstShot) await shot(page, `r1-${dev}-${who}-${lang}-${name}-fullscreen`)
        await page.getByTestId('full-view-exit').click()
        await expect(page.locator('html')).not.toHaveClass(/full-view/)
        await expect(page.locator('.topbar')).toBeVisible()
        firstShot = false
      }
      // reports: Hide filters on a wide screen, Full screen everywhere
      for (const hash of REPORTS) {
        await page.goto('/' + hash)
        const fv = page.getByTestId('report-full-view')
        if (!(await fv.waitFor({ timeout: 8_000 }).then(() => true, () => false))) continue
        const bar = page.locator('.report .toolbar[role="search"]')
        if (!phone) {
          await expect(bar).toBeVisible()
          await page.getByTestId('report-filters-hide').click()
          await expect(bar).toBeHidden()
          await shot(page, `r1-${dev}-${who}-${lang}-${hash.split('/').pop()}-filters-hidden`)
          await page.getByTestId('report-filters-hide').click()
          await expect(bar).toBeVisible()
        } else {
          await expect(page.getByTestId('report-filters-hide')).toHaveCount(0)
        }
        await fv.click()
        await expect(page.locator('.topbar')).toBeHidden()
        await page.getByTestId('full-view-exit').click()
        await expect(page.locator('.topbar')).toBeVisible()
      }
      // Display: text size and Reset display
      const fs = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fs').trim())
      // the standard size: what the page shows with no text size chosen (a size chosen earlier is kept per person, so read it from a page with none)
      const before = await page.evaluate(() => { const h = document.documentElement, had = [...h.classList].filter(c => /^ts-/.test(c)); had.forEach(c => h.classList.remove(c)); const v = getComputedStyle(h).getPropertyValue('--fs').trim(); had.forEach(c => h.classList.add(c)); return v })
      await page.getByTestId('user-menu').click()
      await page.getByTestId('text-size-larger').click()
      await expect.poll(fs).toBe('18px')
      await shot(page, `r1-${dev}-${who}-${lang}-display-menu`)
      await page.getByTestId('dark-toggle').click()
      await expect(page.locator('html')).toHaveClass(/dark/)
      await page.getByTestId('user-menu').click()
      await page.getByTestId('display-reset').click()
      await expect.poll(fs).toBe(before)
      await expect(page.locator('html')).not.toHaveClass(/(^|\s)ts-large(r)?(\s|$)/)
      await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
      expect(errors, 'no script errors').toEqual([])
      // every role opens at least one list with tabs, except HR, whose screens have none
      if (who !== 'mariam') expect(lists).toBeGreaterThan(0)
      // a display change is saved to the person a moment later; a real browser sends it as the tab closes, a test context does not
      await page.waitForTimeout(800)
      await ctx.close()
    })
  }
}
