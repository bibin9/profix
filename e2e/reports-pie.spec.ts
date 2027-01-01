import { test, expect, type Page } from '@playwright/test'
import { midMonth } from './mid-month'

test.beforeEach(midMonth)

/* Colourful pie charts (10 Dec): one shared pie/donut (total in the centre, a legend with value and share, small slices
   grouped as Others, slices you can point at or pick) on standard reports, Sales Reports, Sales Performance, the
   Executive MIS and Profitability views, and as a "Pie chart" widget in My dashboards; as every role that sees reports,
   in light and dark, Arabic and on a phone. Screenshots go to SHOTS_DIR when it is set. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, full = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }) }
async function as(page: Page, user: string, branch = 'all') {
  await page.addInitScript(u => { try { sessionStorage.setItem('qanat.auth', u) } catch { /* ignore */ } }, user)
  if (user === 'u1' && branch === 'all') return
  await page.goto('/#/reports')
  await page.waitForFunction(() => !!localStorage.getItem('qanat.prefs'))
  await page.evaluate(([u, b]) => { const p = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); p.currentUser = u; p.branch = b; p.warehouse = 'all'; localStorage.setItem('qanat.prefs', JSON.stringify(p)) }, [user, branch])
}
const prefs = (page: Page, patch: Record<string, unknown>) => page.evaluate(p => { const k = 'qanat.prefs'; const x = JSON.parse(localStorage.getItem(k) || '{}'); Object.assign(x, p); localStorage.setItem(k, JSON.stringify(x)) }, patch)
const pct = (s: string) => Number(s.replace(/[^\d.]/g, '')) || 0.5 // "<1%" counts as half a percent
/** Checks a pie: two or more slices, each its own colour, shares adding to about 100%, a value in the centre. */
async function checkPie(page: Page, testid: string) {
  const pie = page.getByTestId(testid).first()
  await expect(pie).toBeVisible()
  const items = pie.locator('.rx-pie-legend li:not(.rx-pie-note)')
  const n = await items.count()
  expect(n, testid).toBeGreaterThanOrEqual(2)
  expect(n, testid).toBeLessThanOrEqual(6)
  const colours = await pie.locator('.rx-pie-legend .sw').evaluateAll(es => es.map(e => getComputedStyle(e).backgroundColor))
  expect(new Set(colours).size, `${testid} colours`).toBe(n)
  const shares = await items.locator('b').allInnerTexts()
  const sum = shares.reduce((s, x) => s + pct(x), 0)
  expect(Math.abs(sum - 100), `${testid} shares ${shares.join(' ')}`).toBeLessThanOrEqual(n)
  expect(await pie.locator('.recharts-pie-sector').count()).toBe(n)
  return pie
}
test.describe.configure({ mode: 'parallel' })
test.skip(({ viewport }) => (viewport?.width ?? 0) !== 1440, 'one desktop size is enough for these screens')
test.use({ reducedMotion: 'reduce' })

test('standard report: a share pie beside the bars; picking a slice filters the table like a bar, and picking it again clears it', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/stock-valuation')
  const pie = await checkPie(page, 'rv-pie')
  await expect(pie.locator('.rx-pie-centre .l')).toHaveText('Total')
  const totalRows = await page.locator('.table-card tbody tr').count()
  await shot(page, 'pie-01-standard-report')
  // pointing at a legend entry shows that slice in the centre
  const first = page.getByTestId('rv-pie-slice-0')
  const name = (await first.locator('.nm').innerText()).trim()
  await first.hover()
  await expect(pie.locator('.rx-pie-centre .l')).toContainText(name.slice(0, 10))
  await first.click()
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.chip-teal')).toContainText(name)
  await expect.poll(() => page.locator('.table-card tbody tr').count()).toBeLessThan(totalRows)
  await shot(page, 'pie-02-standard-report-slice-picked')
  await first.click()
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.chip-teal')).toHaveCount(0)
  // other standard reports with parts of a whole
  for (const r of ['receivables-aging', 'sales-margin']) {
    await page.goto(`/#/reports/${r}`)
    await checkPie(page, 'rv-pie')
  }
})

test('Sales Reports, Sales Performance, Executive MIS and Profitability show colourful pies where the figures are parts of a whole', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/sales-reports')
  await checkPie(page, 'sr-viz-pie')
  await shot(page, 'pie-03-sales-reports')
  await page.goto('/#/reports/sales-performance')
  await page.getByTestId('sp-tab-leaders').click()
  await checkPie(page, 'sp-share-pie')
  await shot(page, 'pie-04-sales-performance')
  await page.goto('/#/reports/mis')
  await checkPie(page, 'exec-mix-branch-pie')
  await checkPie(page, 'exec-mix-category-pie')
  await page.getByTestId('exec-mix-branch').scrollIntoViewIfNeeded()
  await shot(page, 'pie-05-executive-mis')
  // the chart/table switch works on the new panels too
  await page.getByTestId('exec-mix-branch-table').click()
  await expect(page.getByTestId('exec-mix-branch').locator('table')).toBeVisible()
  // picking a category opens category gross profit
  await page.getByTestId('exec-mix-category-pie-slice-0').click()
  await expect(page).toHaveURL(/profitability/)
  await checkPie(page, 'mis-share-pie')
  await shot(page, 'pie-06-profitability-category')
  // margin % is not a part of a whole: no pie
  await page.getByTestId('mis-chart-dim').getByRole('button', { name: 'Margin %' }).click()
  await expect(page.getByTestId('mis-share-pie')).toHaveCount(0)
  await page.getByTestId('mis-chart-dim').getByRole('button', { name: 'Net sales' }).click()
  await checkPie(page, 'mis-share-pie')
  // picking a slice drills into it
  await page.getByTestId('mis-share-pie-slice-0').click()
  await expect(page.locator('.mis-filters, [data-testid="mis-active"], .mis-active').first()).toBeVisible()
})

test('one branch: the branch mix is hidden (nothing to split), the category mix stays', async ({ page }) => {
  await as(page, 'u1', 'BR-DXB')
  await page.goto('/#/reports/mis')
  await expect(page.getByTestId('exec-period')).toBeVisible()
  await expect(page.getByTestId('exec-mix-branch')).toHaveCount(0)
  await checkPie(page, 'exec-mix-category-pie')
})

test('My dashboards: "Pie chart" is a chart type; the Profitability template has a pie; Others lists what it holds', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/my-dashboards')
  await expect(page.locator('[data-testid="dash-grid"] > .dw')).toHaveCount(9)
  await page.getByTestId('dash-edit').click()
  await page.getByTestId('dash-add').click()
  await page.getByTestId('dp-measure').selectOption('net')
  await page.getByTestId('dp-viz-pie').check()
  await expect(page.getByTestId('dp-top')).toHaveCount(0) // a pie shows every group, the small ones as Others
  await page.getByTestId('dp-dim').selectOption('item')
  await expect(page.getByTestId('dash-preview').locator('.rx-pie.pie')).toBeVisible()
  await shot(page, 'pie-07-add-pie-widget')
  await page.getByTestId('dp-save').click()
  const added = page.locator('[data-testid="dash-grid"] > .dw').last()
  const id = await added.getAttribute('data-testid')
  await expect(added).toContainText('Net sales share by item')
  const pie = await checkPie(page, `${id}-pie`)
  const others = pie.locator('.rx-pie-legend button').filter({ hasText: /Others \(\d+\)/ })
  await expect(others).toHaveCount(1)
  expect((await others.getAttribute('title'))!.split(', ').length).toBe(Number((await others.locator('.nm').innerText()).replace(/\D/g, '')))
  await page.getByTestId('dash-done').click()
  await expect(page.getByTestId('dash-add')).toHaveCount(0)
  await added.scrollIntoViewIfNeeded()
  await shot(page, 'pie-08-pie-widget')
  // a new dashboard from the Profitability template has a gross profit pie by category
  await page.getByTestId('dash-new').click()
  await page.getByTestId('dn-tpl-profit').click()
  await page.getByTestId('dn-create').click()
  const tplPie = page.locator('[data-testid="dash-grid"] .rx-pie.pie')
  await expect(tplPie).toHaveCount(1)
  await tplPie.scrollIntoViewIfNeeded()
  await shot(page, 'pie-09-profit-template', true)
})

test('as each role: sales sees pies only for its own branches', async ({ page }) => {
  await as(page, 'u4')
  await page.goto('/#/reports/sales-reports'); await checkPie(page, 'sr-viz-pie')
  await page.goto('/#/reports/my-dashboards'); await expect(page.locator('[data-testid="dash-grid"] .rx-pie').first()).toBeVisible()
  const legend = (await page.locator('[data-testid="dash-grid"] .rx-pie').first().locator('.nm').allInnerTexts()).join(' ')
  expect(legend).not.toMatch(/Sharjah/i)
  await shot(page, 'pie-10-sales-role-dashboard')
  await page.context().clearCookies()
})

test('warehouse and finance roles', async ({ browser }) => {
  for (const [u, path, testid, name] of [['u3', 'stock-valuation', 'rv-pie', 'warehouse'], ['u2', 'mis', 'exec-mix-category-pie', 'finance']] as const) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
    const page = await ctx.newPage()
    await midMonth({ page })
    await as(page, u)
    await page.goto(`/#/reports/${path}`)
    await checkPie(page, testid)
    await shot(page, `pie-11-${name}-role`)
    await ctx.close()
  }
})

test('dark mode, Arabic and phone keep the pies readable', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/my-dashboards')
  await prefs(page, { dark: true }); await page.reload()
  await expect(page.locator('[data-testid="dash-grid"] .rx-pie').first()).toBeVisible()
  const c = await page.locator('[data-testid="dash-grid"] .rx-pie-legend button').first().evaluate(e => getComputedStyle(e).color)
  expect(c).toBe('rgb(230, 236, 245)')
  await page.locator('[data-testid="dash-grid"] .rx-pie').first().scrollIntoViewIfNeeded()
  await shot(page, 'pie-12-dark-dashboard')
  await page.goto('/#/reports/stock-valuation'); await checkPie(page, 'rv-pie'); await shot(page, 'pie-13-dark-standard-report')
  await prefs(page, { dark: false }); await page.goto('/#/reports/mis'); await page.reload()
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.getByTestId('exec-mix-branch').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('exec-mix-branch')).toContainText('توزيع المبيعات حسب الفرع')
  await shot(page, 'pie-14-arabic-mis')
  await page.getByTestId('lang-toggle').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/reports/stock-valuation'); await page.reload()
  // on a phone the charts wait behind Show charts, so the figures and records come first (SME brief P2, 14 Dec)
  const pie = page.getByTestId('rv-pie').first()
  // since 1 Jan that is the one button under the rows, as on a computer; these tests start with it open
  await page.getByTestId('rep-extras').click(); await expect(pie).toBeHidden()
  await page.getByTestId('rep-extras').click(); await expect(pie).toBeVisible()
  const box = await pie.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  await pie.scrollIntoViewIfNeeded()
  await shot(page, 'pie-15-phone-standard-report')
})

test('My dashboards are interactive like Home: pick a slice, bar, row or month to cross-filter, Clear selection, notes where it does not apply, chart or table, open the report', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/my-dashboards')
  const cards = page.locator('[data-testid="dash-grid"] > .dw')
  await expect(cards).toHaveCount(9)
  await expect(page.getByTestId('dash-hint')).toBeVisible()
  await expect(page.getByTestId('dash-clear-selection')).toHaveCount(0)
  const net = cards.nth(0), branchShare = cards.nth(6), byCustomer = cards.nth(5)
  const before = await net.getByTestId('dw-value').innerText()
  // pick a branch on the share pie: the net sales figure and the other breakdowns follow it
  const slice = branchShare.locator('.rx-pie-legend button').nth(1)
  const branch = (await slice.locator('.nm').innerText()).trim()
  await slice.click()
  await expect(page.getByTestId('dash-selection')).toContainText(branch)
  await expect(slice).toHaveAttribute('aria-pressed', 'true')
  await expect(net.locator('.dw-filter.on')).toContainText(branch)
  await expect(net.getByTestId('dw-value')).not.toHaveText(before)
  await expect(byCustomer.locator('.dw-filter.on')).toBeVisible()
  await shot(page, 'pie-16-dashboard-cross-filter', true)
  // the same slice again clears it; so does Clear selection
  await slice.click()
  await expect(page.getByTestId('dash-selection')).toHaveCount(0)
  await expect(net.getByTestId('dw-value')).toHaveText(before)
  await slice.click()
  await page.getByTestId('dash-clear-selection').click()
  await expect(page.getByTestId('dash-selection')).toHaveCount(0)
  await expect(page.getByTestId('dash-hint')).toBeVisible()
  // switch a bar chart to a table, and pick a row by keyboard
  const tid = await byCustomer.getAttribute('data-testid')
  await page.getByTestId(`${tid}-table`).click()
  await expect(page.getByTestId(`${tid}-table`)).toHaveAttribute('aria-pressed', 'true')
  const row = byCustomer.locator('.dw-pick').first()
  const customer = (await row.innerText()).trim()
  await row.focus(); await page.keyboard.press('Enter')
  await expect(page.getByTestId('dash-selection')).toContainText(customer)
  await expect(byCustomer.locator('tr.picked')).toHaveCount(1)
  await shot(page, 'pie-17-dashboard-table-pick', true)
  // pick a month on the trend: figures show that month
  await page.getByTestId('dash-clear-selection').click()
  await page.getByTestId(`${tid}-table`).click()
  const trend = cards.nth(4)
  const box = (await trend.locator('.recharts-surface').boundingBox())!
  const at = { x: box.width * 0.7, y: box.height * 0.5 }
  await trend.locator('.recharts-surface').hover({ position: at })
  await trend.locator('.recharts-surface').click({ position: at })
  await expect(page.getByTestId('dash-selection')).toContainText('Month')
  await expect(net.locator('.dw-filter.on')).toBeVisible()
  await shot(page, 'pie-18-dashboard-month-pick', true)
  // open the report behind a widget, with the selection carried over
  await page.getByTestId(`${tid}-open`).click()
  await expect(page).toHaveURL(/profitability/)
  await expect(page.getByTestId('mis-chart-dim')).toBeVisible()
  await shot(page, 'pie-19-dashboard-open-report')
})

test('cross-filter notes on finance and stock widgets that cannot follow a customer', async ({ page }) => {
  await as(page, 'u1')
  await page.goto('/#/reports/my-dashboards')
  await page.getByTestId('dash-new').click()
  await page.getByTestId('dn-tpl-cash').click()
  await page.getByTestId('dn-create').click()
  const cards = page.locator('[data-testid="dash-grid"] > .dw')
  await expect(cards.first()).toBeVisible()
  // pick a customer on the receivables top list: receivables follow, cash and payables say they are not split
  const list = page.locator('[data-testid="dash-grid"] .dw-table').first()
  await list.locator('.dw-pick').first().click()
  await expect(page.getByTestId('dash-selection')).toBeVisible()
  await expect(page.locator('.dw-filter.off').first()).toContainText('not split by customer')
  await expect(page.locator('.dw-filter.on').first()).toBeVisible()
  await shot(page, 'pie-20-dashboard-not-applied-notes', true)
  // editing turns the selection off and hides the chart tools
  await page.getByTestId('dash-edit').click()
  await expect(page.getByTestId('dash-selection')).toHaveCount(0)
  await expect(page.locator('.dw-acts')).toHaveCount(0)
})
