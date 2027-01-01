import { test, expect, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/*
 * 31 Dec, the client: any report opens with only its dates at the top. A Filters button beside the dates opens the rest, and
 * the list of other reports steps aside. 1 Jan, the user: the top menu is always there, on every report, and the bar with
 * Back, Preview, Print and Export stays under it while the report is scrolled. The older scripts
 * open reports with everything in view (profix.e2e.reportsOpen); these open them as a person does.
 */
const SHOTS = process.env.SHOTS_DIR, PW = 'Profix-e2e-2026'
const PHONE = { width: 390, height: 844 }
test.use({ storageState: { cookies: [], origins: [] }, deviceScaleFactor: 2 })
test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string, lang = 'en') => {
  await page.addInitScript(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
}
const html = (page: Page) => page.locator('html')
const fits = async (page: Page, what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${what}: runs off the side`).toBeLessThanOrEqual(1)
/** What stands behind the Filters button and can be seen now. */
const behind = (page: Page) => page.locator('.rf-btn').first().evaluate(b => { let n = 0; for (let e = b.nextElementSibling; e; e = e.nextElementSibling) if (!e.matches('.rf-break, .toolbar-spacer, .seg[data-dflt]' /* Summary or By line stays in reach (1 Jan) */) && (e as HTMLElement).offsetParent) n++; return n })

/** True for a report this role may open; one it may not says so, or shows another screen. */
const opens = async (page: Page) => {
  const closed = page.locator('main .page-anim').getByText(/^(No access|لا توجد صلاحية)$/).filter({ visible: true })
  const head = page.locator('main.rep-lean .page-anim h1:visible')
  if (!await head.or(closed).first().waitFor({ timeout: 3_500 }).then(() => true, () => false)) return false
  return !await closed.count() && !!await page.locator('.report-share').count()
}
/** Scrolled to its end and back, the bar rests right under the header, whole, with nothing of the report over it. */
const stays = async (page: Page, what: string, bar = '.pinned-bar') => {
  for (const at of ['end', 'middle', 'top'] as const) {
    await page.evaluate(a => scrollTo(0, a === 'end' ? 1e6 : a === 'middle' ? document.documentElement.scrollHeight / 2 : 0), at); await page.waitForTimeout(350)
    const m = await page.evaluate(b => {
      const e = [...document.querySelectorAll<HTMLElement>(b)].filter(x => x.offsetParent), r = e[0]?.getBoundingClientRect()
      const head = Math.max(0, ...[...document.querySelectorAll<HTMLElement>('.topnav, .topbar')].filter(x => x.offsetParent).map(x => x.getBoundingClientRect().bottom))
      const over = e[0] ? [...e[0].querySelectorAll<HTMLElement>('button')].filter(x => x.offsetParent).filter(x => { const q = x.getBoundingClientRect(), t = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); return !t || !x.contains(t) }).map(x => x.textContent) : []
      return { bars: e.length, gap: r ? r.top - head : NaN, left: r?.left, right: r ? innerWidth - r.right : NaN, tall: r?.height ?? 0, over, scrolled: scrollY > 200 }
    }, bar)
    expect.soft(m.bars, `${what}: one bar`).toBe(1)
    expect.soft(m.over, `${what}, ${at}: a button that cannot be pressed`).toEqual([])
    expect.soft(m.gap, `${what}, ${at}: the bar is under the header`).toBeGreaterThanOrEqual(-1)
    if (m.scrolled) expect.soft(m.gap, `${what}, ${at}: the bar left the top`).toBeLessThanOrEqual(1)
    expect.soft(m.tall, `${what}: the bar is slim`).toBeLessThanOrEqual(112)
  }
}

const REPORTS = ['reports/stock-valuation', 'reports/ledger', 'reports/receivables-aging', 'reports/sales-margin', 'reports/low-stock', 'reports/procurement-status', 'reports/sales-reports', 'reports/sales-performance',
  'reports/category-brand', 'reports/profitability', 'reports/crm-leads', 'sales/register', 'sales/daily-sales', 'sales/cash-collection', 'sales/pending-deliveries', 'sales/last-rates', 'procurement/register', 'procurement/grn-register', 'procurement/last-rates', 'finance/purchase-register',
  'finance/statements', 'finance/ledger', 'finance/trial-balance', 'finance/pnl', 'finance/balance-sheet', 'finance/payables-ageing', 'finance/payables-due', 'finance/monthly-ageing', 'finance/cost-centres',
  'finance/cancelled-invoices', 'finance/vat-transactions', 'finance/cash-vat']
for (const phone of [false, true]) for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) test(`every report opens under the menus, with only its dates, and its bar stays: ${who}${phone ? ' on a phone, in Arabic' : ''}`, async ({ page }) => {
  test.setTimeout(240_000)
  if (phone) await page.setViewportSize(PHONE)
  const errors: string[] = []; page.on('pageerror', e => errors.push(String(e)))
  await signIn(page, who, phone ? 'ar' : 'en')
  const opened: string[] = []
  for (const r of REPORTS) {
    await page.goto(`/#/${r}`)
    // the menus are there, whether or not this role may open the report
    await expect(page.locator('.topbar')).toBeVisible(); await expect(page.locator(phone ? '.mob-bar' : '.topnav')).toBeVisible()
    await expect(html(page)).not.toHaveClass(/full-view/); await expect(page.getByTestId('full-view-exit')).toHaveCount(0)
    if (!await opens(page)) continue
    opened.push(r)
    await page.waitForTimeout(250)
    await stays(page, r)
    const btn = page.locator('.rf-btn:visible').first()
    if (await btn.count()) {
      await expect(btn).toHaveAttribute('aria-expanded', 'false')
      expect(await behind(page), `${r}: only the dates stand open`).toBe(0)
      await fits(page, r)
      await btn.click()
      // on a phone the button opens the dates or the month too, so it is there even when nothing else is behind it (1 Jan)
      expect(await behind(page) + await page.locator('.rf-open .date-slicer:visible').count() /* the slider of the dates waits behind it too (1 Jan) */ + (phone ? await page.locator('.rf-open label:visible').count() : 0), `${r}: the button opens the rest`).toBeGreaterThan(0)
      await fits(page, `${r} with its filters`)
      await btn.click()
      expect(await behind(page), `${r}: and closes it`).toBe(0)
    } else await fits(page, r)
  }
  test.info().annotations.push({ type: 'opened', description: `${who}: ${opened.join(', ')}` })
  if (who === 'layla') expect(opened).toEqual(REPORTS)
  if (who === 'arjun') expect(opened).toEqual(expect.arrayContaining(['finance/trial-balance', 'finance/statements', 'finance/ledger']))
  await page.goto('/#/reports/home')
  await expect(html(page)).not.toHaveClass(/full-view/)
  await expect(page.getByTestId('user-menu')).toBeVisible()
  expect(errors).toEqual([])
})

for (const phone of [false, true]) test(`Sales Register${phone ? ' on a phone' : ''}: a filter stays set while closed, the button counts it, and it prints`, async ({ page }) => {
  const at = phone ? 'phone' : 'desk'
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, 'layla'); await page.goto('/#/sales/register')
  const btn = page.getByTestId('reg-bar-filters'), rows = page.locator('main table tbody tr:visible')
  await expect(btn).toHaveText('Filters')
  await expect.poll(() => rows.count()).toBeGreaterThan(1)
  const all = await rows.count()
  await shot(page, `full-register-${at}-1-closed`)
  await btn.click(); await shot(page, `full-register-${at}-2-open`)
  const branch = page.getByTestId('reg-bar').locator('select').filter({ has: page.locator('option', { hasText: 'Sharjah' }) }).first()
  await branch.selectOption({ label: (await branch.locator('option', { hasText: 'Sharjah' }).first().textContent())! })
  await expect(btn).toHaveText('Filters (1)')
  await btn.click()
  await expect(branch).toBeHidden()
  await expect(btn).toHaveText('Filters (1)')
  await expect.poll(() => rows.count()).toBeLessThan(all)
  await shot(page, `full-register-${at}-3-counted`)
  // the printed page still names the filter that is closed on the screen
  await page.getByTestId('share-preview').click()
  await expect(page.frameLocator('[data-testid=xp-paper]').locator('body')).toContainText('Sharjah')
  await page.keyboard.press('Escape')
  await btn.click(); await expect(branch.locator('option:checked')).toContainText('Sharjah')
  // only Full screen folds the menus; the bar stays at the top of the screen, and Exit brings the menus back
  await page.getByTestId('share-full').click()
  await expect(page.locator('.topbar')).toBeHidden(); await stays(page, 'full screen')
  await shot(page, `full-register-${at}-4-full-screen`)
  await page.getByTestId('full-view-exit').click()
  await expect(html(page)).not.toHaveClass(/full-view/); await expect(page.locator('.topbar')).toBeVisible()
  await expect(btn).toHaveText('Filters (1)')
})

for (const phone of [false, true]) test(`the list of reports steps aside and comes back${phone ? ' on a phone' : ''}`, async ({ page }) => {
  const at = phone ? 'phone' : 'desk'
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, 'layla')
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByTestId('sr-list-open')).toBeVisible()
  await expect(page.getByTestId('sr-table')).toBeVisible()
  await expect(page.getByTestId('sr-group').first()).toBeHidden()
  await shot(page, `full-sales-reports-${at}-1`)
  await page.getByTestId('sr-list-open').click()
  await expect(page.getByTestId('sr-group').first()).toBeVisible()
  await shot(page, `full-sales-reports-${at}-2-list`)
  await page.locator('.sr-list label').filter({ hasText: /^\s*Customer \+ Item Wise\s*$/ }).click()
  await expect(page.getByTestId('sr-group').first()).toBeHidden()
  await expect(page.locator('main')).toContainText('Customer + Item Wise')
  await fits(page, 'sales reports')
  await page.goto('/#/finance/statements')
  await expect(page.getByTestId('soa-list-open')).toBeVisible()
  await page.getByTestId('soa-list-open').click()
  await expect(page.getByTestId('soa-list-open')).toHaveCount(0)
  await fits(page, 'statements with the open balances')
  await page.goto('/#/reports/profitability')
  await expect(page.getByTestId('mis-bar-filters')).toBeVisible()
  await shot(page, `full-profitability-${at}-1`)
  if (!phone) {
    await page.getByTestId('mis-views-open').click()
    await expect(page.getByTestId('mis-views-open')).toHaveCount(0)
  }
  await shot(page, `full-profitability-${at}-2-list`)
})

for (const phone of [false, true]) test(`Report Explorer: a picked report takes the page, and Reports brings the folders back${phone ? ' on a phone' : ''}`, async ({ page }) => {
  const at = phone ? 'phone' : 'desk'
  if (phone) await page.setViewportSize(PHONE)
  await signIn(page, 'layla')
  await page.goto('/#/reports/report-explorer')
  await expect(page.getByTestId('xp-side')).toBeVisible()
  await expect(html(page)).not.toHaveClass(/full-view/)
  await shot(page, `full-explorer-${at}-1-folders`)
  await page.getByTestId('xp-search').fill('receivable')
  await page.getByTestId('xp-lib-accounts-accounts-receivable').click()
  await expect(page.getByTestId('xp-side')).toHaveCount(0)
  await expect(html(page)).not.toHaveClass(/full-view/); await expect(page.locator('.topbar')).toBeVisible()
  await expect(page.locator('.xp-sheet').getByRole('table').first()).toBeVisible({ timeout: 20_000 })
  await shot(page, `full-explorer-${at}-2-report`)
  await fits(page, 'explorer')
  await stays(page, 'explorer', '.xp-head.pinned-bar')
  // every button above the report can be reached
  const over = await page.locator('.xp-acts').evaluate(e => [...e.querySelectorAll('button')].filter(b => (b as HTMLElement).offsetParent && (b.getBoundingClientRect().right > innerWidth + 1 || b.getBoundingClientRect().left < -1)).map(b => b.textContent))
  expect(over).toEqual([])
  await page.getByTestId('xp-show').click()
  await expect(page.getByTestId('xp-side')).toBeVisible()
  await shot(page, `full-explorer-${at}-3-folders-back`)
})

test('working screens, dashboards and a report made in the builder keep their menus', async ({ page }) => {
  await signIn(page, 'layla')
  for (const r of ['sales/invoices', 'inventory/stock', 'finance/home', 'finance/bank', 'reports/home', 'reports/mis', 'reports/report-hub', 'crm/home']) {
    await page.goto(`/#/${r}`); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.waitForTimeout(400)
    await expect(html(page), r).not.toHaveClass(/full-view/)
  }
  await page.goto('/#/reports/builder')
  await page.getByTestId('rs-name').fill('Invoices full')
  await page.getByTestId('rs-go').click()
  await expect(page.getByTestId('rb-steps')).toBeVisible()
  await expect(html(page)).not.toHaveClass(/full-view/)
  await page.getByTestId('rb-run').click()
  await expect(page.getByTestId('rb-table')).toBeVisible()
  await expect(html(page)).not.toHaveClass(/full-view/); await stays(page, 'builder')
  await shot(page, 'full-builder-desk')
  for (const r of ['reports/mis', 'reports/my-dashboards', 'reports/insights']) { await page.goto(`/#/${r}`); await expect(page.locator('.pinned-bar')).toBeVisible(); await page.waitForTimeout(600); await stays(page, r) }
  // the Export menu opens from the bar while the report is scrolled, and its choices can be pressed
  await page.goto('/#/reports/stock-valuation'); await expect(page.locator('main table tbody tr').first()).toBeVisible()
  await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(400)
  const y = await page.evaluate(() => scrollY); expect(y).toBeGreaterThan(60) // the cards are hidden since 1 Jan, so this page is shorter
  await page.getByTestId('share-preview').focus(); await page.keyboard.press('Tab'); await page.waitForTimeout(300)
  expect(await page.evaluate(() => scrollY), 'the keyboard on the bar does not move the page').toBe(y)
  await page.getByTestId('share-export').click()
  await page.locator('.export-pop .export-item').first().click({ trial: true })
})
