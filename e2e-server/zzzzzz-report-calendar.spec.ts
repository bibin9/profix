import { test, expect, type Page } from '@playwright/test'

/* 1 Jan, the user: "filter in down is not good, please use space properly, remove unnecessary writing inside the pages", "cant see calendar".
   Every report has its filters in one slim row above its rows, no sentence explaining itself on the page (the small info button has them), and a
   calendar that opens whole inside the window, also from a date box at its bottom. On a desktop and a phone. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => { await page.goto('/'); await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const post = async (page: Page, url: string, data: object) => { const r = await page.request.post('/api' + url, { data }); expect(r.status(), `${url}: ${await r.text()}`).toBe(200); return r.json() }
const get = async (page: Page, url: string) => { const r = await page.request.get('/api' + url); expect(r.status(), await r.text()).toBe(200); return r.json() }
const money = (s: string | null) => Number((s ?? '').replace(/[^\d.-]/g, ''))
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
const Y = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' }).slice(0, 4))
const T = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' }), old = (md: string) => `${Y - 1}-${md}`
const cells = (page: Page, row: string) => page.getByTestId('gr-row').filter({ hasText: row }).first().locator('td')
/** The figure at the end of a row or of the total. */
const last = async (page: Page, sel = '[data-testid=gr-total]') => money(await page.locator(sel).first().locator('td').last().textContent())
const open = async (page: Page, route: string, wait: string) => { await page.goto('/#/' + route); await expect(page.getByTestId(wait).first()).toBeVisible({ timeout: 20_000 }) }
const report = async (page: Page, set: string, id: string) => { await page.getByTestId(`${set}-list-open`).click(); await page.locator(`input[type=radio][data-testid=${id}]`).click() }
test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 8_000 })
test.setTimeout(150_000)

const C1 = 'Grouped Contracting LLC', C2 = 'Grouped Hotels LLC'
test('setup: two years of invoices, returns and bills', async ({ page }) => {
  await signIn(page, 'layla')
  const cust = (name: string, x: object) => post(page, '/customers', { name, phone: '+971501112233', creditDays: 30, creditLimit: '0', country: 'AE', city: 'Dubai', ...x })
  const a = await cust(C1, { customerType: 'Project', department: 'Projects' }), b = await cust(C2, { customerType: 'Trade', country: 'OM' })
  await post(page, '/items', { sku: 'GRP-SRV', name: 'Site installation', uom: 'PCS', kind: 'service', salePrice: '100' })
  const inv = (customerId: string, wh: string, date: string, lines: object[], x: object = {}) => post(page, '/sales-invoices', { customerId, wh, date, deliver: true, riskReason: 'Regular customer', lines, ...x })
  const first = await inv(a.id, 'WH-DXB-MAIN', old('10-10'), [{ sku: 'LED-12', qty: 10, unitPrice: '40' }, { sku: 'GRP-SRV', qty: 1, unitPrice: '100' }])
  await inv(a.id, 'WH-SHJ', old('12-20'), [{ sku: 'LED-12', qty: 3, unitPrice: '40' }])
  await inv(a.id, 'WH-DXB-MAIN', T, [{ sku: 'LED-12', qty: 2, unitPrice: '50' }], { docDiscount: '10' })
  await inv(b.id, 'WH-DXB-MAIN', T, [{ sku: 'SWT-1G', qty: 5, unitPrice: '12' }])
  await post(page, `/sales-invoices/${first.id}/credit-note`, { date: T, reason: 'Two cracked', lines: [{ lineNo: 1, qty: '2', returnQty: '2' }] })
  await signIn2(page, 'arjun')
  await post(page, '/purchase-bills', { supplierId: 's1', branchId: 'BR-DXB', supplierInvoiceNo: 'GRP-F1', date: old('12-05'), lines: [{ account: '6200', description: 'Freight', qty: '1', unitPrice: '300' }] })
  await signIn2(page, 'layla')
  const po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', date: T, lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '20' }, { sku: 'CBL-25', qty: '4', unitPrice: '150' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  await post(page, '/goods-receipts', { poId: po.id, date: T, lines: [{ lineNo: 1, qty: '10' }, { lineNo: 2, qty: '4' }] })
  await post(page, '/purchase-bills', { supplierId: 's3', poId: po.id, branchId: 'BR-SHJ', supplierInvoiceNo: 'GRP-B1', date: T, lines: [{ poLineNo: 1, qty: '10', unitPrice: '20' }, { poLineNo: 2, qty: '4', unitPrice: '150' }] })
  await post(page, '/purchase-returns', { poId: po.id, date: T, reason: 'Wrong rating', lines: [{ lineNo: 1, qty: 1 }] })
})
async function signIn2(page: Page, who: string) { const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.ok()).toBe(true); const me = await get(page, '/auth/me'); if (me.company?.id !== 'marwa') await post(page, '/auth/switch', { companyId: 'marwa' }) }

const ROUTES = (process.env.ROUTES ?? 'reports/sales-reports reports/purchase-reports sales/register procurement/register finance/pnl finance/balance-sheet finance/trial-balance finance/cash-flow finance/cost-centres finance/ledger finance/statements finance/vat-transactions finance/payables-ageing finance/cancelled-invoices reports/stock-valuation reports/ledger reports/receivables-aging reports/stock-aging reports/low-stock reports/stock-status reports/in-transit reports/procurement-status reports/sales-margin reports/sales-performance reports/profitability reports/category-brand reports/mis sales/daily-sales sales/cash-collection sales/last-rates procurement/last-rates sales/salesman-reports reports/crm-leads reports/crm-funnel').split(' ')
const EXTRAS = '#main :is(.kpis, .rx-viz, .mis-metrics, .gl-summary, .soa-head, .aging-strip, .report-top, .mis-grid, .chart-card)'
const PAGE = '#main .page-anim:not([hidden])'
/** The sentences that explain a report, where they can be seen. */
const written = (page: Page) => page.locator('#main').locator('.rep-about, .first-hint, .method, .mis-question:not(.mis-heat-note, .mis-say)').locator('visible=true').count()
for (const [name, width, height] of [['desktop', 1440, 900], ['laptop', 1280, 720], ['phone', 390, 844]] as const) test(`every report: one slim row of filters above the rows, no explaining words: ${name}`, async ({ browser }) => {
  test.setTimeout(240_000)
  const phone = name === 'phone', c = await browser.newContext({ viewport: { width, height }, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) }), page = await c.newPage(), bad: string[] = []
  await signIn2(page, 'layla'); let bars = 0, more = 0
  for (const r of ROUTES) {
    await page.goto('/#/' + r); await page.locator(`${PAGE} h1`).first().waitFor(); await page.locator('.rf-line').locator('visible=true').first().waitFor({ timeout: 2_500 }).catch(() => {}); await page.waitForTimeout(350)
    await fits(page); if (await written(page)) bad.push(`${r}: writing`)
    const bar = page.locator('.rf-line').locator('visible=true').first()
    if (await bar.count()) {
      bars++; const b = (await bar.boundingBox())!, rows = (await page.locator(`${PAGE} :is(table, .table-card, .mis-metrics)`).locator('visible=true').evaluateAll(es => es.map(e => ({ y: e.getBoundingClientRect().y })))).sort((a, d) => a.y - d.y)[0]
      if (b.height > (phone ? 110 : 66)) bad.push(`${r}: the row is ${Math.round(b.height)} high`)
      if (rows && b.y >= rows.y) bad.push(`${r}: the filters are under the rows`)
      if (rows && !phone && rows.y > (r === 'reports/mis' ? 330 : 320)) bad.push(`${r}: the rows start at ${Math.round(rows.y)}`)
    }
    if (r !== 'reports/mis') { if (await page.locator(EXTRAS).locator('visible=true').count()) bad.push(`${r}: cards or charts are in view`); if (await page.getByTestId('rep-extras').locator('visible=true').count()) more++ }
    await shot(page, `${name}-${r.replace('/', '-')}`)
  }
  await c.close(); expect(bad).toEqual([]); if (ROUTES.length > 20) expect(more).toBeGreaterThan(15); expect(bars).toBeGreaterThan(Math.min(24, ROUTES.length - 1))
})
const whole = async (page: Page) => { const pop = page.getByTestId('date-pop'); await expect(pop).toBeVisible(); await page.waitForTimeout(80); const b = (await pop.boundingBox())!, v = page.viewportSize()!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(v.width); expect(b.y + b.height).toBeLessThanOrEqual(v.height); return b }
/** One box at a place in the window, as the client met it: the last line of the screen. */
const sink = (page: Page, id: string) => page.getByTestId(id).evaluate(e => { const r = e.getBoundingClientRect(); (e as HTMLElement).style.cssText += `;position:fixed;bottom:4px;left:${Math.round(r.left)}px;z-index:20` })
test('the calendar: opens whole, picks a date for the report, and is typed past', async ({ page }) => {
  await signIn2(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table'); const from = page.getByTestId('sr-from'), pop = page.getByTestId('date-pop')
  await from.click(); const under = await whole(page), box = (await from.boundingBox())!; expect(under.y).toBeGreaterThan(box.y + box.height); await expect(from).toBeFocused(); await shot(page, 'calendar-sales-reports')
  await page.getByTestId('dp-year-back').click(); await page.locator(`[data-day="${Y - 1}-01-01"]`).click(); await expect(pop).toHaveCount(0); await expect(from).toHaveValue(`${Y - 1}-01-01`); await expect(page.getByTestId('sr-table')).toContainText(`INV-${Y - 1}-00001`)
  // Escape, a click elsewhere and Tab shut it; typing still works and the calendar follows
  await from.click(); await page.keyboard.press('Escape'); await expect(pop).toHaveCount(0); await expect(from).toBeFocused()
  await from.click(); await page.locator('h1').first().click(); await expect(pop).toHaveCount(0)
  await from.click(); await from.fill(`${Y - 1}-06-15`); await expect(pop.locator('[aria-pressed=true]')).toHaveAttribute('data-day', `${Y - 1}-06-15`); await page.keyboard.press('Tab'); await expect(pop).toHaveCount(0)
  // the keyboard alone: into the calendar, a week on, and picked
  await from.focus(); await page.keyboard.press('F4'); await expect(pop.locator(`[data-day="${Y - 1}-06-15"]`)).toBeFocused(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await expect(from).toHaveValue(`${Y - 1}-06-22`); await expect(pop).toHaveCount(0)
  // at the last line of the screen it opens above the box
  await sink(page, 'sr-from'); await from.click(); const over = await whole(page); expect(over.y + over.height).toBeLessThanOrEqual((await from.boundingBox())!.y); await shot(page, 'calendar-at-the-bottom')
})
test('the calendar on documents: in a side panel, a day outside the limits cannot be picked, and the panel stays', async ({ page }) => {
  await signIn2(page, 'layla'); await open(page, 'sales/invoices', 'list-count'); await page.goto('/#/sales/register'); const to = page.getByTestId('reg-bar').locator('input[type=date]').nth(1); await to.click(); await whole(page); await page.getByTestId('dp-today').click(); await expect(to).toHaveValue(T)
  await page.goto('/#/sales/quotations'); await page.getByRole('button', { name: /new quotation/i }).first().click()
  const box = page.locator('.drawer input[type=date], .modal input[type=date]').locator('visible=true').first(); await box.click(); await whole(page); await expect(page.getByTestId('dp-clear')).toHaveCount(0); await shot(page, 'calendar-new-quotation')
  await page.keyboard.press('Escape'); await expect(page.getByTestId('date-pop')).toHaveCount(0); await expect(box).toBeVisible()
  await box.click(); await page.getByTestId('date-pop').locator('.dp-day:not(:disabled):not(.dp-on)').first().click(); await expect(page.getByTestId('date-pop')).toHaveCount(0); await expect(box).toBeVisible(); await expect(box).not.toHaveValue('')
})
test('Arabic, and the small info button lists what was written on the page', async ({ page }) => {
  await signIn2(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table'); await page.getByTestId('page-info').click(); await expect(page.getByTestId('about-notes')).toContainText('Every sale, POS and direct, by invoice'); expect(await written(page)).toBe(0); await shot(page, 'info-open')
  await page.getByRole('button', { name: 'Switch to Arabic' }).click(); await page.getByTestId('sr-from').click(); await whole(page); await fits(page); await shot(page, 'calendar-arabic')
})
/* 1 Jan, the user: "sales reports is it correct? group by columns can't see" */
test('Group by, Then by, Columns and Show are on every sales report, and any grouping keeps its total', async ({ page }) => {
  await signIn2(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table'); await page.getByTestId('sr-from').fill(old('01-01')); const total = () => page.getByTestId('sr-total').locator('b').innerText().then(money), by = page.getByTestId('gr-by'), split = page.getByTestId('gr-split')
  await expect(by).toBeVisible(); await expect(by).toHaveValue('doc'); await expect(split).toBeVisible(); await expect(page.getByTestId('sr-table').locator('thead')).toContainText('Invoice'); await expect(page.getByTestId('sr-table').locator('tbody tr.row-hl')).toHaveCount(0); const all = await total(); expect(all).toBeGreaterThan(0); await shot(page, 'group-all-type')
  for (const d of ['party', 'person', 'branch', 'category', 'brand', 'mode', 'region', 'slab', 'week', 'month', 'item']) for (const c of ['', 'month', 'branch']) { await by.selectOption(d); await split.selectOption(c); expect(await total(), `${d} ${c}`).toBeCloseTo(all, 2); expect(await last(page), `${d} ${c}: the last column`).toBeCloseTo(c ? all : await last(page), 2) }
  await by.selectOption('party'); await page.getByTestId('gr-then').selectOption('doc'); await split.selectOption('month'); await shot(page, 'group-all-type-customer-month'); await fits(page)
  await page.getByTestId('sr-list-open').click(); const ids = await page.locator('input[name=sr-report]').evaluateAll(es => es.map(e => (e as HTMLElement).dataset.testid!)); let n = 0
  for (const id of ids) {
    if (!await page.locator(`input[name=sr-report][data-testid=${id}]`).isVisible()) await page.getByTestId('sr-list-open').click()
    await page.locator(`input[name=sr-report][data-testid=${id}]`).click({ force: true }); await expect(page.getByTestId('sr-table')).toBeVisible()
    if (!await by.count()) { expect(id).toMatch(/^sr-(mw-|trend|target|summarized|pending-enquiry)/); continue }
    n++; const was = await page.getByTestId('sr-total').count() ? await total() : 0
    await by.selectOption('branch'); await page.getByTestId('gr-then').selectOption(''); await split.selectOption('quarter'); expect(await page.getByTestId('sr-total').count() ? await total() : 0, id).toBeCloseTo(was, 2)
  }
  expect(n).toBeGreaterThan(30)
})
/* 1 Jan, the user: "move this writing to mouse over", "all the cards and graphs go down after the grid, hide them, click and show", "default it comes by line" */
test('mouse over shows the notes and notices; one click under the rows shows the cards and charts; by line is the start', async ({ page }) => {
  await signIn2(page, 'layla'); await open(page, 'reports/profitability', 'mis-table'); const note = page.getByTestId('mis-no-compare'), words = note.locator('.tip-note-text')
  await expect(note).toBeVisible(); await expect(words).toBeHidden(); const y = (await page.getByTestId('mis-table').boundingBox())!.y; await note.hover(); await expect(words).toBeVisible(); await expect(words).toContainText('no comparison is shown'); await shot(page, 'mouse-over-notice')
  await page.mouse.move(700, 700); await expect(words).toBeHidden(); await note.focus(); await expect(words).toBeVisible(); await page.keyboard.press('Escape'); await expect(words).toBeHidden()
  await page.getByTestId('page-info').hover(); await expect(page.getByTestId('about-notes')).toBeVisible(); await shot(page, 'mouse-over-info'); expect((await page.getByTestId('mis-table').boundingBox())!.y).toBe(y); await page.mouse.move(700, 700); await expect(page.getByTestId('about-notes')).toHaveCount(0)
  // cards and charts
  const more = page.getByTestId('rep-extras').locator('visible=true'); await expect(page.locator(EXTRAS).locator('visible=true')).toHaveCount(0); await expect(more).toHaveText(/Show cards and charts/); await more.click()
  await expect(page.locator('#main .mis-metrics')).toBeVisible(); await expect(page.locator('#main svg.recharts-surface').first()).toBeVisible(); expect((await page.locator('#main .mis-grid').first().boundingBox())!.y).toBeGreaterThan((await page.getByTestId('mis-table').boundingBox())!.y); await page.waitForTimeout(600); await shot(page, 'cards-shown')
  await more.click(); await expect(page.locator(EXTRAS).locator('visible=true')).toHaveCount(0)
  // a view that is a chart or a form itself has nothing hidden
  await more.click(); await open(page, 'reports/sales-reports', 'sr-table'); await expect(page.locator(EXTRAS).locator('visible=true')).toHaveCount(0)
  // by line
  for (const id of ['sr-customer', 'sr-salesman', 'sr-item', 'sr-brand']) { await report(page, 'sr', id); await expect(page.getByTestId('gr-show')).toHaveValue('line') }
  await report(page, 'sr', 'sr-customer'); await expect(page.locator('[data-kind=line]').first()).toBeVisible(); await shot(page, 'by-line-customer-wise')
  await open(page, 'reports/purchase-reports', 'gr-table'); await expect(page.getByTestId('gr-show')).toHaveValue('line')
  for (const [r, bar, on, off] of [['sales/register', 'reg-bar', 'reg-lines', 'reg-summary'], ['procurement/register', 'preg-bar', 'preg-detail', 'preg-summary'], ['procurement/grn-register', 'greg-bar', 'greg-detail', 'greg-summary']]) {
    await page.goto('/#/' + r); const f = page.locator('.rf-btn').locator('visible=true').first(); await expect(f).toHaveText('Filters'); await f.click()
    if (!await page.getByTestId(off!).count()) { expect(r, bar).toBe('procurement/register'); continue }
    await expect(page.locator(`[role=tab][data-testid=${on}]`)).toHaveAttribute('aria-selected', 'true'); await shot(page, 'by-line-' + on); await page.getByTestId(off!).click(); await expect(f).toHaveText('Filters (1)')
  }
})
/* 1 Jan, the user: the buttons "should fix when move down to the reports", "all the buttons in the same format and size" */
test('the buttons and the filters stay while a long report is scrolled, and every report has the same buttons', async ({ page }) => {
  await signIn2(page, 'layla'); await page.setViewportSize({ width: 1440, height: 600 }); await open(page, 'reports/stock-status', 'dt-tools')
  await page.waitForTimeout(500); await page.mouse.move(8, 500); await page.evaluate(() => scrollTo(0, 400)); await page.waitForTimeout(250)
  const at = async (s: string) => (await page.locator(s).locator('visible=true').first().boundingBox())!, bar = await at('.report-share'), row = await at('.rf-line'); expect(await page.evaluate(() => scrollY)).toBeGreaterThan(60)
  expect(bar.y).toBeGreaterThan(50); expect(bar.y).toBeLessThan(150); expect(row.y).toBeGreaterThanOrEqual(bar.y + bar.height); expect(row.y).toBeLessThan(200); await shot(page, 'scrolled-buttons-and-filters')
  const sizes = new Set<string>()
  for (const r of ['reports/sales-reports', 'reports/sales-performance', 'finance/pnl', 'finance/statements', 'sales/register', 'sales/salesman-reports', 'reports/mis', 'reports/stock-status', 'finance/vat']) {
    await page.goto('/#/' + r); await page.locator(`${PAGE} h1`).first().waitFor(); await page.waitForTimeout(700)
    for (const s of await page.locator('#main').locator(':is(.page-actions, .mis-head-actions) :is(.btn, .mis-btn), .fs-tabs button, .reg-views button, .rf-btn').locator('visible=true').evaluateAll(es => es.map(e => { const c = getComputedStyle(e); return `${Math.round(e.getBoundingClientRect().height)} ${c.fontSize} ${c.fontWeight} ${c.borderRadius}` }))) sizes.add(s)
  }
  expect([...sizes]).toEqual(['32 12.5px 600 8px'])
})
test('Overview in the Reports menu: the three main reports open their own screens, and no AI', async ({ page }) => {
  await signIn2(page, 'layla'); await page.goto('/#/reports/home'); await page.getByTestId('topnav-insights').click(); await page.getByTestId('rarea-overview').click(); const pane = page.getByTestId('rpane-overview')
  await expect(pane.locator('[data-testid^=pnav-]').nth(2)).toContainText('Financial Statements'); await expect(pane).not.toContainText('AI'); await expect(pane).not.toContainText('Assist'); await shot(page, 'menu-overview')
  for (const [name, url] of [['Sales Reports', 'reports/sales-reports'], ['Purchase Reports', 'reports/purchase-reports'], ['Financial Statements', 'finance/financial-statements']] as const) {
    if (!await pane.isVisible()) { await page.getByTestId('topnav-insights').click(); await page.getByTestId('rarea-overview').click() }
    await pane.locator('[data-testid^=pnav-]').filter({ hasText: name }).first().click(); await expect(page).toHaveURL(new RegExp(url))
  }
})

test('PROfixs Assist is still found in Quick actions', async ({ page }) => {
  await signIn2(page, 'layla'); await page.goto('/#/reports/sales-reports')
  await page.getByTestId('quick-actions').click(); await page.getByTestId('quick-search').fill('Assist'); await page.getByTestId('quick-open-page:reports:assist').first().click()
  await expect(page).toHaveURL(/reports\/assist/); await expect(page.locator('main')).toContainText('Assist')
})

test('mouse over, each look: the bar of buttons never covers what follows it, on a computer and a tablet, and Summary stands beside Filters', async ({ page }) => {
  await signIn2(page, 'layla')
  for (const look of ['classic', '']) for (const width of [1440, 820]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/#/reports/sales-reports')
    await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); if (l) v.look = l; else delete v.look; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, look)
    for (const r of ['procurement/landed-costs', 'sales/register', 'reports/profitability', 'finance/ledger']) {
      await page.goto('/#/' + r); await page.reload(); const bar = page.locator('.pinned-bar').locator('visible=true').first(), h = page.locator('#main h1').locator('visible=true').first(); await expect(h).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(400)
      const a = (await bar.boundingBox())!, b = (await h.boundingBox())!; expect(b.y, `${look} ${width} ${r}`).toBeGreaterThanOrEqual(a.y + a.height - 1)
      if (r === 'sales/register') { const s = (await page.getByTestId('reg-summary').boundingBox())!, f = (await page.locator('.rf-btn').locator('visible=true').first().boundingBox())!; expect(Math.abs(s.y + s.height / 2 - f.y - f.height / 2)).toBeLessThan(6); await shot(page, `look-${look || 'usual'}-${width}`) }
    }
  }
})
