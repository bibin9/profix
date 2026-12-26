import { test, expect } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { go, shot, signIn } from './acceptance-helpers'

/* The Owner's request, 26 Dec: no screen names another product ("Cost centres follow ERPNext's idea of a dimension…"). */
test.beforeEach(() => forgetBranches())
const PAGES = ['finance/cost-centres', 'finance/budgets', 'finance/period-close', 'finance/assets', 'hr/claims', 'finance/currencies', 'finance/accounts', 'manufacturing/boms', 'manufacturing/plan',
  'projects/list', 'projects/service', 'hr/shifts', 'reports/library', 'settings/organization']
test('the screens that named another product no longer do, on desktop and phone', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'layla')
  const r = await page.request.put('/api/company/features', { data: { industries: ['trading', 'retail', 'services', 'manufacturing', 'contracting'], hiddenPages: [], hiddenModules: [], edition: 'enterprise' } }); expect(r.status()).toBe(200)
  await page.reload()
  for (const [name, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size)
    for (const p of PAGES) {
      await go(page, `/#/${p}`); await expect(page.locator('#main h1, #main h2').first()).toBeVisible(); await page.waitForTimeout(250)
      const text = await page.locator('#main').innerText()
      expect(text, p).not.toMatch(/ERPNext|Frappe|Zoho|Odoo|Vertics|as in Tally/i); expect(text, p).not.toMatch(/Page not found|No access/)
      if (p === 'finance/cost-centres') { const note = page.getByText('Each branch is a cost centre', { exact: false }).first(); if (await note.count()) await note.scrollIntoViewIfNeeded() }
      if (['finance/cost-centres', 'reports/library'].includes(p)) await shot(page, `names-${p.replace('/', '-')}-${name}`)
      if (name === 'phone') expect(await page.evaluate(() => document.documentElement.scrollWidth), p).toBeLessThanOrEqual(391)
    }
  }
})
