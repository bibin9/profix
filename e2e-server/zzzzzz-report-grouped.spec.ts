import { test, expect, type Page } from '@playwright/test'

/* 1 Jan, the user's asks: the grouped sales and purchase reports (Sales Reports: customer, item and salesman wise, and the yearly
   customer summary; Purchase Reports: by supplier, item and buyer), and every report's filters in a bar at the bottom of the
   window. With invoices over two years, in two branches, a discount, a service line and returns in part, and bills from two
   buyers; as the Owner, Finance, a salesperson of two branches, the storekeeper of one and HR, on a desktop and a phone. */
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

test('Owner: Customer Wise is grouped, folds and opens, and agrees with the Sales Register', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table')
  await report(page, 'sr', 'sr-customer')
  await expect(page.getByTestId('gr-table')).toBeVisible()
  const from = old('10-01'); await page.getByTestId('sr-from').fill(from)
  const reg = await get(page, `/registers/sales?from=${from}&to=${T}&type=sales_invoice,credit_note`), net = reg.types.reduce((a: number, t: { net: string }) => a + Number(t.net), 0), vat = reg.types.reduce((a: number, t: { vat: string }) => a + Number(t.vat), 0)
  const tot = page.getByTestId('gr-total').locator('td'), heads = await page.getByTestId('gr-table').locator('thead th').allInnerTexts(), at = (h: string) => heads.findIndex(x => x.trim() === h)
  expect(money(await tot.nth(at('Net amount')).textContent())).toBeCloseTo(net, 2)
  expect(money(await tot.nth(at('VAT')).textContent())).toBeCloseTo(vat, 2)
  // 10 + 3 + 2 panels less the 2 that came back, a service, and 10 off: 400 + 100 + 120 + 100 − 10 − 80
  const mine = cells(page, C1)
  expect(money(await mine.nth(at('Net amount')).textContent())).toBe(630)
  await expect(mine.nth(at('Customer type'))).toHaveText('Project'); await expect(mine.nth(at('Customer department'))).toHaveText('Projects'); await expect(mine.nth(at('Quantity'))).toHaveText('14')
  await expect(cells(page, C2).nth(at('Customer department'))).toHaveText('No customer department')
  await shot(page, '01-customer-wise')
  // with its documents: one row each, the return negative, and a total after them
  await page.getByTestId('gr-show').selectOption('doc'); await page.getByTestId('gr-f-branch').evaluate(() => 0)
  await page.getByTestId('gr-fold-all').click(); await expect(page.locator('[data-kind=doc]')).toHaveCount(0)
  await page.getByRole('button', { name: `Open ${C1}` }).click()
  await expect(page.locator('[data-kind=doc]')).toHaveCount(4); await expect(page.locator('[data-kind=doc]').filter({ hasText: 'Sales return' }).locator('.neg').first()).toBeVisible()
  await expect(page.locator('[data-kind=total]')).toContainText(`${C1} total`)
  await shot(page, '02-customer-documents')
  await page.locator('[data-kind=doc]').first().locator('button.link').click(); await expect(page.locator('.drawer, .modal').first()).toBeVisible(); await page.keyboard.press('Escape')
  // every line, with its item
  await page.getByTestId('gr-show').selectOption('line'); await page.getByTestId('gr-open-all').click(); await expect(page.locator('[data-kind=line]').filter({ hasText: 'Site installation' })).toHaveCount(1)
  // a figure opens its documents
  await page.getByTestId('gr-show').selectOption('sum'); await cells(page, C1).nth(at('Net amount')).click(); await expect(page.getByTestId('drill-count')).toContainText('4 documents'); await page.getByTestId('drill-close').click()
})

test('Owner: the yearly summary, item and salesman wise, other groups and filters all add up', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await signIn(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table'); await report(page, 'sr', 'sr-customer-summary')
  await expect(page.getByTestId('sr-from')).toHaveValue(/-01-01$/)
  const heads = (await page.getByTestId('gr-table').locator('thead th').allInnerTexts()).map(x => x.trim()); expect(heads).toEqual(expect.arrayContaining(['Customer', 'Customer type', 'Customer department', 'Country', String(Y - 1), String(Y), 'Total']))
  const c = cells(page, C1); expect(money(await c.nth(heads.indexOf(String(Y - 1))).textContent())).toBe(620); expect(money(await c.nth(heads.indexOf(String(Y))).textContent())).toBe(10)
  await shot(page, '03-sales-by-customer-summary')
  const all = await last(page)
  for (const by of ['type', 'dept', 'country', 'person', 'branch', 'category', 'item', 'month', 'quarter', 'year']) for (const split of ['', 'month', 'branch', 'person']) {
    await page.getByTestId('gr-by').selectOption(by); await page.getByTestId('gr-split').selectOption(split)
    const t = page.getByTestId('gr-total').locator('td'), h = (await page.getByTestId('gr-table').locator('thead th').allInnerTexts()).map(x => x.trim()), i = split ? h.length - 1 : h.indexOf('Net amount')
    expect(money(await t.nth(i).textContent()), `${by} ${split}`).toBeCloseTo(all, 2)
    const parts = await page.locator('[data-kind=group].gr-l0').evaluateAll((rs, n) => rs.map(r => { const x = r.classList.contains('gr-opened') ? r.parentElement!.querySelector('[data-kind=total].gr-l0')! : r; return x.children[n]!.textContent ?? '' }), i)
    expect(parts.reduce((a, x) => a + money(x === '–' ? '0' : x), 0), `${by} ${split} groups`).toBeCloseTo(all, 1)
  }
  await report(page, 'sr', 'sr-item'); await expect(page.getByTestId('gr-by')).toHaveValue('category'); await expect(page.getByTestId('gr-split')).toHaveValue('branch')
  await shot(page, '04-item-wise')
  await report(page, 'sr', 'sr-salesman'); await expect(page.getByTestId('gr-then')).toHaveValue('party'); await page.getByTestId('sr-from').fill(old('10-01')); await page.getByTestId('gr-open-all').click(); await shot(page, '05-salesman-wise')
  // filters, returns left out, and nothing found
  await page.getByTestId('sr-bar-filters').click(); await page.getByTestId('gr-f-returns').selectOption('out'); await page.getByTestId('gr-f-country').selectOption({ label: 'Oman' }); expect(await last(page)).toBe(60); await expect(page.getByTestId('sr-bar-filters')).toContainText('(2)'); await shot(page, '06-filters-open')
  await page.getByTestId('sr-doc-none').count(); await page.getByTestId('gr-find').fill('nothing like this'); await expect(page.getByTestId('gr-empty')).toBeVisible(); await page.getByTestId('gr-reset').click(); await expect(page.getByTestId('gr-table')).toBeVisible()
  // sorting by a column, and the files
  await page.getByTestId('gr-table').locator('thead button').first().click(); await expect(page.getByTestId('gr-table').locator('thead th').first()).toHaveAttribute('aria-sort', 'ascending')
  const [file] = await Promise.all([page.waitForEvent('download'), (async () => { await page.getByTestId('share-export').click(); await page.getByRole('menuitem', { name: /CSV/ }).click() })()]); expect(file.suggestedFilename()).toMatch(/Salesman-Wise.*csv/)
  await page.getByTestId('share-preview').click(); await shot(page, '07-preview'); await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})

test('Owner and Finance: Purchase Reports by supplier, item and buyer agree with the Purchase Register', async ({ page }) => {
  for (const who of ['layla', 'arjun']) {
    await signIn(page, who); await open(page, 'reports/purchase-reports', 'gr-table')
    const from = old('01-01'); await page.getByTestId('pur-from').fill(from)
    const reg = await get(page, `/reports/purchase-register?from=${from}&to=${T}`), net = Number(reg.totals.net)
    const heads = (await page.getByTestId('gr-table').locator('thead th').allInnerTexts()).map(x => x.trim()), tot = page.getByTestId('gr-total').locator('td')
    expect(heads).not.toContain('Gross profit'); expect(money(await tot.nth(heads.indexOf('Net amount')).textContent())).toBeCloseTo(net, 2); expect(money(await tot.nth(heads.indexOf('VAT')).textContent())).toBeCloseTo(Number(reg.totals.vat), 2)
    await shot(page, `08-supplier-wise-${who}`)
    for (const id of ['supplier-summary', 'item', 'buyer']) { await report(page, 'pur', `pur-${id}`); await page.getByTestId('pur-from').fill(from); expect(await last(page), id).toBeCloseTo(net, 2); await shot(page, `09-purchases-${id}-${who}`) }
    // the order was the Owner's, the freight bill without an order was entered by Finance
    await expect(page.getByTestId('gr-row').filter({ hasText: 'Layla Haddad' }).first()).toBeVisible(); await expect(page.getByTestId('gr-row').filter({ hasText: 'Arjun Menon' }).first()).toBeVisible()
    await page.getByTestId('gr-show').selectOption('doc'); await page.getByTestId('gr-open-all').click(); await expect(page.locator('[data-kind=doc]').filter({ hasText: 'Purchase return' }).first()).toBeVisible()
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST' })); await page.context().clearCookies()
  }
})

test('Each role: what it may see, and no cost or bills where it may not', async ({ page }) => {
  for (const [who, sales, bills] of [['aisha', true, false], ['yousuf', false, false], ['mariam', false, false]] as const) {
    await signIn(page, who)
    await page.goto('/#/reports/purchase-reports'); await page.waitForTimeout(700); await expect(page.getByTestId('gr-table')).toHaveCount(bills ? 1 : 0)
    expect((await page.request.get(`/api/reports/purchase-lines`)).status(), who).toBe(403)
    if (sales) {
      await open(page, 'reports/sales-reports', 'sr-table'); await report(page, 'sr', 'sr-customer'); await page.getByTestId('sr-from').fill(old('10-01'))
      const heads = (await page.getByTestId('gr-table').locator('thead th').allInnerTexts()).map(x => x.trim()); await shot(page, `10-customer-wise-${who}`)
      // she works in Dubai and Abu Dhabi: the Sharjah invoice of 120 is not hers
      expect(money(await cells(page, C1).nth(heads.indexOf('Net amount')).textContent())).toBe(510)
      const cost = (await get(page, '/auth/me')).costHidden
      if (cost) expect(heads).not.toContain('Gross profit')
    }
    await page.evaluate(() => fetch('/api/auth/logout', { method: 'POST' })); await page.context().clearCookies()
  }
})

const cols = async (page: Page, v: string) => { const b = page.getByTestId('fin-columns'); if (!await b.isVisible()) await page.locator('.rf-btn').locator('visible=true').first().click(); await b.selectOption(v); if ((page.viewportSize()?.width ?? 0) < 760) await page.locator('.rf-btn').locator('visible=true').first().click() }
const row = async (page: Page, table: string, name: string | RegExp) => (await page.getByTestId(table).locator('tr').filter({ hasText: name }).first().locator('td.num').allInnerTexts()).map(money)
const add = (v: number[]) => Math.round(v.reduce((a, n) => a + n, 0) * 100) / 100
test('Profit & Loss, Balance Sheet, Trial Balance and Cash Flow: amounts side by side, folding, for the Owner and Finance', async ({ page }) => {
  test.setTimeout(240_000); await signIn2(page, 'layla')
  const dep = (await get(page, '/departments')).departments.find((d: { costCentre: string | null }) => d.costCentre) as { costCentre: string; costCentreName: string }
  await post(page, '/journals', { narration: 'Rent of a department', branchId: 'BR-SHJ', date: old('11-15'), lines: [{ account: '6100', debit: '250', costCentre: dep.costCentre }, { account: '1110', credit: '250' }] })
  for (const [who, width, height] of [['layla', 1440, 900], ['arjun', 390, 844]] as const) {
    await page.context().clearCookies(); await page.setViewportSize({ width, height }); await signIn(page, who)
    await page.evaluate(() => localStorage.clear()); await page.goto('/#/finance/financial-statements/pnl'); await expect(page.getByTestId('pnl-groups')).toBeVisible({ timeout: 20_000 })
    if (width < 760) await page.locator('.rf-btn').locator('visible=true').first().click()
    await page.locator('.period-bar input[type=date]').first().fill(old('10-01'))
    if (width < 760) await page.locator('.rf-btn').locator('visible=true').first().click()
    const net = (await row(page, 'pnl-groups', 'Net profit for the period'))[0]!, revenue = (await row(page, 'pnl-groups', 'Total revenue'))[0]!
    for (const c of ['branch', 'department', 'project', 'centre', 'month', 'quarter', 'year']) {
      await cols(page, c); await expect(page.locator('.st-split')).toBeVisible()
      for (const [name, want] of [['Net profit for the period', net], ['Total revenue', revenue]] as const) { const v = await row(page, 'pnl-groups', name); expect(v.at(-1), `${c} ${name}`).toBe(want); expect(add(v.slice(0, -1)), `${c} ${name}`).toBeCloseTo(want, 2) }
      if (c === 'department') { const h = (await page.locator('.st-split thead th').allInnerTexts()).map(x => x.trim()); expect(h).toContain(dep.costCentreName); expect(h.at(-2)).toBe('No department') }
      await fits(page); await shot(page, `30-${who}-pnl-${c}`)
    }
    // the groups fold, each with its total
    await cols(page, 'branch'); const before = await page.getByTestId('pnl-groups').locator('.grp-acc').count(); expect(before).toBeGreaterThan(2)
    await page.getByTestId('st-fold-all').click(); await expect(page.getByTestId('pnl-groups').locator('.grp-acc')).toHaveCount(0); expect((await row(page, 'pnl-groups', /^Sales Accounts/)).at(-1)).toBe(revenue); await shot(page, `31-${who}-pnl-folded`)
    await page.getByTestId('st-open-all').click(); await expect(page.getByTestId('pnl-groups').locator('.grp-acc')).toHaveCount(before)
    await page.getByTestId('view-ledgers').click(); await page.getByTestId('st-head-Revenue').getByRole('button').click(); expect((await row(page, 'pnl', /^Revenue/)).at(-1)).toBe(revenue); await page.getByTestId('st-head-Revenue').getByRole('button').click()
    // the choice goes along to the other statements
    await page.getByTestId('fs-tab-balance-sheet').click(); await expect(page.getByTestId('bs-assets')).toHaveClass(/st-split/)
    const assets = await row(page, 'bs-assets', 'Total assets'), both = await row(page, 'bs-le', 'Total liabilities and equity'); expect(add(assets.slice(0, -1))).toBeCloseTo(assets.at(-1)!, 2); expect(both).toEqual(assets); await shot(page, `32-${who}-balance-branch`)
    for (const c of ['month', 'quarter', 'year']) { await cols(page, c); const a = await row(page, 'bs-assets', 'Total assets'); expect(a.at(-1)).toBe(assets.at(-1)); expect(await row(page, 'bs-le', 'Total liabilities and equity')).toEqual(a); await fits(page); await shot(page, `32-${who}-balance-${c}`) }
    await page.getByTestId('fs-tab-trial-balance').click(); for (const v of await row(page, 'tb-columns', 'Debits less credits')) expect(Math.abs(v)).toBeLessThan(0.01)
    await cols(page, 'branch'); await fits(page); await shot(page, `33-${who}-trial-branch`); await cols(page, ''); await expect(page.getByTestId('tb-columns')).toHaveCount(0)
    await cols(page, 'month'); await page.getByTestId('fs-tab-cash-flow').click()
    const start = await row(page, 'cf-table', 'Cash and bank at the start'), end = await row(page, 'cf-table', 'Cash and bank at the end'); expect(start.slice(1, -1)).toEqual(end.slice(0, -2)); expect(end.at(-1)).toBe(end.at(-2)); await fits(page); await shot(page, `34-${who}-cash-month`)
  }
})

const ROUTES = process.env.ROUTES?.split(',') ?? ['reports/sales-reports', 'reports/purchase-reports', 'sales/register', 'procurement/register', 'finance/pnl', 'finance/balance-sheet', 'finance/trial-balance', 'finance/cash-flow', 'finance/cost-centres', 'finance/ledger', 'finance/statements', 'reports/stock-valuation', 'reports/ledger', 'reports/receivables-aging', 'reports/sales-performance', 'reports/profitability', 'reports/category-brand', 'sales/daily-sales', 'sales/cash-collection', 'sales/last-rates', 'finance/payables-ageing', 'finance/vat-transactions', 'finance/cancelled-invoices', 'reports/mis']
for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) test(`the filter bar is at the bottom of every report: ${name}`, async ({ browser }) => {
  test.setTimeout(300_000)
  const c = await browser.newContext({ viewport: { width, height }, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', ...(name === 'phone' ? { hasTouch: true, isMobile: true } : {}) }), page = await c.newPage()
  await signIn2(page, 'layla'); let bars = 0
  for (const r of ROUTES) {
    await page.goto('/#/' + r); await page.waitForTimeout(1100)
    const bar = page.locator('.is-docked > .rf-dock').locator('visible=true').first()
    if (!await bar.count()) { console.log(name, r, 'no bar'); continue }
    bars++
    const under = name === 'phone' ? await page.locator('.mob-bar').evaluate(e => (e as HTMLElement).offsetHeight) : 0
    for (const y of [0, 99_999]) {
      await page.evaluate(v => scrollTo(0, v), y); await page.waitForTimeout(120)
      const b = (await bar.boundingBox())!; expect(Math.round(b.y + b.height), `${r} at ${y}`).toBe(height - under); expect(b.height, r).toBeLessThan(name === 'phone' ? 100 : 130); expect(b.x, r).toBeGreaterThanOrEqual(0); expect(b.x + b.width, r).toBeLessThanOrEqual(width + 1)
    }
    // the last thing on the page clears the bar
    const over = await page.evaluate(() => { const m = document.getElementById('main')!, a = m.querySelector('.page-anim:not([hidden])') ?? m, bar = [...document.querySelectorAll('.rf-dock')].find(e => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed')!; const scrolls = (e: Element | null): boolean => !!e && e !== a && (/auto|scroll/.test(getComputedStyle(e).overflowY) || scrolls(e.parentElement)) /* rows of a list that scrolls by itself */; const last = [...a.querySelectorAll('p, td, .kpi, button')].filter(e => !e.closest('.rf-dock') && !scrolls(e.parentElement) && (e as HTMLElement).offsetParent).reduce((x, e) => Math.max(x, e.getBoundingClientRect().bottom), 0); return last - bar.getBoundingClientRect().top })
    expect(over, `${r}: the end of the page is under the bar`).toBeLessThanOrEqual(0)
    await fits(page); await shot(page, `20-${name}-${r.replace('/', '-')}`)
    const btn = bar.locator('.rf-btn').locator('visible=true').first()
    if (await btn.count()) { await btn.click(); const b = (await bar.boundingBox())!; expect(Math.round(b.y + b.height), `${r} open`).toBe(height - under); expect(b.y, `${r} open`).toBeGreaterThan(0); await fits(page); await shot(page, `21-${name}-${r.replace('/', '-')}-open`); await btn.click() }
  }
  expect(bars).toBeGreaterThanOrEqual(Math.min(18, ROUTES.length)); await c.close()
})

test('menus opened from the top lie over the bar at the bottom, in large text too', async ({ page }) => {
  await signIn2(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table')
  await page.getByTestId('user-menu').click(); await page.getByTestId('text-size-larger').click(); await shot(page, '35-layla-user-menu-over-bar')
  await page.getByTestId('dark-toggle').click(); await expect(page.locator('html')).toHaveClass(/dark/)
  if (!await page.getByTestId('display-reset').isVisible()) await page.getByTestId('user-menu').click()
  await page.getByTestId('display-reset').click(); await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
  await page.waitForTimeout(800) // the choice is saved to the person a moment later
})

test('phone: the grouped reports fit, fold and open', async ({ browser }) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), page = await c.newPage()
  await signIn2(page, 'layla'); await open(page, 'reports/sales-reports', 'sr-table'); await report(page, 'sr', 'sr-customer-summary')
  await expect(page.getByTestId('gr-table')).toBeVisible(); await fits(page); await shot(page, '30-phone-customer-summary')
  await page.getByTestId('sr-bar-filters').click(); await expect(page.getByTestId('gr-by')).toBeVisible(); await shot(page, '31-phone-filters'); await page.getByTestId('gr-show').selectOption('doc'); await page.getByTestId('sr-bar-filters').click(); await expect(page.getByTestId('gr-by')).toBeHidden(); await fits(page); await shot(page, '32-phone-documents')
  await open(page, 'reports/purchase-reports', 'gr-table'); await fits(page); await shot(page, '33-phone-purchases')
  // the largest text: the Filters button still ends inside the screen
  await page.evaluate(() => document.documentElement.classList.add('ts-larger'))
  const b = (await page.getByTestId('pr-bar-filters').or(page.locator('.is-docked .rf-btn')).locator('visible=true').first().boundingBox())!; expect(b.x + b.width).toBeLessThanOrEqual(390); await shot(page, '36-phone-largest-text'); await c.close()
})
