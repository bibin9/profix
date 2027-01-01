import { test, expect, type Page } from '@playwright/test'
import { midMonth } from './mid-month'

test.beforeEach(midMonth)

/* Colourful report workspace (10 Dec): the blue-gray workspace and tinted panels on every report screen, KPI widgets
   and charts on Sales Reports worked out from its own rows, the illustrated empty state, and My dashboards (templates,
   add, change, move, resize, colour, remove, new and delete dashboards), as every role, on desktop and phone, in English
   and Arabic, light and dark. Screenshots go to SHOTS_DIR when it is set. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
async function as(page: Page, user: string, branch = 'all') {
  await page.addInitScript(u => { try { sessionStorage.setItem('qanat.auth', u) } catch { /* ignore */ } }, user)
  if (user === 'u1') return
  await page.goto('/#/reports')
  await page.waitForFunction(() => !!localStorage.getItem('qanat.prefs'))
  await page.evaluate(([u, b]) => { const p = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); p.currentUser = u; p.branch = b; p.warehouse = 'all'; localStorage.setItem('qanat.prefs', JSON.stringify(p)) }, [user, branch])
}
const prefs = (page: Page, patch: Record<string, unknown>) => page.evaluate(p => { const k = 'qanat.prefs'; const x = JSON.parse(localStorage.getItem(k) || '{}'); Object.assign(x, p); localStorage.setItem(k, JSON.stringify(x)) }, patch)
test.describe.configure({ mode: 'parallel' })
test.skip(({ viewport }) => (viewport?.width ?? 0) !== 1440, 'one desktop size is enough for these screens')
test.use({ reducedMotion: 'reduce' })

test('every report screen sits on the blue-gray workspace with tinted filter, chart and table panels', async ({ page }) => {
  await as(page, 'u1')
  for (const r of ['sales-reports', 'sales-margin', 'receivables-aging', 'stock-valuation', 'sales-performance', 'report-hub', 'mis', 'profitability', 'insights', 'builder', 'sales', 'my-dashboards']) {
    await page.goto(`/#/reports/${r}`)
    await expect(page.locator('main#main.rx')).toBeVisible()
    await expect.poll(() => page.locator('main#main').evaluate(e => getComputedStyle(e).backgroundColor), { message: r }).toBe('rgb(232, 238, 247)')
  }
  // a standard report: tinted filter bar, a calm white chart card (round 8), blue table panel with a tinted header and stripes
  await page.goto('/#/reports/sales-margin')
  const bg = (sel: string) => page.locator(sel).first().evaluate(e => getComputedStyle(e).backgroundColor)
  expect(await bg('.toolbar')).not.toBe('rgb(255, 255, 255)')
  // the chart card is the theme's own card colour (Daylight, everyone's look since 10 Dec, has a near-white card), not a tinted panel
  const card = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--card)'; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c })
  expect(await bg('.chart-card')).toBe(card)
  expect(await bg('.table-card')).toBe('rgb(232, 239, 249)')
  expect(await bg('.table-card th')).toBe('rgb(211, 224, 243)')
  expect(await bg('.table-card tbody tr:nth-child(2) td')).toBe('rgb(243, 246, 252)')
  // the KPI widgets add up the table's own columns; since 1 Jan they close the report in the size and colour of its rows
  await expect(page.getByTestId('rv-kpis')).toBeVisible()
  await expect(page.locator('[data-testid="rv-kpis"] .rx-kpi.rich')).toHaveCount(1)
  const rich = page.locator('[data-testid="rv-kpis"] .rx-kpi.rich').first()
  expect(await rich.evaluate(e => getComputedStyle(e).color)).toBe(await page.locator('main#main').evaluate(e => getComputedStyle(e).color))
  expect(await rich.locator('.rx-kpi-value').evaluate(e => getComputedStyle(e).fontSize)).toBe('14px')
  expect((await rich.boundingBox())!.y).toBeGreaterThan((await page.locator('.table-card').first().boundingBox())!.y)
  await shot(page, 'rc-01-standard-report')
  // other screens keep the plain workspace
  await page.goto('/#/sales/invoices')
  await expect(page.locator('main#main')).not.toHaveClass(/rx/)
})

test('Sales Reports: KPI widgets and charts come from the report rows; an empty report shows an illustration, not figures', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByTestId('sr-viz')).toBeVisible()
  await page.getByTestId('gr-show').selectOption('sum') // by line first (1 Jan)
  // invoices widget = the number of invoice groups in the summary
  const count = await page.getByTestId('sr-count').innerText()
  const groups = count.match(/in (\d+) groups/)![1]
  await expect(page.getByTestId('sr-viz-kpi-count')).toContainText(groups)
  await expect(page.getByTestId('sr-viz-trend')).toBeVisible()
  await expect(page.getByTestId('sr-viz-top')).toBeVisible()
  await shot(page, 'rc-02-sales-reports')
  // charts can be hidden and come back; the choice is kept
  await page.getByTestId('sr-viz-toggle').click()
  await expect(page.getByTestId('sr-viz-trend')).toHaveCount(0)
  await expect(page.getByTestId('sr-viz-toggle')).toHaveAttribute('aria-expanded', 'false')
  await page.reload()
  await expect(page.getByTestId('sr-viz-trend')).toHaveCount(0)
  await page.getByTestId('sr-viz-toggle').click()
  await expect(page.getByTestId('sr-viz-trend')).toBeVisible()
  // filtering narrows the widgets with the table
  await page.getByTestId('sr-cash-pos').check()
  await expect(page.getByTestId('sr-count')).not.toHaveText(count)
  // nothing in range: no widgets or charts, an illustrated empty state with a way out
  await page.getByTestId('sr-all').check()
  await page.getByTestId('sr-from').fill('2020-01-01'); await page.getByTestId('sr-to').fill('2020-01-02')
  await expect(page.getByTestId('sr-empty')).toBeVisible()
  await expect(page.getByTestId('sr-viz')).toHaveCount(0)
  await shot(page, 'rc-03-sales-reports-empty')
  await page.getByTestId('sr-reset').click()
  await expect(page.getByTestId('sr-viz')).toBeVisible()
})

test('My dashboards: a starter dashboard from real figures, then add, change, move, resize, colour and remove widgets (owner)', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/my-dashboards')
  await expect(page.getByRole('heading', { name: 'My dashboards', level: 1 })).toBeVisible()
  const cards = page.locator('[data-testid="dash-grid"] > .dw')
  await expect(cards).toHaveCount(9)
  // its net sales matches Profitability & Margins for the same period (year to date, all branches)
  const dashNet = await cards.first().getByTestId('dw-value').innerText()
  await shot(page, 'rc-04-my-dashboard', true)
  // editing tools appear only in edit mode
  await expect(page.getByTestId('dash-add')).toHaveCount(0)
  await expect(page.locator('.dw-tools')).toHaveCount(0)
  await page.getByTestId('dash-edit').click()
  await expect(page.getByTestId('dash-done')).toBeVisible()
  await expect(page.getByTestId('dash-edit')).toHaveCount(0)
  // the first widget cannot move earlier, the last cannot move later
  const first = await cards.first().getAttribute('data-testid'), last = await cards.last().getAttribute('data-testid')
  await expect(page.getByTestId(`${first}-up`)).toHaveCount(0)
  await expect(page.getByTestId(`${last}-down`)).toHaveCount(0)
  // add a widget from the side panel, with a live preview
  await page.getByTestId('dash-add').click()
  await expect(page.getByTestId('dash-panel')).toBeVisible()
  await page.getByTestId('dp-measure').selectOption('ar')
  await expect(page.getByTestId('dp-viz-trend')).toHaveCount(0) // a balance has no trend
  await page.getByTestId('dp-viz-bar').check()
  await page.getByTestId('dp-dim').selectOption('age')
  await page.locator('label:has([data-testid="dp-theme-violet"])').click()
  await page.getByTestId('dp-title').fill('Who is late')
  await expect(page.getByTestId('dash-preview')).toContainText('Who is late')
  await shot(page, 'rc-05-add-widget-panel')
  await page.getByTestId('dp-save').click()
  await expect(cards).toHaveCount(10)
  const added = cards.last()
  await expect(added).toContainText('Who is late')
  const id = await added.getAttribute('data-testid')
  // keyboard: move it earlier with Enter, focus stays on the moved widget's button
  await page.getByTestId(`${id}-up`).focus(); await page.keyboard.press('Enter')
  await expect(cards.nth(8)).toHaveAttribute('data-testid', id!)
  await expect(page.getByTestId(`${id}-up`)).toBeFocused()
  // resize: large spans the row
  await page.getByTestId(`${id}-size-l`).click()
  await expect(page.getByTestId(id!)).toHaveClass(/dw-l/)
  await expect(page.getByTestId(`${id}-size-l`)).toHaveAttribute('aria-pressed', 'true')
  // change it: a figure instead, in teal
  await page.getByTestId(`${id}-edit`).click()
  await page.getByTestId('dp-viz-kpi').check()
  await page.locator('label:has([data-testid="dp-theme-teal"])').click()
  await page.getByTestId('dp-save').click()
  await expect(page.getByTestId(id!)).toHaveClass(/solid/)
  expect(await page.getByTestId(id!).evaluate(e => getComputedStyle(e).backgroundImage)).toContain('rgb(11, 110, 116)')
  await page.getByTestId('dash-name').fill('Morning check')
  await page.getByTestId('dash-done').click()
  await shot(page, 'rc-06-my-dashboard-edited', true)
  // kept after a reload
  await page.reload()
  await expect(page.getByTestId(id!)).toBeVisible()
  await expect(page.getByTestId('dash-pick')).toHaveCount(0)
  // remove it
  await page.getByTestId('dash-edit').click()
  await page.getByTestId(`${id}-remove`).click()
  await expect(page.getByTestId(id!)).toHaveCount(0)
  await page.getByTestId('dash-done').click()
  // a second dashboard from the Inventory template, switch between them, then delete it
  await page.getByTestId('dash-new').click()
  await page.getByTestId('dn-name').fill('Stock')
  await page.locator('label:has([data-testid="dn-tpl-stock"])').click()
  await page.getByTestId('dn-create').click()
  await expect(page.getByTestId('dash-pick')).toHaveValue(/.+/)
  await expect(page.locator('[data-testid="dash-grid"]')).toContainText('Inventory value')
  await shot(page, 'rc-07-inventory-dashboard', true)
  await page.getByTestId('dash-pick').selectOption({ label: 'Morning check' })
  await expect(cards).toHaveCount(9)
  await page.getByTestId('dash-pick').selectOption({ label: 'Stock' })
  await page.getByTestId('dash-edit').click()
  await page.getByTestId('dash-delete').click()
  await page.getByTestId('dash-delete-confirm').click()
  await expect(page.getByTestId('dash-pick')).toHaveCount(0)
  await expect(cards).toHaveCount(9)
  // a blank dashboard shows the empty illustration with Add widget
  await page.getByTestId('dash-new').click()
  await page.locator('label:has([data-testid="dn-tpl-blank"])').click()
  await page.getByTestId('dn-create').click()
  await expect(page.getByTestId('dash-empty')).toBeVisible()
  await shot(page, 'rc-08-blank-dashboard')
  // the same net sales as Profitability & Margins
  await page.goto('/#/reports/profitability')
  await expect(page.getByTestId('m-net')).toContainText(dashNet)
})

test('My dashboards by role: finance sees cash, sales sees only their branches, warehouse has no finance widgets, HR has none', async ({ page }) => {
  // finance: the cash template is offered
  await as(page, 'u2')
  await page.goto('/#/reports/my-dashboards')
  await page.getByTestId('dash-new').click()
  await expect(page.getByTestId('dn-tpl-cash')).toBeAttached()
  await page.locator('label:has([data-testid="dn-tpl-cash"])').click()
  await page.getByTestId('dn-create').click()
  await expect(page.locator('[data-testid="dash-grid"]')).toContainText('Cash and bank')
  await shot(page, 'rc-09-finance-cash-dashboard', true)
})

test('My dashboards as sales (Dubai and Abu Dhabi only): no Sharjah figures, no finance widgets', async ({ page }) => {
  await as(page, 'u4', 'BR-DXB')
  await page.goto('/#/reports/my-dashboards')
  await expect(page.locator('[data-testid="dash-grid"] > .dw').first()).toBeVisible()
  await expect(page.locator('[data-testid="dash-grid"]')).not.toContainText('Sharjah')
  await page.getByTestId('dash-edit').click(); await page.getByTestId('dash-add').click()
  await expect(page.getByTestId('dp-measure').locator('option[value="ar"]')).toHaveCount(0)
  await expect(page.getByTestId('dp-measure').locator('option[value="net"]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('dash-panel')).toHaveCount(0)
  await page.getByTestId('dash-done').click()
  await shot(page, 'rc-10-sales-role-dashboard', true)
})

test('My dashboards as warehouse (Sharjah) and HR', async ({ page }) => {
  await as(page, 'u3', 'BR-SHJ')
  await page.goto('/#/reports/my-dashboards')
  await page.getByTestId('dash-new').click()
  await expect(page.getByTestId('dn-tpl-cash')).toHaveCount(0)
  await expect(page.getByTestId('dn-tpl-stock')).toBeAttached()
  await page.keyboard.press('Escape')
  await shot(page, 'rc-11-warehouse-dashboard', true)
})

test('My dashboards as HR: no figures for the role, and no buttons that would lead nowhere', async ({ page }) => {
  await as(page, 'u5')
  await page.goto('/#/reports/my-dashboards')
  const none = page.getByTestId('dash-none'), lock = page.getByText('No access')
  await expect(none.or(lock).first()).toBeVisible()
  await expect(page.getByTestId('dash-add')).toHaveCount(0)
  await expect(page.getByTestId('dash-new')).toHaveCount(0)
  await shot(page, 'rc-12-hr-dashboard')
})

test('dark mode, Arabic and the Daylight look keep the colours readable; phones stack the widgets', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/my-dashboards')
  await prefs(page, { dark: true }); await page.reload()
  await expect.poll(() => page.locator('main#main').evaluate(e => getComputedStyle(e).backgroundColor)).toBe('rgb(11, 19, 34)')
  await expect(page.locator('[data-testid="dash-grid"] > .dw').first()).toBeVisible()
  await shot(page, 'rc-13-dark-dashboard')
  await page.goto('/#/reports/sales-reports'); await expect(page.getByTestId('sr-viz')).toBeVisible(); await shot(page, 'rc-14-dark-sales-reports')
  await prefs(page, { dark: false, look: 'daylight' }); await page.goto('/#/reports/sales-margin'); await page.reload(); await expect(page.getByTestId('rv-kpis')).toBeVisible()
  await expect.poll(() => page.locator('main#main').evaluate(e => getComputedStyle(e).backgroundColor)).toBe('rgb(232, 238, 247)')
  await shot(page, 'rc-15-daylight-sales-margin')
  await prefs(page, { look: null }); await page.goto('/#/reports/my-dashboards'); await page.reload()
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('[data-testid="dash-grid"] > .dw').first()).toBeVisible()
  await shot(page, 'rc-16-arabic-dashboard')
  await page.getByTestId('lang-toggle').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  const w = await page.locator('[data-testid="dash-grid"] > .dw').first().evaluate(e => e.getBoundingClientRect().width)
  const g = await page.getByTestId('dash-grid').evaluate(e => e.getBoundingClientRect().width)
  expect(w).toBeGreaterThan(g - 2)
  await shot(page, 'rc-17-phone-dashboard')
  await page.goto('/#/reports/sales-reports'); await expect(page.getByTestId('sr-filters')).toBeVisible(); await shot(page, 'rc-18-phone-sales-reports')
})
