import { test, expect, type Locator, type Page } from '@playwright/test'

/* Combined regression of the 24 Dec changes: the Period list on Home can be read in the Classic look, the main button of an empty list
   can be read in the dark look, and the report builder's first page offers no Export or WhatsApp until there is a report. Every role. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string, look: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('user-menu').click(); await page.getByTestId(`look-${look}`).click(); await page.keyboard.press('Escape')
}
/** Contrast of a control's letters with its own solid fill. */
const contrast = (l: Locator) => l.evaluate(e => {
  const c = document.createElement('canvas').getContext('2d')!
  const lum = (v: string) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4 }); return .2126 * r! + .7152 * g! + .0722 * b! }
  const s = getComputedStyle(e), a = lum(s.backgroundColor), b = lum(s.color); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
})
for (const who of ['layla', 'yousuf', 'aisha', 'arjun', 'mariam']) test(`${who}: readable in Classic and in the dark look; nothing to export before there is a report`, async ({ page }) => {
  await signIn(page, who, 'classic')
  await page.goto('/#/home')
  await expect(page.getByTestId('home-period')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => contrast(page.getByTestId('home-period'))).toBeGreaterThan(4.5)
  await shot(page, `gap-${who}-classic-home-period`)
  await page.goto('/#/reports/builder')
  await expect(page.getByTestId('rb-start')).toBeVisible()
  await expect(page.getByTestId('report-share')).toHaveCount(0)
  await shot(page, `gap-${who}-builder-first-page`)
  await page.getByTestId('rs-name').fill('Export check'); await page.getByTestId('rs-go').click()
  await expect(page.getByTestId('report-share')).toBeVisible()
  await page.goto('/#/reports/library'); await page.goto('/#/reports/insights')
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-midnight').click(); await page.keyboard.press('Escape')
  for (const route of ['sales/quotations', 'crm/leads', 'inventory/transfers', 'finance/journals']) {
    await page.goto(`/#/${route}`); await page.waitForTimeout(500)
    const quiet = page.locator('.pg-actions-quiet .btn-primary').first()
    if (!(await quiet.isVisible())) continue
    expect(await contrast(quiet), route).toBeGreaterThan(4.5); await shot(page, `gap-${who}-dark-${route.replace('/', '-')}`)
  }
})
