import { test, expect, type Page, type BrowserContext, devices } from '@playwright/test'
import { readFileSync } from 'node:fs'

/* Report step 8 (21 Dec): corporate tax depth on Finance › Corporate Tax, walked as Finance from the first step to the
   last on one screen: the tax profile popup (CT TRN, revenue of an earlier period before PROfix), adjustments with
   notes, Small Business Relief with its reason (refused for an earlier period over AED 3m, available again once that is
   removed), the loss register (a 2025 loss used in 2026), the pack for the accountant and its CSV, marking 2025 final
   (read only, no Reopen for Finance), and the Owner reopening it with a reason. Sales, Warehouse and HR are refused.
   iPhone and Android sizes (Chromium with each phone's size and touch) and Arabic. Runs last; the profile, the typed
   revenue and the adjustments are put back at the end (the two test journals stay: the ledger is append-only). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent, serviceWorkers: 'block' as const }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent, serviceWorkers: 'block' as const }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const api = async <T = Record<string, unknown>>(page: Page, method: 'get' | 'post' | 'put' | 'delete', path: string, data?: object) => {
  const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T>
}
type Ct = { year: string; tax: string; taxable: string; lossUsed: string; lossBf: string; sbrEligible: boolean; final: unknown; register: { key: string; incurred: string; used: string; carried: string }[] }
const ct = (page: Page, to: string) => api<Ct>(page, 'get', `/corporate-tax?to=${to}`)
const openCt = async (page: Page) => { await page.goto('/#/finance/corporate-tax'); await settle(page); await expect(page.getByTestId('ct-revenue')).toBeVisible() }
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const Y = today.slice(0, 4), PY = String(Number(Y) - 1), PPY = String(Number(Y) - 2)
const money = (s: string) => Number(s.replace(/[^\d.-]/g, ''))

test.describe.configure({ mode: 'serial' })

test('setup (Finance, by API): a loss year last year and trading this year, posted as journals', async ({ page }) => {
  await signIn(page, 'arjun')
  // last year: other income 2,600,000 against rent and running costs of 3,050,000, a loss of 450,000
  await api(page, 'post', '/journals', { date: `${PY}-06-30`, branchId: 'BR-DXB', narration: 'CT depth check: last year trading (summary)', lines: [
    { account: '6100', debit: 3050000 }, { account: '4100', credit: 2600000 }, { account: '1110', credit: 450000 }] })
  // this year: other income 1,800,000 and costs 650,000
  await api(page, 'post', '/journals', { date: `${Y}-11-30`, branchId: 'BR-DXB', narration: 'CT depth check: this year trading (summary)', lines: [
    { account: '1110', debit: 1150000 }, { account: '6100', debit: 650000 }, { account: '4100', credit: 1800000 }] })
  const last = await ct(page, `${PY}-12-31`)
  expect(Number(last.register.find(r => r.key === PY)?.incurred)).toBeGreaterThanOrEqual(450000)
})

test('Finance: the tax profile popup takes the CT TRN and an earlier period over AED 3m; SBR is then refused with the reason', async ({ page }) => {
  await signIn(page, 'arjun')
  await openCt(page)
  await shot(page, 'ct-01-finance-overview')
  await page.getByTestId('ct-profile-open').click()
  const pop = page.getByTestId('ct-profile')
  await expect(pop).toBeVisible()
  await expect(page.getByTestId('ct-profile-save')).toHaveCount(0) // nothing changed yet: no Save
  await page.getByTestId('ct-trn').fill('100234567800003')
  await page.getByTestId('ct-profile-save').click(); await settle(page)
  await page.getByTestId('ct-profile-open').click()
  await expect(page.getByTestId('ct-trn')).toHaveValue('100234567800003')
  await expect(page.getByTestId('ct-prior-add')).toHaveCount(0) // shows once the date and revenue are filled
  await page.getByTestId('ct-prior-end').fill(`${PPY}-12-31`)
  await page.getByTestId('ct-prior-revenue').fill('3200000')
  await page.getByTestId('ct-prior-note').fill(`Audited accounts ${PPY}`)
  await page.getByTestId('ct-prior-add').click(); await settle(page)
  // the popup stays open: the revenue shows in its list and the boxes are cleared for the next one
  await expect(page.getByTestId('ct-prior')).toContainText('3,200,000')
  await expect(page.getByTestId('ct-prior-add')).toHaveCount(0)
  await shot(page, 'ct-02-profile-popup')
  await page.getByTestId('ct-profile-close').click()
  await expect(page.getByTestId('ct-period-text')).toContainText('CT TRN 100234567800003')
  await expect(page.getByTestId('ct-sbr-why')).toContainText('An earlier tax period was over AED 3,000,000')
  await expect(page.getByTestId('ct-sbr')).toBeDisabled()
  await page.getByTestId('ct-sbr-why').scrollIntoViewIfNeeded()
  await shot(page, 'ct-03-sbr-refused-earlier-period')
  // removed again: the relief is available, and the screen says why
  await page.getByTestId('ct-profile-open').click()
  await page.getByTestId(`ct-prior-del-${PPY}-12-31`).click(); await settle(page)
  await expect(page.getByTestId('ct-prior')).toHaveCount(0)
  await page.getByTestId('ct-profile-close').click()
  await expect(page.getByTestId('ct-sbr-why')).toContainText('Small Business Relief is available')
  await expect(page.getByTestId('ct-sbr')).toBeEnabled()
})

test('Finance: adjustments with notes; the new lines show in the computation; Save shows only while something changed', async ({ page }) => {
  await signIn(page, 'arjun')
  await openCt(page)
  await expect(page.getByTestId('ct-save')).toHaveCount(0)
  await page.getByTestId('ct-entertainment').fill('40000'); await page.getByTestId('ct-note-entertainment').fill('Customer lunches and supplier visits')
  await page.getByTestId('ct-fines').fill('3500'); await page.getByTestId('ct-note-fines').fill('RTA parking fines')
  await page.getByTestId('ct-donations').fill('10000'); await page.getByTestId('ct-note-donations').fill('Gift to a sports club (not an approved body)')
  await page.getByTestId('ct-exemptUaeDiv').fill('25000'); await page.getByTestId('ct-note-exemptUaeDiv').fill('Dividend from a Dubai LLC')
  await page.getByTestId('ct-otherNd').fill('2000')
  await expect(page.getByTestId('ct-otherNdDesc')).toBeVisible()
  await page.getByTestId('ct-otherNdDesc').fill('Recoverable input VAT expensed')
  await expect(page.getByTestId('ct-book')).toHaveCount(0) // save first
  await page.getByTestId('ct-save').click(); await settle(page)
  await expect(page.getByTestId('ct-save')).toHaveCount(0)
  await expect(page.getByTestId('ct-donations-amt')).toContainText('10,000')
  await expect(page.getByTestId('ct-note-fines')).toHaveValue('RTA parking fines')
  const c = await ct(page, today)
  expect(money(await page.getByTestId('ct-taxable-amt').innerText())).toBe(Number(c.taxable))
  await shot(page, 'ct-04-adjustments-with-notes')
})

test('Finance: the loss register carries last year\'s loss into this year, used up to 75%', async ({ page }) => {
  await signIn(page, 'arjun')
  const c = await ct(page, today)
  expect(Number(c.lossBf)).toBeGreaterThanOrEqual(450000)
  await openCt(page)
  const reg = page.getByTestId('ct-register')
  await expect(page.getByTestId(`ct-register-${PY}`)).toBeVisible()
  await expect(page.getByTestId(`ct-register-${Y}`)).toBeVisible()
  await expect(page.getByTestId('ct-loss-used')).toContainText(Number(c.lossUsed).toLocaleString('en-GB', { minimumFractionDigits: 2 }).split('.')[0]!)
  await expect(page.getByTestId('ct-bf-register')).toBeVisible() // this year takes the register unless a figure is typed
  await expect(page.getByTestId('ct-lossBroughtForward')).toBeVisible() // the typed field stays, as before step 8
  await reg.scrollIntoViewIfNeeded()
  await shot(page, 'ct-05-loss-register')
})

test('Finance: the pack for the accountant opens in one click, says it is an estimate, and its CSV has the same figures', async ({ page }) => {
  await signIn(page, 'arjun')
  await openCt(page)
  await page.getByTestId('ct-pack-open').click()
  await expect(page.getByTestId('ct-pack-notice')).toContainText('PROfix does not file with the FTA')
  await expect(page.getByTestId('ct-pack-lines')).toBeVisible()
  const rows = await page.getByTestId('ct-pack-lines').locator('tbody tr td:first-child').allInnerTexts()
  expect(rows.filter((x, i, a) => a.indexOf(x) === i)).toEqual(['7.1.1', '9.1.1', '9.1.3', '9.1.7', '9.1.8', '7.7', '10.1.1', '17.1', '10.4.1', '10.4.2', '10.4.5'])
  const shown = (await page.getByTestId('ct-pack-10.4.2').locator('td').last().innerText()).replace(/[^\d]/g, '')
  await shot(page, 'ct-06-pack-popup')
  const dl = page.waitForEvent('download')
  await page.getByTestId('ct-pack-csv').click()
  const csv = readFileSync((await (await dl).path())!, 'utf8')
  expect(csv.split('\n')[0]).toContain('Estimate for the accountant. PROfix does not file with the FTA.')
  expect(csv).toContain('Corporate Tax TRN,100234567800003')
  expect(csv).toMatch(new RegExp(`\\n10\\.4\\.2,Corporate tax liability,${shown},`))
  expect(csv).toContain('9.1.1,Entertainment not deductible (50%),20000,Customer lunches and supplier visits')
  await page.getByTestId('ct-pack-close').click()
})

test('Finance: last year is marked final; it is then read only, nothing is booked, and Finance has no Reopen', async ({ page }) => {
  await signIn(page, 'arjun')
  await openCt(page)
  await page.getByTestId('ct-period').selectOption(PY); await settle(page)
  await expect(page.getByTestId('ct-period-text')).toContainText(`31 Dec ${PY}`)
  await page.getByTestId('ct-final-open').click()
  await page.getByTestId('ct-final-date').fill(`${Y}-03-20`)
  await shot(page, 'ct-07-mark-final-popup')
  await page.getByTestId('ct-final-save').click(); await settle(page)
  await expect(page.getByTestId('ct-final')).toContainText('Marked final')
  await expect(page.getByTestId('ct-final-open')).toHaveCount(0)
  await expect(page.getByTestId('ct-reopen')).toHaveCount(0)
  await expect(page.getByTestId('ct-fines')).toBeDisabled()
  await expect(page.getByTestId('ct-book')).toHaveCount(0)
  await expect(page.getByTestId('ct-book-state')).toContainText('Final')
  expect((await page.request.put('/api/corporate-tax/settings', { data: { year: PY, entertainment: 0, fines: 1, exemptIncome: 0, lossBroughtForward: 0, sbr: false } })).status()).toBe(409)
  expect((await page.request.post('/api/corporate-tax/reopen', { data: { year: PY, reason: 'Finance tries to reopen' } })).status()).toBe(403)
  await shot(page, 'ct-08-final-read-only')
})

test('Owner: reopens last year with a reason; Finance can change it again', async ({ page }) => {
  await signIn(page, 'layla')
  await openCt(page)
  await page.getByTestId('ct-period').selectOption(PY); await settle(page)
  await page.getByTestId('ct-reopen').click()
  await expect(page.getByTestId('ct-reopen-save')).toHaveCount(0) // needs a reason first
  await page.getByTestId('ct-reopen-reason').fill('The accountant found a fine left out of the return')
  await shot(page, 'ct-09-owner-reopen')
  await page.getByTestId('ct-reopen-save').click(); await settle(page)
  await expect(page.getByTestId('ct-final')).toHaveCount(0)
  await expect(page.getByTestId('ct-fines')).toBeEnabled()
  await signIn(page, 'arjun')
  expect((await ct(page, `${PY}-12-31`)).final).toBeNull()
})

for (const who of ['aisha', 'yousuf', 'mariam']) test(`${who} gets no corporate tax, no pack and no final step`, async ({ page }) => {
  await signIn(page, who)
  expect((await page.request.get('/api/corporate-tax')).status()).toBe(403)
  expect((await page.request.get('/api/corporate-tax/pack')).status()).toBe(403)
  expect((await page.request.post('/api/corporate-tax/final', { data: { year: PY, filedOn: `${Y}-03-20` } })).status()).toBe(403)
  expect((await page.request.put('/api/corporate-tax/profile', { data: { fyStartMonth: 4 } })).status()).toBe(403)
  await page.goto('/#/finance/corporate-tax'); await settle(page)
  await expect(page.getByTestId('ct-revenue')).toHaveCount(0)
  await shot(page, `ct-10-${who}-no-access`)
})

const phone = async (browser: import('@playwright/test').Browser, dev: typeof IPHONE, name: string) => {
  const ctx: BrowserContext = await browser.newContext({ ...dev, timezoneId: 'Asia/Dubai', baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'arjun')
  await openCt(page)
  const wide = async () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(await wide(), 'the page is no wider than the phone').toBeLessThanOrEqual(1)
  await shot(page, `ct-11-${name}-top`)
  await page.getByTestId('ct-register').scrollIntoViewIfNeeded()
  expect(await wide()).toBeLessThanOrEqual(1)
  await shot(page, `ct-12-${name}-register`)
  await page.getByTestId('ct-pack-open').click()
  await expect(page.getByTestId('ct-pack-notice')).toBeVisible()
  expect(await wide()).toBeLessThanOrEqual(1)
  await shot(page, `ct-13-${name}-pack`)
  await page.getByTestId('ct-pack-close').click()
  await page.getByTestId('ct-profile-open').click()
  await expect(page.getByTestId('ct-trn')).toBeVisible()
  await shot(page, `ct-14-${name}-profile`)
  await ctx.close()
}
test('iPhone size: the screen, the register, the pack and the profile fit the phone', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the screen, the register, the pack and the profile fit the phone', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: Corporate Tax reads right to left, with the register, the reasons and the pack in Arabic', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill('arjun@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openCt(page)
  await expect(page.locator('main')).toContainText('سجل الخسائر الضريبية')
  await expect(page.getByTestId('ct-sbr-why')).toContainText('إعفاء الأعمال الصغيرة')
  await shot(page, 'ct-15-arabic')
  await page.getByTestId('ct-pack-open').click()
  await expect(page.getByTestId('ct-pack-notice')).toContainText('لا يقدّم PROfix')
  await shot(page, 'ct-16-arabic-pack')
  await page.getByTestId('ct-pack-close').click()
  await page.getByTestId('ct-profile-open').click()
  await expect(page.getByTestId('ct-profile')).toContainText('تبدأ السنة المالية في')
  await shot(page, 'ct-17-arabic-profile')
  await page.getByTestId('ct-profile-close').click()
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('put back: the tax profile, the typed revenue and this year\'s adjustments as they were', async ({ page }) => {
  await signIn(page, 'arjun')
  await api(page, 'put', '/corporate-tax/profile', { fyStartMonth: 1, firstFrom: null, firstTo: null, ctTrn: '', mneMember: false, qfzp: false })
  const z = { entertainment: 0, fines: 0, exemptIncome: 0, lossBroughtForward: 0, sbr: false, donations: 0, nonBusiness: 0, otherNd: 0, otherNdDesc: '', exemptUaeDiv: 0, exemptParticipation: 0, exemptOther: 0, notes: {}, netInterest: null, rpTotal: null, rpMaxCategory: null, cpMax: null }
  await api(page, 'put', '/corporate-tax/settings', { year: Y, ...z })
  const c = await api<{ priorRevenue: unknown[]; final: unknown }>(page, 'get', `/corporate-tax?to=${PY}-12-31`)
  expect(c.priorRevenue).toEqual([]); expect(c.final).toBeNull()
})
