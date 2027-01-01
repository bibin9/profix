import { test, expect, type Page } from '@playwright/test'

/* 1 Jan, the user: "CLEAR FILTER OPTION REQUIRED". Every report with a row of filters has one Clear button beside Filters: there only while
   something is set, and one click puts the report back as it opened. Every report, as the owner; the reports of the other roles; a phone; Arabic. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
async function signIn(page: Page, who: string) { const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.ok()).toBe(true); const me = await (await page.request.get('/api/auth/me')).json(); if (me.company?.id !== 'marwa') expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).ok()).toBe(true) }
test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 8_000, reducedMotion: 'reduce' })
test.setTimeout(240_000)

const ROUTES = 'reports/sales-reports reports/purchase-reports sales/register procurement/register finance/pnl finance/balance-sheet finance/trial-balance finance/cash-flow finance/cost-centres finance/ledger finance/statements finance/vat-transactions finance/payables-ageing finance/payables-due finance/purchase-register procurement/grn-register finance/cash-vat finance/fx-revaluation finance/cancelled-invoices finance/monthly-ageing reports/stock-valuation reports/ledger reports/receivables-aging reports/stock-aging reports/low-stock reports/stock-status reports/in-transit reports/procurement-status reports/sales-margin reports/sales-performance reports/profitability reports/category-brand reports/mis sales/daily-sales sales/pending-deliveries sales/cash-collection sales/last-rates procurement/last-rates sales/salesman-reports sales/commission-reports reports/crm-leads reports/crm-funnel settings/audit finance/balances finance/corporate-tax'.split(' ')
const ROLES: [string, string][] = [['arjun', 'reports/sales-reports sales/register finance/pnl finance/payables-ageing finance/statements reports/receivables-aging'], ['yousuf', 'procurement/register reports/stock-valuation reports/low-stock reports/in-transit'], ['aisha', 'sales/register reports/sales-reports sales/cash-collection sales/daily-sales']]
const bar = (page: Page) => page.locator('.rf-line').locator('visible=true').first()
const clear = (page: Page) => bar(page).locator('.rf-clear')
/** What every box of the row is set to, and which choice is pressed. */
const state = (page: Page) => bar(page).evaluate(b => [...b.querySelectorAll<HTMLInputElement | HTMLSelectElement>('select, input')].map(e => `${e.dataset.testid ?? e.getAttribute('aria-label') ?? ''}=${(e as HTMLInputElement).type === 'checkbox' ? (e as HTMLInputElement).checked : e.value}`).concat([...b.querySelectorAll('.seg [aria-selected=true], .seg [aria-pressed=true]')].map(e => e.textContent!)).join('\n'))
/** Sets every date box and everything behind Filters to something else. */
async function change(page: Page) {
  const dates = bar(page).locator('input[type=date]').locator('visible=true'), n = await dates.count(); let did = 0
  if (n) { const d = dates.first(), v = await d.inputValue(), y = v ? Number(v.slice(0, 4)) - 1 : 2026; await d.fill(`${y}-03-04`); await page.keyboard.press('Escape'); await expect(d).toHaveValue(`${y}-03-04`); did++ }
  const rest = bar(page).locator('.rf-btn ~ * select:enabled, .rf-btn ~ select:enabled, .rf-btn ~ * input:not([type=date], [type=checkbox], [type=range]):enabled')
  const ids = await rest.evaluateAll(es => es.filter(e => !/^(Group by|Then by|Columns|Show)/.test(e.closest('label')?.textContent?.trim() ?? '') || e.closest('[data-testid=cr-filters]')).map((e, i) => { (e as HTMLElement).dataset.rc = String(i); return i }))
  for (const i of ids) { const e = page.locator(`[data-rc="${i}"]`); if (!await e.count() || !await e.isVisible()) continue
    if (await e.evaluate(x => x.tagName) === 'SELECT') { const other = await e.evaluate(x => { const s = x as HTMLSelectElement; return [...s.options].reverse().find(o => !o.disabled && o.value !== s.value && !/^custom$|^__/.test(o.value))?.value }); if (other !== undefined) { await e.selectOption(other); did++ } }
    else if (await e.getAttribute('type') !== 'number') { await e.fill('a'); did++ } else { await e.fill('1'); did++ } }
  return did
}
async function check(page: Page, r: string, bad: string[]) {
  await page.goto('/#/' + r); await page.locator('#main .page-anim:not([hidden]) h1').first().waitFor().catch(() => { throw new Error(`${r} does not open`) })
  await bar(page).waitFor({ timeout: 4_000 }).catch(() => {}); if (!await bar(page).count()) return false
  await page.waitForTimeout(500)
  if (await clear(page).count()) bad.push(`${r}: Clear is there before anything is set`)
  const btn = bar(page).locator('.rf-btn'); if (await btn.isVisible()) await btn.click()
  const was = await state(page), did = await change(page)
  if (!did) return true
  if (!await clear(page).isVisible()) { bad.push(`${r}: no Clear button`); return true }
  await shot(page, `clear-${r.replace('/', '-')}`)
  await clear(page).click(); await page.waitForTimeout(450)
  const now = await state(page); if (now !== was) { const a = was.split('\n'), b = now.split('\n'); bad.push(`${r}: not as it opened: ${b.filter(x => !a.includes(x)).join(', ')} (was ${a.filter(x => !b.includes(x)).join(', ')})`) }
  if (await clear(page).count()) bad.push(`${r}: Clear stays after it is used`)
  if (/\d/.test(await btn.innerText().catch(() => '')) && !page.viewportSize()!.width.toString().startsWith('3')) bad.push(`${r}: the count stays: ${await btn.innerText()}`)
  if (await page.locator('#main').getByText(/^(Reset filters|Clear all)$/).locator('visible=true').count()) bad.push(`${r}: a second clear button`)
  return true
}
for (const part of [0, 1, 2]) test(`every report, part ${part + 1}: one Clear button puts it back as it opened`, async ({ page }) => {
  await signIn(page, 'layla'); const bad: string[] = [], list = ROUTES.filter((_, i) => i % 3 === part); let bars = 0
  for (const r of list) if (await check(page, r, bad)) bars++
  expect(bad).toEqual([]); expect(bars).toBeGreaterThan(9)
})
for (const [who, routes] of ROLES) test(`as ${who}: Clear on the reports of the role`, async ({ page }) => {
  await signIn(page, who); const bad: string[] = []; let n = 0
  for (const r of routes.split(' ')) if (await check(page, r, bad)) n++
  expect(bad).toEqual([]); expect(n).toBeGreaterThan(2)
})
test('a phone: Clear is beside Filters while the filters are closed, fits, and works', async ({ browser }) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', hasTouch: true, isMobile: true }), page = await c.newPage(), bad: string[] = []
  await signIn(page, 'layla')
  for (const r of ['sales/register', 'reports/sales-reports', 'reports/purchase-reports', 'finance/pnl', 'finance/trial-balance', 'reports/stock-valuation', 'reports/profitability', 'finance/statements', 'sales/daily-sales', 'reports/category-brand', 'finance/payables-ageing']) {
    await check(page, r, bad)
    if (!await bar(page).locator('.rf').evaluate(e => e.classList.contains('rf-open'))) await bar(page).locator('.rf-btn').click()
    if (!await change(page)) { bad.push(`${r}: nothing to change`); continue }
    const two = await bar(page).locator('input[type=date]').locator('visible=true').evaluateAll(es => es.map(e => Math.round(e.getBoundingClientRect().y))), btn = (await bar(page).locator('.rf-btn').boundingBox())!
    if (two.length > 1 && two[0] !== two[1]) bad.push(`${r}: From and To are on different lines`); if (two[0]! < btn.y + btn.height) bad.push(`${r}: the dates stand beside Filters`)
    await shot(page, `open-phone-${r.replace('/', '-')}`)
    await bar(page).locator('.rf-btn').click()
    const b = await clear(page).boundingBox(), f = (await bar(page).locator('.rf-btn').boundingBox())!
    if (!b) { bad.push(`${r}: no Clear while closed`); continue }
    if (b.height < 40 || Math.abs(b.y - f.y) > 3 || b.x < f.x + f.width || b.x + b.width > 390) bad.push(`${r}: Clear at ${JSON.stringify(b)}, Filters ${JSON.stringify(f)}`)
    if (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) > 1) bad.push(`${r}: runs off the side`)
    await shot(page, `clear-phone-${r.replace('/', '-')}`); await clear(page).click(); await expect(clear(page)).toHaveCount(0)
  }
  await c.close(); expect(bad).toEqual([])
})
for (const width of [1440, 1280]) test(`the row stays one line with Clear in it: ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 }); await signIn(page, 'layla'); const bad: string[] = []
  for (const r of ROUTES) {
    await page.goto('/#/' + r); await page.locator('#main .page-anim:not([hidden]) h1').first().waitFor().catch(() => { throw new Error(`${r} does not open`) }); await bar(page).waitFor({ timeout: 2_500 }).catch(() => {}); if (!await bar(page).count()) continue
    await page.waitForTimeout(300); const h = (await bar(page).boundingBox())!.height, d = bar(page).locator('input[type=date]').locator('visible=true').first(); if (!await d.count()) continue
    await d.fill('2026-03-04'); await page.keyboard.press('Escape'); if (!await clear(page).isVisible()) { bad.push(`${r}: no Clear`); continue }
    const now = (await bar(page).boundingBox())!.height; if (now > Math.max(h, 66) + 1) bad.push(`${r}: ${Math.round(h)} high, ${Math.round(now)} with Clear`); await shot(page, `row-${width}-${r.replace('/', '-')}`)
  }
  expect(bad).toEqual([])
})
test('the branch picked at the top of the page alone: Clear takes it off on the reports that did so before', async ({ page }) => {
  await signIn(page, 'layla'); const top = page.getByTestId('branch-select')
  for (const r of ['reports/mis', 'reports/profitability', 'reports/stock-valuation', 'reports/receivables-aging']) {
    await page.goto('/#/' + r); await expect(bar(page)).toBeVisible(); await expect(clear(page)).toHaveCount(0); await top.selectOption({ label: 'Sharjah' }).catch(() => top.selectOption({ index: 1 })); await expect(clear(page), r).toBeVisible()
    await clear(page).click(); await expect(top).toHaveValue('all'); await expect(clear(page)).toHaveCount(0)
  }
})
test('a report from the library, in the Report Explorer: its own filters come back, and Clear takes off only what was added', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/reports/report-explorer'); await page.getByTestId('xp-search').fill('outstanding'); const ids = await page.locator('.xp-item').evaluateAll(es => es.map(e => (e as HTMLElement).dataset.testid!)), bad: string[] = []; let n = 0
  expect(ids.length).toBeGreaterThan(2)
  for (const id of ids.slice(0, 8)) if (await check(page, `reports/report-explorer/${id.slice(3)}`, bad)) n++
  expect(bad).toEqual([]); expect(n).toBeGreaterThan(1)
})
test('the figures come back, the grouping stays, and it is in Arabic', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/reports/sales-reports'); const t = page.getByTestId('sr-table'); await expect(t).toBeVisible()
  await page.getByTestId('gr-by').selectOption('party'); const rows = await t.innerText()
  await page.getByTestId('sr-bar-filters').click(); await page.getByTestId('sr-customer').fill('zzz'); await expect(t).not.toHaveText(rows)
  await page.getByTestId('sr-bar-clear').click(); await expect.poll(() => t.innerText()).toBe(rows); await expect(page.getByTestId('gr-by')).toHaveValue('party'); await expect(page.getByTestId('sr-customer')).toHaveValue('')
  await page.getByTestId('sr-customer').fill('a'); await page.getByRole('button', { name: 'Switch to Arabic' }).click(); await expect(page.getByTestId('sr-bar-clear')).toHaveText('مسح'); await shot(page, 'clear-arabic')
})
test('with sales in the books: before, filtered and cleared', async ({ page, browser }) => {
  await signIn(page, 'layla'); const post = async (url: string, data: object) => { const r = await page.request.post('/api' + url, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
  const ids = await Promise.all(['Al Noor Contracting LLC', 'Palm Hotels LLC'].map(async name => (await post('/customers', { name, phone: '+971501112233', creditDays: 30, creditLimit: '0', country: 'AE', city: 'Dubai' })).id))
  for (const [i, sku, qty, unitPrice] of [[0, 'LED-12', 12, '40'], [1, 'SWT-1G', 20, '12'], [0, 'SWT-1G', 6, '12'], [1, 'LED-12', 4, '42']] as const) await post('/sales-invoices', { customerId: ids[i], wh: 'WH-DXB-MAIN', date: today, deliver: true, riskReason: 'Regular customer', lines: [{ sku, qty, unitPrice }] })
  const c = await browser.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: 2, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', storageState: await page.context().storageState() }), p = await c.newPage(), rows = p.locator('main table tbody tr:visible')
  await p.goto('/#/sales/register'); await expect(rows.filter({ hasText: 'Palm Hotels' }).first()).toBeVisible(); await p.waitForTimeout(500); const all = await rows.count(); expect(await clear(p).count()).toBe(0); await shot(p, 'show-1-opened')
  await p.getByTestId('reg-bar-filters').click(); await p.getByTestId('reg-party').selectOption({ label: 'Palm Hotels LLC' }); await p.getByTestId('reg-sku').selectOption('LED-12'); await expect.poll(() => rows.count()).toBeLessThan(all); await shot(p, 'show-2-filtered')
  await p.getByTestId('reg-bar-clear').click(); await expect.poll(() => rows.count()).toBe(all); await expect(p.getByTestId('reg-party')).toHaveValue(''); await p.getByTestId('reg-bar-filters').click(); await shot(p, 'show-3-cleared')
  await p.goto('/#/reports/sales-reports'); await p.getByTestId('gr-by').selectOption('party'); await p.getByTestId('sr-bar-filters').click(); await p.getByTestId('sr-customer').fill('Al Noor'); await p.keyboard.press('Escape'); await shot(p, 'show-4-sales-reports')
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto('/#/sales/register'); await p.getByTestId('reg-bar-filters').click(); await p.getByTestId('reg-party').selectOption({ label: 'Palm Hotels LLC' }); await p.getByTestId('reg-bar-filters').click(); await p.waitForTimeout(500); await shot(p, 'show-5-phone'); await c.close()
})
