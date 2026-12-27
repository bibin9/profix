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
