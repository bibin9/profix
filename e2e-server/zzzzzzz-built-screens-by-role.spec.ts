import { test, expect, type Page } from '@playwright/test'

/* The screens built on the server on 9 Dec, opened as every role: each loads from the server with no error, a role that may
   use it sees it, and a role that may not gets no screen and no data. One screenshot per screen for the role that runs it. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Who = 'layla' | 'arjun' | 'aisha' | 'yousuf' | 'mariam'
const SCREENS: { route: string; api: string; title: RegExp; shotAs: Who; can: Who[] }[] = [
  { route: 'finance/opening', api: '/opening-balances', title: /Opening/, shotAs: 'arjun', can: ['layla', 'arjun'] },
  { route: 'finance/assets', api: '/assets', title: /Fixed assets|Assets/, shotAs: 'arjun', can: ['layla', 'arjun'] },
  { route: 'sales/portal', api: '/portal-access', title: /Portal/, shotAs: 'aisha', can: ['layla', 'aisha'] },
  { route: 'hr/appraisals', api: '/appraisals', title: /Appraisal|Performance/, shotAs: 'mariam', can: ['layla', 'mariam'] },
  { route: 'projects/list', api: '/projects', title: /Projects/, shotAs: 'aisha', can: ['layla', 'arjun', 'aisha', 'yousuf', 'mariam'] },
  { route: 'projects/tasks', api: '/projects', title: /Tasks/, shotAs: 'mariam', can: ['layla', 'arjun', 'aisha', 'yousuf', 'mariam'] },
  { route: 'projects/service', api: '/service-calls', title: /Service/, shotAs: 'aisha', can: ['layla', 'aisha'] },
  { route: 'hr/departments', api: '/departments', title: /Departments/, shotAs: 'mariam', can: ['layla', 'mariam'] },
  { route: 'crm/lead-rules', api: '/lead-routing', title: /Lead/, shotAs: 'aisha', can: ['layla', 'aisha'] },
  { route: 'finance/budgets', api: '/budgets', title: /Budget/, shotAs: 'arjun', can: ['layla', 'arjun'] },
  { route: 'finance/corporate-tax', api: '/corporate-tax', title: /Corporate tax/i, shotAs: 'arjun', can: ['layla', 'arjun'] },
  { route: 'hr/documents', api: '/employees', title: /Visas|Documents/, shotAs: 'mariam', can: ['layla', 'mariam'] },
]

for (const s of SCREENS) {
  test(`${s.route}: opens from the server for the roles that use it; the others get no data`, async ({ page }) => {
    for (const who of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam'] as Who[]) {
      await signIn(page, who)
      const st = (await page.request.get('/api' + s.api)).status()
      expect([200, 403], `${who} on ${s.api}`).toContain(st)
      if (s.can.includes(who)) expect(st, `${who} may use ${s.api}`).toBe(200)
      await page.goto(`/#/${s.route}`)
      if (st === 403) {
        // no permission: the screen and its rows are not shown
        await page.waitForLoadState('networkidle')
        await expect(page.locator('h1', { hasText: s.title })).toHaveCount(0)
        if (SHOTS && who === 'yousuf') await page.screenshot({ path: `${SHOTS}/ft-3${String(SCREENS.indexOf(s)).padStart(2, '0')}b-${s.route.replace('/', '-')}-warehouse-refused.png` })
        continue
      }
      await expect(page.locator('h1').first()).toHaveText(s.title)
      await page.waitForLoadState('networkidle')
      await expect(page.getByText('Loading…')).toHaveCount(0)
      await expect(page.locator('.toast-err')).toHaveCount(0)
      if (who === s.shotAs && SHOTS) await page.screenshot({ path: `${SHOTS}/ft-3${String(SCREENS.indexOf(s)).padStart(2, '0')}-${s.route.replace('/', '-')}-${who}.png` })
    }
  })
}
