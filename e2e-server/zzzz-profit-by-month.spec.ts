import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { post, ready, signIn, uniq } from './acceptance-helpers'

/* 31 Dec, the user's screenshot: Gross profit by month looked empty, because the period began long before the first sale and the
   months with sales ran off the right end. Every month is in sight now, from the first with sales to the last. ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), SHOTS = process.env.ACC_SHOTS, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const heat = (page: Page) => page.getByTestId('mis-heatmap')
const pic = async (page: Page, name: string) => {
  for (const [k, v] of [['desktop', DESK], ['phone', PHONE]] as const) {
    await page.setViewportSize(v); await page.waitForTimeout(400); await heat(page).scrollIntoViewIfNeeded()
    expect(await heat(page).evaluate(el => [...el.querySelectorAll('td')].filter(c => c.offsetParent && c.scrollWidth > c.clientWidth + 1).length), `${k} ${name}: text out of its box`).toBe(0)
    // nothing runs off the end: every month cell is inside its own box, and no box scrolls sideways
    expect(await heat(page).evaluate(el => [...el.querySelectorAll('.mis-heat-year')].filter(b => b.scrollWidth > b.clientWidth + 1).length), `${k} ${name}: cropped`).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${k}-${name}.png` })
  }
  await page.setViewportSize(DESK)
}
const open = async (page: Page, where: string, from = '2025-01-01', to = '2026-12-31') => {
  await page.goto('about:blank'); await page.goto('/#/reports/overview'); await ready(page)
  await page.goto(`/#/${where}`); await ready(page)
  await page.getByTestId('mis-from').fill(from); await page.getByTestId('mis-from').blur(); await page.getByTestId('mis-to').fill(to); await page.getByTestId('mis-to').blur()
}
test.beforeEach(() => forgetBranches())

/** Invoices from Oct 2025 to Dec 2026 (none in Dec 2025, a gap), so the table runs over two calendar years. */
const MONTHS = ['2025-10', '2025-11', ...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)]
test('set up: 15 months of sales, a loss, an item without a category, one not delivered yet', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Month Trading ${n}`, phone: '+971501112244', city: 'Dubai', creditDays: 365, creditLimit: '5000000' })
  const cat = async (name: string) => (await post(page, '/item-categories', { name: `${name} ${n}` })).id as string
  for (const [k, name, cost] of [['A', 'Hardware', '60'], ['B', '', '60'], ['C', 'Fasteners', '120'], ['D', 'Tools', '10']] as const) {
    await post(page, '/items', { brand: 'Generic', sku: `PM${k}-${n}`, name: `Month ${k}`, uom: 'PCS', salePrice: '100', ...(name ? { catId: await cat(name) } : {}) })
    await post(page, '/adjustments', { wh: WH, date: '2025-09-01', reason: 'found', lines: [{ sku: `PM${k}-${n}`, qty: 9000, unitCost: cost }] })
  }
  const bill = (date: string, k: string, qty: number, deliver = true) => post(page, '/sales-invoices', { customerId: c.id, wh: WH, date, deliver, lines: [{ sku: `PM${k}-${n}`, qty, unitPrice: '100' }] })
  await bill('2026-12-06', 'B', 5); await bill('2026-11-06', 'C', 5); await bill('2026-12-07', 'C', 2); await bill('2026-12-08', 'D', 4, false)
  // the oldest last: an unpaid invoice more than 60 days late stops the next sale
  for (const [i, m] of [...MONTHS.entries()].reverse()) if (m !== '2026-03') await bill(`${m}-05`, 'A', m === '2026-06' ? 3100 : 20 + i * 7)
})

const row = (page: Page, name: string) => heat(page).locator('tbody tr').filter({ has: page.locator('th', { hasText: name }) })
const cell = (page: Page, name: string, month: string) => row(page, name).locator(`td.m[data-month="${month}"]`)
for (const [who, where] of [['layla', 'reports/report-explorer/mis-heatmap'], ['layla', 'reports/profitability'], ['arjun', 'reports/profitability']] as const) test(`${who} · ${where}: every month with sales is in sight, with the profit of each category`, async ({ page }) => {
  const view = async () => { if (where.endsWith('profitability')) await page.getByTestId('mis-view-heatmap').click() }, tag = `${who}-${where.split('/')[1]}`
  await signIn(page, who); await open(page, where); await view(); await page.getByTestId('mis-heat-category').click()
  // two years: a table each, the newest first, and no month before the first sale
  await expect(page.getByTestId('mis-heat-table')).toHaveCount(2)
  await expect(page.getByTestId('mis-heat-table').first().locator('thead th')).toHaveCount(14); await expect(page.getByTestId('mis-heat-table').last().locator('thead th')).toHaveText(['Category', 'Oct 2025', 'Nov 2025', 'Dec 2025', 'Total'])
  await expect(cell(page, 'Hardware', 'Jun 2026').locator('b')).toHaveText('124,000.00'); await expect(cell(page, 'Hardware', 'Mar 2026')).toHaveText('')
  await expect(cell(page, 'No category', 'Dec 2026').locator('b')).toHaveText('200.00'); await expect(cell(page, 'No category', 'Dec 2026').locator('small')).toHaveText('40.0%')
  await expect(cell(page, 'Fasteners', 'Nov 2026').locator('b')).toHaveText('−100.00'); await expect(cell(page, 'Fasteners', 'Nov 2026')).toHaveClass(/neg/)
  await expect(cell(page, 'Tools', 'Dec 2026')).toHaveText('Not costed yet')
  await pic(page, `01-two-years-${tag}`)
  if (tag.endsWith('explorer')) { await page.getByTestId('xp-preview').click(); await page.waitForTimeout(600); if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-06-preview.png` }); await page.keyboard.press('Escape') }
  // one month
  await page.getByTestId('mis-from').fill('2026-12-01'); await page.getByTestId('mis-from').blur()
  await expect(heat(page).locator('thead th')).toHaveText(['Category', 'Dec 2026', 'Total']); await pic(page, `02-one-month-${tag}`)
  await page.getByTestId('mis-heat-unset-items').click()
  await expect(page.getByTestId('mis-body-item')).toContainText('Month B'); await expect(page.getByTestId('mis-body-item')).not.toContainText('Month A')
})

test('one year by branch; the other profit reports by month start at the first sale too', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'reports/profitability', '2026-01-01'); await page.getByTestId('mis-view-heatmap').click(); await page.getByTestId('mis-heat-branch').click()
  await expect(page.getByTestId('mis-heat-table')).toHaveCount(1); await expect(page.getByTestId('mis-heat-unset')).toHaveCount(0); await pic(page, '03-branches')
  await page.getByTestId('mis-from').fill('2024-01-01'); await page.getByTestId('mis-from').blur()
  for (const v of ['trend', 'item-trend']) { await page.getByTestId(`mis-view-${v}`).click(); const body = page.getByTestId(`mis-body-${v}`); await expect(body).toContainText('2025-10'); await expect(body).not.toContainText('2025-09'); if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-04-${v}.png` }) }
})

test('a period without sales says so; Arabic', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'reports/report-explorer/mis-heatmap', '2025-01-01', '2025-06-30')
  await expect(page.getByTestId('mis-heat-none')).toBeVisible(); await expect(heat(page).locator('table')).toHaveCount(0)
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await open(page, 'reports/report-explorer/mis-heatmap'); await page.getByTestId('mis-heat-category').click(); await expect(heat(page)).toContainText('بدون فئة'); await pic(page, '05-arabic')
  await page.evaluate(() => document.documentElement.classList.add('dark')); if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-07-dark.png` })
})
