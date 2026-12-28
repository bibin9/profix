import { test, expect, type Page } from '@playwright/test'
import { appendFileSync, readFileSync } from 'node:fs'

/* One Export button on every screen (9 Dec 2026), checked by visiting every screen in the menu as each role. On each
   screen: no separate PDF, Excel or CSV buttons; at most one Export button; its menu offers Excel, PDF, CSV and HTML,
   or PDF only for a role that may not export there; and no page error. Results go to CRAWL_OUT (one JSON line per
   visit) when set, and a screenshot of each Export menu to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const OUT = process.env.CRAWL_OUT
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
/** Every screen in the menu, read from the module list, and the main masters. */
function screens(): string[] {
  const s = readFileSync('src/lib/store.tsx', 'utf8')
  const a = s.indexOf('export const MODULES'), b = s.indexOf('\n]\n', a)
  const out: string[] = []; let mod = ''
  for (const m of s.slice(a, b).matchAll(/\{ id: '([a-z0-9-]+)', label: '[^']*'(, optional)?/g)) { if (m[2]) mod = m[1]; else if (mod) out.push(`${mod}/${m[1]}`) }
  return [...out, 'masters/customers', 'masters/suppliers', 'masters/items']
}
const OLD = ['PDF', 'Excel', 'CSV', 'Export CSV', 'Export to Excel', 'Excel (CSV)', 'Print / PDF']
const ALL = ['Excel', 'PDF', 'CSV', 'HTML']

for (const [who, role] of [['layla', 'owner'], ['arjun', 'finance'], ['aisha', 'sales'], ['yousuf', 'warehouse-sharjah'], ['mariam', 'hr']] as const) {
  test(`every screen as ${role}: one Export button, no separate PDF, Excel or CSV`, async ({ page }) => {
    test.setTimeout(20 * 60_000)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    await signIn(page, who)
    const problems: string[] = []
    for (const path of screens()) {
      errors.length = 0
      // move the way a person does, through the menu address, not a full reload: a reload refetches the whole books
      // (about 63 requests), and 120 reloads in three minutes run past the server's per-session request budget (429)
      await page.evaluate(h => { location.hash = h }, `#/${path}`)
      await page.locator('main h1, main .empty, main [data-testid]').first().waitFor({ timeout: 8000 }).catch(() => { /* a screen the role cannot open */ })
      await page.waitForTimeout(250)
      const old: string[] = []
      for (const b of OLD) if (await page.locator('main, header').getByRole('button', { name: b, exact: true }).locator('visible=true').count()) old.push(b)
      // a screen that is still settling (Report Builder) can draw its Export button again, or take it away, between the count
      // and the click: look again then, instead of waiting for a button that is gone until the whole test times out
      let triggers = await page.locator('.export-trigger:visible').count(), opened = false
      for (let go = 0; triggers === 1 && !opened && go < 4; go++) {
        opened = await page.locator('.export-trigger:visible').click({ timeout: 3000 }).then(() => true, () => false)
        if (!opened) triggers = await page.locator('.export-trigger:visible').count()
      }
      let items: string[] = []
      if (triggers === 1) {
        items = await page.locator('.export-pop [role="menuitem"]').allInnerTexts()
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/crawl-${role}-${path.replace('/', '-')}.png` })
        await page.keyboard.press('Escape')
      }
      const okItems = triggers === 0 || JSON.stringify(items) === JSON.stringify(ALL) || JSON.stringify(items) === JSON.stringify(['PDF'])
      const row = { role, path, exportButtons: triggers, items, oldButtons: old, pageErrors: [...errors] }
      if (OUT) appendFileSync(OUT, JSON.stringify(row) + '\n')
      if (old.length || triggers > 1 || !okItems || errors.length) problems.push(JSON.stringify(row))
    }
    expect(problems, problems.join('\n')).toEqual([])
  })
}
