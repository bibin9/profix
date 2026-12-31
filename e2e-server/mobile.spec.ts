import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

/*
 * Phones (8 Dec mobile check): on a 390 and a 360 wide phone no screen is wider than the phone (a wider page makes
 * the phone zoom the whole app out), report filters fold behind one button, and entry panels fit the screen.
 * Screenshots go to MOBILE_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.MOBILE_DIR
// every screen in the menu, read from the same list the menu is built from
const src = readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8')
const body = src.slice(src.indexOf('export const MODULES'), src.indexOf('\n]', src.indexOf('export const MODULES')))
const ROUTES = body.split(/\n {2}\{ id: '/).slice(1).flatMap(p => {
  const mod = p.slice(0, p.indexOf("'"))
  return [...p.slice(p.indexOf('pages:')).matchAll(/\{ id: '([^']+)', label: '[^']+'/g)].map(m => `${mod}/${m[1]}`)
})

async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, route: string) => { await page.evaluate(h => { location.hash = h }, '#/' + route); await page.waitForTimeout(350) }
// the page is as wide as the phone: nothing pushes the document (and so the phone's zoom) wider
const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth)

for (const [w, h] of [[390, 844], [360, 800]] as const) {
  test.describe(`phone ${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true })

    test(`no screen is wider than a ${w} wide phone (Owner, then Sales)`, async ({ page }) => {
      test.setTimeout(300_000)
      expect(ROUTES.length).toBeGreaterThan(100)
      for (const who of ['layla', 'aisha']) {
        await signIn(page, who)
        const wide: string[] = []
        for (const r of ROUTES) { await go(page, r); const pw = await pageWidth(page); if (pw > w) wide.push(`${r} (${pw}px)`) }
        expect(wide, `${who}: screens wider than the phone`).toEqual([])
        const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await heard
        await expect(page.getByTestId('server-login')).toBeVisible()
      }
    })

    test(`report filters fold behind one button and entry panels fit at ${w}`, async ({ page }) => {
      await signIn(page, 'layla')
      // home page: one search box, fully on screen, and the top bar fits the phone
      await expect(page.getByTestId('home-search')).toBeVisible()
      await expect(page.getByTestId('global-search')).toHaveCount(0)
      const sb = (await page.locator('.search-home').boundingBox())!
      expect(sb.x + sb.width).toBeLessThanOrEqual(w)
      await expect(page.getByTestId('user-menu')).toBeInViewport({ ratio: 1 })
      expect(await pageWidth(page)).toBeLessThanOrEqual(w)
      if (DIR) await page.screenshot({ path: `${DIR}/m00-home-one-search-${w}.png` })
      // other screens keep the top bar search
      await go(page, 'sales/invoices')
      await expect(page.getByTestId('global-search')).toBeVisible()
      // report: only the dates at first, the applied-filter chips still show, the button opens and closes them
      await go(page, 'reports/stock-valuation')
      const toggle = page.getByTestId('report-filters')
      const rest = page.locator('.report .rf-btn ~ .popover-anchor').first()
      await expect(toggle).toBeVisible()
      await expect(toggle).toContainText('Filters')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(rest).toBeHidden()
      await expect(page.locator('.chips .chip').first()).toBeVisible()
      if (DIR) await page.screenshot({ path: `${DIR}/m01-report-filters-folded-${w}.png` })
      await toggle.click()
      await expect(rest).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      if (DIR) await page.screenshot({ path: `${DIR}/m02-report-filters-open-${w}.png` })
      await toggle.click()
      await expect(rest).toBeHidden()

      // New customer opens inside the screen (it was pushed off the right edge by the lead-stage strip)
      await go(page, 'crm/customers')
      expect(await pageWidth(page)).toBeLessThanOrEqual(w)
      await page.getByRole('button', { name: /New customer/ }).first().click()
      const dr = page.locator('.drawer').last()
      await expect(dr).toBeVisible()
      const box = await dr.boundingBox()
      expect(Math.round(box!.x)).toBe(0)
      expect(Math.round(box!.width)).toBe(w)
      await expect(dr.getByRole('button', { name: 'Save', exact: true })).toBeInViewport()
      if (DIR) await page.screenshot({ path: `${DIR}/m03-new-customer-${w}.png` })
      await page.keyboard.press('Escape')

      // journal lines are cards: the account name is readable, debit and credit are labelled
      await go(page, 'finance/journal')
      await page.getByRole('button', { name: /New journal entry/ }).first().click()
      const jv = page.locator('.drawer').last()
      const acc = jv.getByLabel('Account line 1')
      expect((await acc.boundingBox())!.width).toBeGreaterThan(w * 0.6)
      await expect(jv.locator('td[data-label^="Debit"]').first()).toBeVisible()
      await jv.getByTestId('jv-dr-0').fill('100')
      await jv.getByTestId('jv-cr-1').fill('100')
      await expect(jv.getByTestId('jv-diff')).toContainText('Debits AED 100.00 · Credits AED 100.00')
      if (DIR) await page.screenshot({ path: `${DIR}/m04-journal-lines-${w}.png` })
    })
  })
}

test('a desktop has the same Filters button beside the dates', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, 'reports/stock-valuation')
  await expect(page.getByRole('search', { name: 'Report filters' })).toBeVisible()
  await expect(page.getByTestId('report-filters')).toBeVisible()
})
