import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

/* 28 Dec: a wide company logo is wide enough to read on the menu and on Settings > Companies, and never pushes the
   company's name or its button out of the row, on a computer and a phone. The logo is taken off again at the end. */
const LOGO = `data:image/png;base64,${readFileSync(process.env.LOGO_WIDE || new URL('../e2e/fixtures/logo-wide.png', import.meta.url)).toString('base64')}`
const SHOTS = process.env.SHOTS_DIR

test('a wide logo on the companies page', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill('layla@marwacoast.example'); await page.getByTestId('login-password').fill('Profix-e2e-2026'); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const put = async (logoUrl: string) => { const c = await (await page.request.get('/api/company')).json(); const r = await page.request.put('/api/company', { data: { version: c.version, name: c.name, legalName: c.legalName, trn: c.trn, address: c.address, phone: c.phone, email: c.email, logoUrl } }); expect(r.status(), await r.text()).toBe(200) }
  await put(LOGO)
  try {
    for (const [width, height, min] of [[1440, 900, 110], [390, 844, 80]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/#/settings/organization'); await page.reload()
      const row = page.getByTestId('co-list').locator('.org-row').first()
      await expect(row.locator('img')).toBeVisible({ timeout: 20_000 })
      expect((await row.locator('img').boundingBox())!.width).toBeGreaterThan(min)
      for (const r of await page.locator('.org-row, .org-row .grow').all()) expect(await r.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/325-wide-logo-companies-${width}.png` })
    }
  } finally { await put('') }
})
