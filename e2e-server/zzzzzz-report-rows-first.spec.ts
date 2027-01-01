import { test, expect, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/*
 * 1 Jan, the user: a report is its rows. Its name, tabs and buttons take one slim line, the rows start right under the filters,
 * and the totals come after the rows in the size of the rows. Every report, every role, a desktop and a phone in Arabic.
 */
const SHOTS = process.env.SHOTS_DIR, PW = 'Profix-e2e-2026', PHONE = { width: 390, height: 844 }
test.use({ storageState: { cookies: [], origins: [] } })
test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })
const signIn = async (page: Page, who: string, lang: string) => {
  await page.addInitScript(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
}
const TOTALS = '.kpis, .rv-kpi-wrap, .rx-viz > .rx-kpis, .mis-metrics, .gl-summary, .soa-head, .aging-strip'
const GROUPS = [
  ['reports/stock-valuation', 'reports/ledger', 'reports/receivables-aging', 'reports/sales-margin', 'reports/low-stock', 'reports/procurement-status', 'reports/sales-reports', 'reports/sales-performance', 'reports/category-brand', 'reports/profitability', 'reports/crm-leads'],
  ['sales/register', 'sales/daily-sales', 'sales/cash-collection', 'sales/pending-deliveries', 'sales/last-rates', 'sales/salesman-reports', 'procurement/register', 'procurement/grn-register', 'procurement/last-rates', 'finance/purchase-register'],
  ['finance/statements', 'finance/ledger', 'finance/trial-balance', 'finance/pnl', 'finance/balance-sheet', 'finance/payables-ageing', 'finance/payables-due', 'finance/monthly-ageing', 'finance/cost-centres', 'finance/cancelled-invoices', 'finance/vat-transactions', 'finance/cash-vat', 'finance/cash-flow', 'finance/vat', 'finance/corporate-tax'],
]
for (const phone of [false, true]) for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) for (const [i, list] of GROUPS.entries()) test(`rows first: ${who}, part ${i + 1}${phone ? ', on a phone in Arabic' : ''}`, async ({ page }) => {
  test.setTimeout(150_000)
  if (phone) await page.setViewportSize(PHONE)
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)))
  await signIn(page, who, phone ? 'ar' : 'en')
  const opened: string[] = []
  for (const r of list) {
    await page.goto(`/#/${r}`)
    if (!await page.locator('main.rep-lean .page-anim h1:visible').or(page.locator('main .page-anim').getByText(/^(No access|لا توجد صلاحية)$/).filter({ visible: true })).first().waitFor({ timeout: 3_500 }).then(() => true, () => false)) continue
    // a report kept from this role says so, with no report under it
    const closed = page.locator('main .page-anim').getByText(/^(No access|لا توجد صلاحية)$/).filter({ visible: true })
    await expect(page.locator('main .page-anim h1:visible').or(closed).first(), r).toBeVisible()
    if (await closed.count()) continue
    const head = page.locator('main.rep-lean .page-anim h1:visible').first()
    await expect(head, r).toBeVisible(); opened.push(r)
    await page.waitForTimeout(500)
    const m = await page.evaluate(totals => {
      const see = (s: string) => [...document.querySelectorAll<HTMLElement>(`main .page-anim :is(${s})`)].filter(e => e.offsetParent)
      const top = (e: Element) => e.getBoundingClientRect().top + scrollY
      const rows = see('.dt').filter(e => !e.closest('.chart-card, .extra-card, .mis-chart')), sums = see(totals)
      const box = see('.kpi, .rx-kpi, .mis-metric')
      return { rows: rows.length ? Math.min(...rows.map(top)) : null, sums: sums.length ? Math.min(...sums.map(top)) : null, over: document.documentElement.scrollWidth - innerWidth,
        big: see('.kpi-value, .rx-kpi-value, .mis-metric-value').filter(e => parseFloat(getComputedStyle(e).fontSize) > 15).length,
        out: box.filter(b => [...b.querySelectorAll('*')].some(c => { const x = c.getBoundingClientRect(), y = b.getBoundingClientRect(); return x.width > 2 && (x.right > y.right + 1 || x.left < y.left - 1) })).length }
    }, TOTALS)
    expect.soft(m.over, `${r}: runs off the side`).toBeLessThanOrEqual(1)
    expect.soft(m.big, `${r}: a total larger than the rows`).toBe(0)
    expect.soft(m.out, `${r}: a figure out of its box`).toBe(0)
    if (m.rows !== null && m.sums !== null) expect.soft(m.sums, `${r}: the totals come after the rows`).toBeGreaterThan(m.rows)
    if (!phone) expect.soft((await head.boundingBox())!.height, `${r}: the name takes one slim line`).toBeLessThan(30)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${phone ? 'phone-ar' : 'desktop'}-${who}-${r.replace('/', '-')}.png`, fullPage: true })
  }
  if (who === 'layla') expect(opened).toEqual(list)
  expect(errors).toEqual([])
})

test('the small i opens what the report says about itself, and closes it', async ({ page }) => {
  await signIn(page, 'layla', 'en')
  for (const [r, words] of [['sales/register', 'returns negative'], ['reports/profitability', 'gross profit'], ['finance/ledger', '']] as const) {
    await page.goto(`/#/${r}`)
    const i = page.getByTestId('page-info').filter({ visible: true }), text = page.locator('main .page-anim :is(.page-sub > .muted, .mis-what)').first()
    await expect(i).toHaveAttribute('aria-expanded', 'false'); await expect(text).toBeHidden()
    await i.click(); await expect(text).toBeVisible(); if (words) await expect(text).toContainText(words)
    await i.click(); await expect(text).toBeHidden()
  }
  // a working screen keeps its sentence in view
  await page.goto('/#/sales/customers'); await expect(page.locator('main')).not.toHaveClass(/rep-lean/)
})
