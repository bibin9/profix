import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 2c: the twelve CRM reports, read from records made here: a lead that became a won deal through a quotation, a quotation made
   directly in Sales, a lost deal with its competitor, follow-ups on time and overdue, and a campaign. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 40
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(700); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.reload(); await expect(page.locator('h1').first()).toBeVisible() }
const open = async (page: Page, id: string, title: string) => { await go(page, `reports/${id}`); await expect(page.locator('h1').first()).toHaveText(title) }
const table = (page: Page) => page.locator('[data-report]')
const row = (page: Page, text: string) => table(page).locator('tbody tr', { hasText: text }).first()
const find = async (page: Page, text: string) => { await page.getByTestId('dt-search').fill(text); await expect(row(page, text)).toBeVisible() }
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 1000 } })
test.describe.configure({ mode: 'serial', timeout: 100_000 })
let api: APIRequestContext, aisha = '', partly: R = {}, direct: R = {}
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const REPORTS: [string, string][] = [['crm-leads', 'Lead Conversion'], ['crm-sources', 'Lead Source Effectiveness'], ['crm-funnel', 'Sales Funnel'], ['crm-ageing', 'Open Deals Ageing'], ['crm-lost', 'Lost Deals'], ['crm-conversion', 'Quotation Conversion'],
  ['crm-people', 'Salesperson Performance'], ['crm-follow-ups', 'Follow-up Effectiveness'], ['crm-campaign-roi', 'Campaign Return (ROI)'], ['crm-inactive', 'Inactive Customers'], ['crm-retention', 'Customer Retention'], ['crm-customer-value', 'Customer Lifetime Value']]

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  aisha = (await get('/crm-setup')).people.find((p: R) => p.name.startsWith('Aisha')).id
  const own = { ownerId: aisha, branchId: 'BR-DXB' }
  const camp = await post('/campaigns', { name: `Expo ${T}`, channel: 'Exhibition', start: day(-10), end: day(5), budget: 500 }); await post(`/campaigns/${camp.id}/spend`, { amount: 400 })
  // a lead from the campaign that became a deal, was quoted, and was accepted without part of a line
  const lead = await post('/leads', { name: `Rima ${T}`, company: `Rima Fitout ${T}`, email: `rima${T}@fit.example`, source: 'Exhibition', city: 'Dubai', estValue: 1000, campaignId: camp.id, ...own })
  await post('/leads', { name: `Zaid ${T}`, company: `Zaid Stores ${T}`, email: `zaid${T}@fit.example`, source: 'Referral', city: 'Dubai', estValue: 500, ...own })
  const conv = await post(`/leads/${lead.id}/convert`, { deal: { title: `Rima stand ${T}`, amount: 1000, stage: 'Qualified', expectedClose: day(10) } })
  const deals = await get('/deals') as unknown as R[], deal = deals.find(d => d.title === `Rima stand ${T}`)!
  expect(conv).toBeTruthy()
  partly = await post('/quotations', { customerId: deal.customerId, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validDays: 5, dealId: deal.id, lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '60' }] })
  await post(`/quotations/${partly.id}/sent`, { via: 'hand' }); await post(`/quotations/${partly.id}/convert`, { wh: 'WH-DXB-MAIN', declines: [{ lineNo: 1, qty: 4, reason: 'Fewer needed' }] })
  // a customer who bought two months running and not since
  const steady = await post('/customers', { name: `Steady Stores ${T}`, contact: 'Huda Karam', phone: `0503${T}0`, email: `huda${T}@steady.example`, city: 'Dubai', category: 'Contractor', slab: 'A', creditDays: 30, salesmanId: aisha })
  for (const k of [2, 1]) { const d = new Date(`${day(0).slice(0, 7)}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k); await post('/sales-invoices', { date: d.toISOString().slice(0, 10), customerId: steady.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 2, unitPrice: '60' }] }) }
  // a quotation made directly in Sales, with no lead and no deal
  direct = await post('/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validDays: 5, lines: [{ sku: 'MCB-32', qty: 3, unitPrice: '60' }] }); await post(`/quotations/${direct.id}/sent`, { via: 'phone' })
  const lost = await post('/deals', { title: `Lost tower ${T}`, customerId: 'c5', expectedClose: day(3), amount: '7000', competitor: `Rival ${T}`, ...own }); await post(`/deals/${lost.id}/stage`, { stage: 'Lost', reason: 'Price too high' })
  const stay = await post('/deals', { title: `Late villa ${T}`, customerId: 'c5', expectedClose: day(-4), amount: '9000', ...own })
  const a = (subject: string, due: string, type = 'Call') => post('/activities', { type, subject: `${subject} ${T}`, due, priority: 'Normal', related: { kind: 'deal', id: stay.id }, ownerId: aisha })
  const done = await a('Ring them', day(0), 'Visit'); await post(`/activities/${done.id}/complete`, { outcome: 'Interested' }); await a('Missed call', day(-3))
})
/** What a salesperson sees: every record of their branches (as a new company starts), or only their own. */
const salesSees = async (crmScope: 'all' | 'own') => { const s = (await get('/roles') as unknown as R[]).find(x => x.id === 'sales')!; const x = await api.put('/api/roles/sales', { data: { name: s.name, description: s.description ?? '', perms: s.perms, crmScope } }); expect(x.ok(), await x.text()).toBeTruthy() }
test.afterAll(async () => { await salesSees('all'); await api.dispose() })

test('Owner: every CRM report opens from All CRM reports, once each, with its key figures, filters and method', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'crm/reports'); await page.getByTestId('crm-all-reports').click(); await expect(page.locator('h1').first()).toContainText('CRM')
  await page.getByTestId('rg-more').click(); for (const [, title] of REPORTS) await expect(page.getByTestId(`rg-open-${title}`), title).toHaveCount(1)
  await shot(page, 'all-crm-reports')
  await page.getByTestId('rg-open-Lead Conversion').click(); await expect(page.locator('h1').first()).toHaveText('Lead Conversion')
  for (const [id, title] of REPORTS) { await open(page, id, title); await expect(page.locator('.method')).toBeAttached(); await expect(page.getByTestId('page-info')).toBeVisible(); await expect(page.getByTestId('rv-kpis')).toBeVisible(); await expect(page.locator('.scope-wh')).toHaveCount(0); await expect(table(page).locator('tbody tr').first()).toBeVisible(); await shot(page, id) }
})

test('Lead conversion and sources: the lead, its campaign and what it was worth; a click opens it', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm-leads', 'Lead Conversion')
  await find(page, `Rima Fitout ${T}`); await expect(row(page, `Rima Fitout ${T}`)).toContainText('Yes'); await find(page, `Zaid Stores ${T}`); await expect(row(page, `Zaid Stores ${T}`)).toContainText('No')
  await page.getByTestId('dt-search').fill(''); await page.getByTestId('rf-person').selectOption('No salesperson'); await expect(table(page)).not.toContainText(`Rima Fitout ${T}`); await expect(page.locator('.chips')).toContainText('Salesperson: No salesperson')
  // the dates and the grouping the report opened with stay when a filter changes
  await expect(page.getByLabel('From', { exact: true })).toHaveValue(day(-89)); await page.getByTestId('rf-person').selectOption('Aisha Karim'); await page.getByLabel('Group by').selectOption('campaign')
  await expect(table(page)).toContainText(`Expo ${T}`); await shot(page, 'leads-by-campaign-one-salesperson'); await row(page, `Rima Fitout ${T}`).click(); await expect(page.getByRole('dialog')).toContainText(`Rima ${T}`); await shot(page, 'lead-opened-from-the-report')
})

test('Quotations: from a deal in part, and made directly in Sales, both count', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm-conversion', 'Quotation Conversion')
  await find(page, partly.docNo); const p = row(page, partly.docNo); await expect(p).toContainText('Partly accepted'); await expect(p).toContainText('From a deal'); await expect(p).toContainText('600.00'); await expect(p).toContainText('360.00'); await expect(p).toContainText('Aisha Karim')
  await find(page, direct.docNo); const d = row(page, direct.docNo); await expect(d).toContainText('Made directly'); await expect(d).toContainText('Waiting'); await shot(page, 'quotation-made-directly'); await d.click(); await expect(page.getByRole('dialog')).toContainText(direct.docNo)
})

test('Funnel, lost deals, ageing, follow-ups and the campaign agree with the records', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm-funnel', 'Sales Funnel'); await find(page, `Rima Fitout ${T}`); await expect(row(page, `Rima Fitout ${T}`)).toContainText('Won')
  const steps = await page.getByTestId('funnel-steps').locator('tbody tr').allInnerTexts(); expect(steps).toHaveLength(6)
  await open(page, 'crm-lost', 'Lost Deals'); await find(page, `Lost tower ${T}`); await expect(row(page, `Lost tower ${T}`)).toContainText(`Rival ${T}`); await expect(row(page, `Lost tower ${T}`)).toContainText('7,000.00')
  await open(page, 'crm-ageing', 'Open Deals Ageing'); await find(page, `Late villa ${T}`); await expect(row(page, `Late villa ${T}`).locator('.warn-text')).toHaveText('4')
  await open(page, 'crm-follow-ups', 'Follow-up Effectiveness'); await find(page, `Ring them ${T}`); await expect(row(page, `Ring them ${T}`)).toContainText('On time'); await find(page, `Missed call ${T}`); await expect(row(page, `Missed call ${T}`)).toContainText('Overdue')
  await open(page, 'crm-campaign-roi', 'Campaign Return (ROI)'); const c = row(page, `Expo ${T}`); await expect(c).toContainText('360.00'); await expect(c).toContainText('-10.0%')
  await c.getByRole('button', { name: `Leads: Expo ${T}` }).click(); await expect(page.locator('h1').first()).toHaveText('Lead Conversion'); await expect(table(page)).toContainText(`Rima Fitout ${T}`); await expect(table(page)).not.toContainText(`Zaid Stores ${T}`); await shot(page, 'campaign-leads-behind-the-figure')
  await open(page, 'crm-campaign-roi', 'Campaign Return (ROI)'); await row(page, `Expo ${T}`).getByRole('button', { name: `Expo ${T}`, exact: true }).click(); await expect(page.getByTestId('cmp-detail')).toBeVisible(); await expect(page.locator('main')).toContainText(`Expo ${T}`)
})

test('Retention: new, kept, then not kept, month by month', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm-retention', 'Customer Retention'); await find(page, `Steady Stores ${T}`); const mine = table(page).locator('tbody tr', { hasText: `Steady Stores ${T}` })
  for (const s of ['New', 'Kept', 'Not kept']) await expect(mine.filter({ has: page.getByText(s, { exact: true }) }), s).toHaveCount(1)
  await shot(page, 'retention-of-one-customer')
})

test('Salesperson performance: a figure leads to its records, and the report exports', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm-people', 'Salesperson Performance'); const a = row(page, 'Aisha Karim'); await expect(a).toBeVisible(); await shot(page, 'salesperson-performance')
  await a.getByRole('button', { name: 'Overdue follow-ups: Aisha Karim' }).click(); await expect(page.locator('h1').first()).toHaveText('Follow-up Effectiveness'); await expect(table(page)).toContainText(`Missed call ${T}`); await expect(table(page)).not.toContainText(`Ring them ${T}`); await shot(page, 'overdue-behind-the-figure')
  await page.getByRole('button', { name: 'Export' }).first().click(); const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: /Excel/ }).first().click()]); expect(file.suggestedFilename()).toMatch(/\.xlsx$/)
})

test('Roles: finance reads them, a salesperson sees only their own, and warehouse and HR do not get them', async ({ page }) => {
  await signIn(page, 'arjun'); await open(page, 'crm-customer-value', 'Customer Lifetime Value'); await expect(table(page)).toContainText('Lifetime gross profit'); await shot(page, 'finance-lifetime-value')
  await salesSees('own'); await signIn(page, 'aisha'); await page.getByTestId('branch-select').first().selectOption('BR-DXB'); await open(page, 'crm-people', 'Salesperson Performance'); await expect(row(page, 'Aisha Karim')).toBeVisible(); const people = await page.getByTestId('rf-person').locator('option').allInnerTexts(); expect(people).toEqual(['All salespeople', 'Aisha Karim', 'No salesperson']); await shot(page, 'salesperson-sees-own')
  await open(page, 'crm-customer-value', 'Customer Lifetime Value'); await expect(page.getByTestId('rv-cost-restricted')).toBeVisible(); await expect(table(page)).not.toContainText('Lifetime gross profit'); await shot(page, 'salesperson-no-cost')
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); await page.goto('/#/reports/crm-people'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible(); await expect(page.locator('main')).toContainText(/cannot open this screen|No access/); if (who === 'yousuf') await shot(page, 'warehouse-no-access') }
})

test('Another branch, Arabic and a phone', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm-leads', 'Lead Conversion'); await page.getByTestId('branch-select').first().selectOption('BR-SHJ'); await expect(table(page)).not.toContainText(`Rima Fitout ${T}`); await shot(page, 'leads-sharjah')
  const lang = (l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
  await page.getByTestId('branch-select').first().selectOption('all'); await lang('ar')
  for (const [id] of [REPORTS[2]!, REPORTS[6]!, REPORTS[10]!]) { await page.goto(`/#/reports/${id}`); await page.reload(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await expect(page.locator('.method')).toBeAttached(); await expect(page.getByTestId('page-info')).toBeVisible(); await shot(page, `arabic-${id}`) }
  await lang('en'); await page.setViewportSize({ width: 390, height: 844 })
  for (const id of ['crm-funnel', 'crm-people']) { await page.goto(`/#/reports/${id}`); await page.reload(); await expect(page.locator('h1').first()).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1); await shot(page, `phone-${id}`) }
})
