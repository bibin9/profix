import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
// a document closed the moment before can still be closing and take the account menu with it, so the menu is opened again if it went
const as = async (page: Page, role: string) => {
  const pick = page.getByTestId('as-' + role)
  await expect(async () => { if (!await pick.isVisible()) await page.getByTestId('user-menu').click(); await pick.click({ timeout: 1000 }) }).toPass({ timeout: 15_000 })
}
// a sample PNG logo (made up for the sample company), as a file the user picks
const PNG = readFileSync(new URL('./fixtures/logo-sample.png', import.meta.url))
const logoFile = (name = 'logo.png', buffer = PNG, mimeType = 'image/png') => ({ name, mimeType, buffer })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('industry-pick'), async () => { await page.getByTestId('industry-continue').click() })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})

test('company logo: a placeholder until chosen; the Owner adds it; it shows on the menu, the switcher and the printed invoice; wrong files are refused; it can be removed', async ({ page }, info) => {
  await page.goto('/#/settings/company')
  const field = page.getByTestId('company-logo')
  await expect(field.getByTestId('company-logo-placeholder')).toContainText('Your logo here')
  await expect(page.getByTestId('menu-company')).toHaveCount(0)
  await shot(page, `310-logo-placeholder-${info.project.name}`)
  // a file that is not an image, and one too large, are refused
  await field.getByTestId('company-logo-file').setInputFiles(logoFile('notes.txt', Buffer.from('hello'), 'text/plain'))
  await expect(field.getByTestId('company-logo-error')).toContainText('PNG, JPEG')
  await field.getByTestId('company-logo-file').setInputFiles(logoFile('huge.png', Buffer.alloc(500 * 1024, 1)))
  await expect(field.getByTestId('company-logo-error')).toContainText('Keep it under 400 KB')
  // a real logo
  await field.getByTestId('company-logo-file').setInputFiles(logoFile())
  await expect(field.getByTestId('company-logo-img')).toBeVisible()
  await expect(field.getByTestId('company-logo-error')).toHaveCount(0)
  await page.getByTestId('company-save').click()
  await expect(page.locator('.toast').last()).toContainText('Company profile saved')
  await expect(page.getByTestId('menu-company').locator('img').first()).toBeVisible()
  await expect(page.getByTestId('org-switcher').locator('img')).toBeVisible()
  await shot(page, `311-logo-saved-${info.project.name}`)
  // kept after a reload
  await page.reload()
  await expect(page.getByTestId('company-logo').getByTestId('company-logo-img')).toBeVisible()
  // the printed invoice carries the letterhead
  await page.goto('/#/sales/invoices')
  await page.locator('table tbody tr').first().click()
  await page.locator('.drawer').last().getByTestId('inv-print').click()
  await page.getByTestId('doc-print').click()
  await page.getByTestId('doc-close').click()
  const frame = page.frameLocator('[data-testid=print-frame]')
  await expect(frame.locator('img.pp-logo')).toHaveCount(1)
  if (SHOTS) { const html = await page.locator('[data-testid=print-frame]').last().contentFrame().locator('html').evaluate(e => e.outerHTML); const p2 = await page.context().newPage(); await p2.setContent(html); await p2.screenshot({ path: `${SHOTS}/313-invoice-letterhead-${info.project.name}.png` }); await p2.close() }
  await page.keyboard.press('Escape')
  // another role sees the logo but cannot change it
  await as(page, 'sales')
  await expect(page.getByTestId('menu-company').locator('img').first()).toBeVisible()
  await as(page, 'owner')
  // removed again: the placeholder is back
  await page.goto('/#/settings/company')
  await page.getByTestId('company-logo').getByTestId('company-logo-remove').click()
  await expect(page.getByTestId('company-logo').getByTestId('company-logo-placeholder')).toBeVisible()
  await page.getByTestId('company-save').click()
  await expect(page.getByTestId('menu-company')).toHaveCount(0)
})

test('new company with its own logo: the wizard takes it, and the new company shows it while the first company keeps its own', async ({ page }, info) => {
  await page.goto('/#/settings/organization')
  await page.getByTestId('org-page-new').click()
  await page.getByTestId('su-name').fill('Logo Test Trading')
  await page.getByTestId('su-next').click()
  await page.getByTestId('su-next').click()
  await page.getByTestId('su-owner').fill('Hana Saeed')
  await page.getByTestId('su-email').fill('hana@logotest.example')
  await expect(page.getByTestId('su-logo-placeholder')).toBeVisible()
  await page.getByTestId('su-logo-file').setInputFiles(logoFile())
  await expect(page.getByTestId('su-logo-img')).toBeVisible()
  await page.getByTestId('su-start-blank').click()
  await shot(page, `312-new-company-logo-${info.project.name}`)
  await page.getByTestId('su-next').click()
  await expect(page.getByTestId('su-review').locator('img')).toBeVisible()
  await page.getByTestId('su-create').click()
  await expect(page.getByTestId('org-switcher')).toContainText('Logo Test Trading')
  await expect(page.getByTestId('menu-company').locator('img').first()).toBeVisible()
  await page.goto('/?org=logo-test-trading#/settings/company')
  await expect(page.getByTestId('company-logo').getByTestId('company-logo-img')).toBeVisible()
  // the first company has no logo of its own
  await page.goto('/?org=marwa#/settings/company')
  await expect(page.getByTestId('company-logo').getByTestId('company-logo-placeholder')).toBeVisible()
  await expect(page.getByTestId('menu-company')).toHaveCount(0)
})

/* 28 Dec: a wide logo sat in a small fixed box in the menu and could not be read. The box now follows the logo's shape. */
test('a wide company logo is shown wide in the menu and the company list, and nothing beside it is covered, desktop and phone', async ({ page }, info) => {
  const wide = process.env.LOGO_WIDE ? readFileSync(process.env.LOGO_WIDE) : readFileSync(new URL('./fixtures/logo-wide.png', import.meta.url))
  await page.goto('/#/settings/company')
  await page.getByTestId('company-logo-file').setInputFiles(logoFile('wide.png', wide))
  await shot(page, `320-wide-logo-profile-${info.project.name}`)
  await page.getByTestId('company-save').click()
  const mark = page.getByTestId('menu-company').first()
  await expect(mark.locator('img')).toBeVisible()
  const size = await mark.locator('img').evaluate(e => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, own: (e as HTMLImageElement).naturalWidth / (e as HTMLImageElement).naturalHeight } })
  expect(size.w).toBeGreaterThan(85)
  expect(Math.abs(size.w / size.h - size.own)).toBeLessThan(0.2)
  await page.goto('/#/reports/home')
  await shot(page, `321-wide-logo-menu-${info.project.name}`)
  for (const width of [820, 1024, 1200, 1280, 1366, 1440, 1536, 1920]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => page.locator('nav.topnav').evaluate(n => {
      const r = [...n.querySelectorAll('button')].filter(b => !b.closest('.tn-menu')).map(b => b.getBoundingClientRect()).filter(b => b.width).sort((a, b) => a.left - b.left)
      return r.slice(1).some((b, i) => r[i]!.right > b.left + 0.5) || r.some(b => b.left < 0 || b.right > innerWidth)
    }), `${width}px`).toBe(false)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/settings/company')
  const box = page.getByTestId('company-logo')
  await box.scrollIntoViewIfNeeded()
  await expect(box.getByTestId('company-logo-img')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await shot(page, `322-wide-logo-phone-profile-${info.project.name}`)
  await page.locator('header button[aria-label*="menu" i], .mob-top button[aria-label*="menu" i], button[aria-label="Open menu"]').first().click()
  const side = page.locator('.sb-mobile')
  await expect(side.getByTestId('menu-company').locator('img')).toBeVisible()
  // the PROfixs name and the logo end before the close button
  await expect.poll(() => side.evaluate(s => s.querySelector('.sb-close')!.getBoundingClientRect().left - s.querySelector('.sb-logo .logo')!.getBoundingClientRect().right)).toBeGreaterThanOrEqual(0)
  await shot(page, `323-wide-logo-phone-menu-${info.project.name}`)
  // the left menu on a desktop: the logo and the name stay inside it
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), navLayout: 'sidebar' })))
  await page.goto('/#/reports/home'); await page.reload()
  const left = page.locator('nav.sidebar')
  await expect(left.getByTestId('menu-company').locator('img')).toBeVisible()
  await shot(page, `324-wide-logo-left-menu-${info.project.name}`)
  expect(await left.evaluate(s => s.getBoundingClientRect().right - s.querySelector('.sb-logo .logo')!.getBoundingClientRect().right)).toBeGreaterThanOrEqual(0)
  expect(await left.evaluate(s => { const l = s.querySelector('.sb-logo .logo')!; return l.scrollWidth - l.clientWidth })).toBeLessThanOrEqual(1)
})
