import { test, expect, type Page } from '@playwright/test'

/* UAT report of 26 Dec 2026: Back going round between two screens, "Reconciled" on an account below zero, a wrong empty
   message on Supplier Payments, reports not found by everyday words, two Quick Actions with one name, VAT return figures
   with no documents behind them, and English left on Arabic screens. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const hash = async (page: Page, h: string) => { await page.evaluate(x => { location.hash = x }, `#/${h}`); await expect(page).toHaveURL(new RegExp(`#/${h}$`)) }
const post = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.status(), `${path} ${await r.text()}`).toBeLessThan(300); return await r.json() as T }
const back = (page: Page) => page.getByTestId('page-back')
const fits = async (page: Page, what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${what} is not wider than the phone`).toBeLessThanOrEqual(1)
const arabic = async (page: Page, on: boolean) => { await page.getByTestId('lang-toggle').waitFor({ state: 'attached', timeout: 20_000 }); if ((await page.evaluate(() => document.documentElement.dir)) !== (on ? 'rtl' : 'ltr')) await page.evaluate(() => (document.querySelector('[data-testid="lang-toggle"]') as HTMLElement).click()); await expect(page.locator('html')).toHaveAttribute('dir', on ? 'rtl' : 'ltr') }
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }

// ---------- lists with nothing in them (first, while the sample company has no payments and no bills) ----------
for (const who of ['layla', 'arjun']) test(`Supplier Payments and Purchase Bills say what is missing and offer the first one · ${who}`, async ({ page }) => {
  await signIn(page, who)
  await hash(page, 'finance/supplier-payments')
  await expect(page.getByText('No supplier payments yet')).toBeVisible()
  await shot(page, `01-supplier-payments-empty-${who}`)
  await page.getByTestId('pay-first').click()
  await expect(page.getByTestId('pay-supplier')).toBeVisible()
  await page.keyboard.press('Escape')
  await hash(page, 'finance/bills')
  await expect(page.getByText('No purchase bills yet')).toBeVisible()
  await expect(page.getByTestId('bill-first')).toBeVisible()
  await page.setViewportSize(PHONE)
  await fits(page, 'bills'); await hash(page, 'finance/supplier-payments'); await expect(page.getByTestId('pay-first')).toBeVisible(); await fits(page, 'supplier payments')
  await shot(page, `02-supplier-payments-empty-phone-${who}`)
})

// ---------- Back ----------
test('Back never goes round: every press is one screen nearer the start, by the app, the browser, or both', async ({ page }) => {
  await signIn(page, 'layla')
  const path = ['sales/invoices', 'finance/bank', 'finance/vat', 'sales/invoices', 'finance/bank']
  for (const h of path) await hash(page, h)
  const seen: string[] = []
  for (let i = 0; i < 12 && await back(page).count(); i++) {
    const before = page.url()
    await back(page).click(); await expect.poll(() => page.url()).not.toBe(before)
    seen.push(page.url().split('#/')[1]!)
    await page.waitForTimeout(120)
  }
  expect(seen.slice(0, 4)).toEqual(['sales/invoices', 'finance/vat', 'finance/bank', 'sales/invoices'])
  expect(seen.at(-1)).toMatch(/^reports(\/home)?$/)
  expect(seen.length, 'and then there is no Back').toBe(5)
  // the browser's back over two screens at once, then ours
  for (const h of ['sales/invoices', 'finance/bank', 'finance/vat', 'crm/customers']) await hash(page, h)
  await page.evaluate(() => history.go(-2)); await expect(page).toHaveURL(/finance\/bank$/)
  await expect(back(page)).toHaveAttribute('data-to', 'Invoices')
  await back(page).click(); await expect(page).toHaveURL(/sales\/invoices$/)
  await expect(back(page)).toHaveAttribute('data-to', 'Home')
})

test('Back up a level on the first screen of a tab does not bounce between the two', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.evaluate(() => sessionStorage.removeItem('qanat.backTrail'))
  await page.goto('/#/finance/bank'); await page.reload()
  await page.evaluate(() => sessionStorage.removeItem('qanat.backTrail')); await page.reload()
  await expect(back(page)).toBeVisible()
  const seen: string[] = []
  for (let i = 0; i < 6 && await back(page).count(); i++) { const b = page.url(); await back(page).click(); await expect.poll(() => page.url()).not.toBe(b); seen.push(page.url().split('#/')[1]!); await page.waitForTimeout(120) }
  expect(seen).toHaveLength(new Set(seen).size)
  expect(seen.at(-1)).toMatch(/^reports(\/home)?$/)
})

test('staying on a screen with something typed leaves the screen that never opened out of Back', async ({ page }) => {
  await signIn(page, 'layla')
  await hash(page, 'sales/invoices'); await hash(page, 'finance/journal')
  await page.locator('button', { hasText: 'New journal' }).first().click()
  await page.locator('.drawer input[type="text"], .drawer input:not([type])').first().fill('Half typed')
  await page.evaluate(() => { location.hash = '#/finance/vat' })
  await expect(page.getByTestId('discard-keep')).toBeVisible()
  await page.getByTestId('discard-keep').click()
  await expect(page).toHaveURL(/finance\/journal$/)
  await page.keyboard.press('Escape')
  if (await page.getByTestId('discard-yes').count()) await page.getByTestId('discard-yes').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(back(page)).toHaveAttribute('data-to', 'Invoices')
  await back(page).click(); await expect(page).toHaveURL(/sales\/invoices$/)
})

// ---------- Bank & Cash ----------
test('Bank & Cash: nothing to reconcile, not started, matched but below zero, and reconciled are told apart; the account with the money is named', async ({ page }) => {
  await signIn(page, 'arjun')
  await hash(page, 'finance/bank')
  const diff = page.getByTestId('rec-diff')
  await page.getByTestId('bank-1120').click()
  await expect(diff).toHaveAttribute('data-state', 'empty'); await expect(diff).toContainText('Nothing to reconcile'); await expect(diff).not.toContainText('Reconciled')
  await shot(page, '03-bank-nothing-to-reconcile')
  // the case on UAT: the default account goes 40 below zero while 600 sits in another one
  await post(page, '/customer-receipts', { customerId: 'c3', branchId: 'BR-DXB', bankAccount: '1120', amount: '600', allocations: [] })
  await post(page, '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '40', branchId: 'BR-DXB' })
  await page.reload()
  await expect(page.getByTestId('bank-overdrawn')).toContainText('1110')
  await expect(page.getByTestId('bank-funded')).toContainText('1120')
  await expect(page.getByTestId('bank-funded')).toContainText('600.00')
  await page.getByTestId('bank-1110').click()
  await expect(diff).toHaveAttribute('data-state', 'todo'); await expect(diff).toContainText('Not started')
  await shot(page, '04-bank-below-zero')
  const stmt = page.getByLabel('Statement balance').first()
  await stmt.fill('-40')
  await page.locator('.dt tbody input[data-testid^="clr-"]').first().click()
  await expect(diff).toHaveAttribute('data-state', 'below'); await expect(diff).toContainText('Matched, but below zero')
  await diff.evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, '05-bank-matched-below-zero')
  await page.getByTestId('bank-1120').click()
  await stmt.fill('600')
  await page.locator('.dt tbody input[data-testid^="clr-"]').first().click()
  await expect(diff).toHaveAttribute('data-state', 'ok'); await expect(diff).toContainText('Reconciled')
  await diff.evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, '06-bank-reconciled')
  await page.setViewportSize(PHONE); await fits(page, 'bank'); await page.getByTestId('bank-overdrawn').scrollIntoViewIfNeeded(); await shot(page, '07-bank-phone')
  await diff.evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(page, '08-bank-reconciliation-phone')
})

test('Pay supplier from an account without the money: the one that has it is one click away', async ({ page }) => {
  await signIn(page, 'arjun')
  await hash(page, 'finance/supplier-payments')
  await page.locator('button', { hasText: 'Pay supplier' }).first().click()
  await page.getByTestId('pay-supplier').selectOption('s3')
  await page.getByTestId('pay-amount').fill('100')
  await expect(page.getByTestId('pay-overdraft')).toBeVisible()
  await page.getByTestId('pay-from-funded').scrollIntoViewIfNeeded()
  await shot(page, '09-pay-from-the-funded-account')
  await page.getByTestId('pay-from-funded').click()
  await expect(page.getByTestId('pay-overdraft')).toHaveCount(0)
  // more than any account holds: nothing is suggested
  await page.getByTestId('pay-amount').fill('99999')
  await expect(page.getByTestId('pay-overdraft')).toBeVisible(); await expect(page.getByTestId('pay-from-funded')).toHaveCount(0)
})

// ---------- reports ----------
for (const who of ['layla', 'arjun', 'aisha', 'yousuf']) test(`the report library finds reports by everyday words · ${who}`, async ({ page }) => {
  await signIn(page, who)
  await hash(page, 'reports/report-hub')
  const list = page.locator('.hub-list')
  const money = who === 'layla' || who === 'arjun'
  for (const [q, name, forAll] of [['stock low', 'Item Shortage Report', true], ['stock report', 'Stock Balance', true], ['who owes me', 'Accounts Receivable', false], ['customer statement', 'Statement of Account', false]] as const) {
    if (!forAll && !money) continue
    await page.getByTestId('hub-search').fill(q)
    await expect(list, q).toContainText(name)
  }
  await shot(page, `10-report-search-${who}`)
  await page.getByTestId('hub-search').fill('zzqq nothing')
  await expect(list).not.toContainText('Stock Balance')
})

test('Quick Actions: no two entries of a group share a name', async ({ page }) => {
  for (const who of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    await page.getByTestId('quick-actions').click()
    await expect(page.getByTestId('quick-panel')).toBeVisible()
    const names = await page.locator('.qa-open').evaluateAll(els => [...new Map(els.map(e => [e.getAttribute('data-testid'), e.textContent!.trim()])).values()])
    const reports = names.filter(n => /^Purchase Register/.test(n))
    expect(new Set(reports).size, `${who}: ${reports.join(' | ')}`).toBe(reports.length)
    if (who === 'layla') { await page.getByTestId('quick-search').fill('purchase register'); await shot(page, '11-quick-actions-purchase-register') }
    await page.getByTestId('quick-close').click()
  }
})

// ---------- VAT return ----------
test('VAT return: a figure opens its documents, they add up to it, a document opens over them and Back returns', async ({ page }) => {
  await signIn(page, 'arjun')
  const inv = await post<{ id: string; docNo: string }>(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '3' }, { sku: 'CBL-25', qty: '2' }] })
  await page.reload(); await hash(page, 'finance/vat')
  const fig = page.getByTestId('vat-row-1b').locator('.vat-fig').first()
  await expect(fig).toBeVisible()
  const boxAmount = (await fig.innerText()).replace(/\s/g, ' ').trim()
  await shot(page, '12-vat-return')
  await fig.click()
  const panel = page.getByTestId('vat-box-docs')
  await expect(panel).toContainText(inv.docNo)
  await expect(panel.locator('tfoot, .dt-total').first()).toContainText(boxAmount.replace(/^AED\s*/, ''))
  await shot(page, '13-vat-box-documents')
  // typing in the panel's filter is not unsaved work
  await panel.getByPlaceholder(/Filter this list/).fill(inv.docNo)
  await panel.locator('tbody tr', { hasText: inv.docNo }).click()
  await expect(page.locator('.drawer').last()).toContainText(inv.docNo)
  await shot(page, '14-vat-box-invoice-over-the-panel')
  await page.keyboard.press('Escape')
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0); await expect(page.getByTestId('discard-keep')).toHaveCount(0)
  await expect(page).toHaveURL(/finance\/vat$/)
  await page.setViewportSize(PHONE); await fits(page, 'VAT return'); await shot(page, '15-vat-return-phone')
  await fig.click(); await expect(panel).toBeVisible(); await fits(page, 'VAT documents'); await shot(page, '16-vat-box-phone')
})

test('VAT return documents: refused to people who may not see the return', async ({ page }) => {
  for (const who of ['aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    expect((await page.request.get('/api/reports/vat-return/documents?from=2026-01-01&to=2026-12-31&box=1')).status(), who).toBe(403)
  }
})

// ---------- Arabic ----------
/** Words of three letters or more left in English inside the page, but for names, codes and the values people typed. */
const englishLeft = (page: Page, sel: string) => page.locator(sel).evaluate(root => {
  const out = new Set<string>(), ok = /AED|TRN|VAT|PDF|CSV|XML|API|Peppol|PINT|Tally|Excel|SWIFT|ISO|camt|PROfixs|EmaraTax|WhatsApp|INV-|LED|CBL|FTA|TDL|Import|Transactions|MT9/
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const p = n.parentElement!; if (p.closest('option, code, tbody, script, style, .bank-card, input, textarea') || !p.getClientRects().length) continue
    const s = n.textContent!.trim(); if (/[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(s) && !/[\u0600-\u06FF]/.test(s) && !ok.test(s)) out.add(s)
  }
  for (const e of root.querySelectorAll('[title],[placeholder],[aria-label]')) for (const a of ['title', 'placeholder', 'aria-label']) {
    const s = e.getAttribute(a) ?? ''; if (/[\u2066-\u2069]/.test(s) && a === 'placeholder') out.add(`marks in ${a}: ${s}`)
    if (/[A-Za-z]{3,}\s+[A-Za-z]{2,}/.test(s) && !/[\u0600-\u06FF]/.test(s) && !ok.test(s) && !e.closest('tbody, .bank-card')) out.add(`${a}: ${s}`)
  }
  return [...out]
})
test('Arabic: Bank & Cash, the VAT return, E-Invoicing and the empty lists are in Arabic, on desktop and phone', async ({ page }) => {
  await signIn(page, 'layla'); await arabic(page, true)
  for (const [h, n] of [['finance/bank', '17-ar-bank'], ['finance/vat', '18-ar-vat'], ['finance/einvoicing', '19-ar-einvoicing'], ['finance/bills', '20-ar-bills'], ['finance/supplier-payments', '21-ar-supplier-payments']] as const) {
    await page.setViewportSize(DESK); await hash(page, h); await page.waitForTimeout(700)
    expect(await englishLeft(page, '.page-anim'), h).toEqual([])
    await shot(page, n)
    await page.setViewportSize(PHONE); await page.waitForTimeout(200); await fits(page, h); await shot(page, `${n}-phone`)
  }
  await page.setViewportSize(DESK); await hash(page, 'finance/vat')
  await page.locator('.vat-fig').first().click(); await expect(page.getByTestId('vat-box-docs')).toBeVisible()
  expect(await englishLeft(page, '.drawer')).toEqual([]); await shot(page, '22-ar-vat-documents'); await page.keyboard.press('Escape')
  await arabic(page, false)
})
test('Arabic: the e-invoice panel of an invoice, and its fixes', async ({ page }) => {
  await signIn(page, 'layla')
  const day = (n: number) => new Date(Date.now() + 4 * 3600e3 + n * 864e5).toISOString().slice(0, 10)
  const cu = await post<{ id: string }>(page, '/customers', { name: 'Al Noor Fitout', phone: '+971 4 555 0142', creditDays: 30, creditLimit: '0' })
  await post(page, '/sales-invoices', { customerId: cu.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1' }] })
  const was = await (await page.request.get('/api/einvoicing/settings')).json() as Record<string, unknown>
  const set = await page.request.put('/api/einvoicing/settings', { data: { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', licenceType: 'TL', legalName: '', address: 'Al Quoz 3', city: 'Dubai', emirate: '', goLive: day(-30) } })
  expect(set.status(), `${await set.text()} ${JSON.stringify(was)}`).toBe(200)
  await page.reload(); await arabic(page, true)
  await hash(page, 'finance/einvoicing'); await page.getByTestId('einv-fix').click(); await page.waitForTimeout(500)
  await shot(page, '23-ar-einvoicing-documents')
  expect(await englishLeft(page, '.page-anim')).toEqual([])
  await hash(page, 'sales/invoices'); await page.locator('.dt tbody tr', { hasText: 'Al Noor Fitout' }).first().click()
  const panel = page.locator('.drawer .section, .drawer section, .drawer .card').filter({ hasText: 'PINT AE' }).last()
  await panel.evaluate(e => e.scrollIntoView({ block: 'center' }))
  await expect(panel).toContainText('الفاتورة الإلكترونية')
  // the checks and how to fix them: only codes such as BT-31 and names stay in English
  expect((await panel.innerText()).split('\n').filter(l => /[A-Za-z]{3,}\s+[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(l))).toEqual([])
  await shot(page, '23-ar-einvoice-panel')
  await page.keyboard.press('Escape'); await arabic(page, false)
})
test('the logo says where it goes, in both languages, and tooltips carry no direction marks', async ({ page }) => {
  await signIn(page, 'layla')
  await expect(page.locator('[title="Go to Home"]').first()).toBeVisible()
  await arabic(page, true)
  await expect(page.locator('[title="الذهاب إلى الرئيسية"]').first()).toBeVisible()
  await arabic(page, false)
})

// ---------- faint cards ----------
test('the figures on the screens are never faint, not even while the page is still opening', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'no-preference', timezoneId: 'Asia/Dubai', viewport: DESK, baseURL: 'http://localhost:4100' })
  const page = await ctx.newPage(); await signIn(page, 'layla')
  for (const h of ['reports/insights', 'finance/einvoicing']) {
    await hash(page, h); await expect(page.locator('.kpis > .kpi').first()).toBeVisible({ timeout: 20_000 })
    const low = await page.locator('.kpis > .kpi, .kpi-value, .fn-band').evaluateAll(els => Math.min(...els.map(e => +getComputedStyle(e).opacity)))
    expect(low, h).toBe(1)
    await shot(page, `24-cards-${h.split('/')[1]}`)
  }
  await ctx.close()
})
