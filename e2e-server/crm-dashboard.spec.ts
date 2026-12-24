import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 2d: the dashboard on CRM Home. Records are made here for one salesperson, then every filter, figure, chart link and view is
   checked against them. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 80
const shot = async (page: Page, name: string, full = false) => { n++; if (DIR) { await page.waitForTimeout(800); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png`, fullPage: full }) } }
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const home = async (page: Page, branch?: string) => { await page.goto('/#/crm/home'); await page.reload(); if (branch) await page.getByTestId('branch-select').first().selectOption(branch); await expect(page.getByTestId('crm-dash')).toBeVisible()
  // it starts light (24 Dec); these tests look at all of it
  if (await page.getByTestId('ws-more').getAttribute('aria-expanded') === 'false') await page.getByTestId('ws-more').click()
  const wide = page.getByTestId('cd-more-filters'); if (await wide.count()) await wide.click() }
const card = (page: Page, label: string) => page.getByTestId(`ws-card-${label}`)
const value = (page: Page, label: string) => card(page, label).locator('.ws-card-value')
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 1000 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
let api: APIRequestContext, cust: R = {}, aisha = ''
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const salesSees = async (crmScope: 'all' | 'own') => { const s = (await get('/roles') as unknown as R[]).find(x => x.id === 'sales')!; const x = await api.put('/api/roles/sales', { data: { name: s.name, description: s.description ?? '', perms: s.perms, crmScope } }); expect(x.ok(), await x.text()).toBeTruthy() }

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  aisha = (await get('/crm-setup')).people.find((p: R) => p.name.startsWith('Aisha')).id
  cust = await post('/customers', { name: `Dash Interiors ${T}`, contact: 'Huda Karam', phone: `0504${T}0`, email: `dash${T}@int.example`, city: 'Al Ain', category: 'Contractor', slab: 'A', creditDays: 30, salesmanId: aisha })
  const own = { ownerId: aisha, branchId: 'BR-DXB' }
  // sold this month and in each of the two before it; two of one item, one of another
  const mid = (k: number) => { const d = new Date(`${day(0).slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 10) }
  for (const [date, sku, qty] of [[day(0), 'LED-18', 2], [mid(1), 'LED-18', 1], [mid(2), 'MCB-32', 1]] as const) await post('/sales-invoices', { date, customerId: cust.id, wh: 'WH-DXB-MAIN', salesmanId: aisha, lines: [{ sku, qty, unitPrice: '100' }] })
  const open = await post('/deals', { title: `Dash showroom ${T}`, customerId: cust.id, expectedClose: day(0), amount: '8000', ...own })
  const won = await post('/deals', { title: `Dash office ${T}`, customerId: cust.id, expectedClose: day(3), amount: '3000', ...own }); await post(`/deals/${won.id}/stage`, { stage: 'Won' })
  const lost = await post('/deals', { title: `Dash villa ${T}`, customerId: cust.id, expectedClose: day(3), amount: '2000', ...own }); await post(`/deals/${lost.id}/stage`, { stage: 'Lost', reason: 'Price too high' })
  await post('/leads', { name: `Noor ${T}`, company: `Noor Cafe ${T}`, email: `noor${T}@cafe.example`, source: 'Referral', city: 'Al Ain', estValue: 700, ...own })
  const a = (subject: string, due: string) => post('/activities', { type: 'Call', subject: `${subject} ${T}`, due, priority: 'Normal', related: { kind: 'deal', id: open.id }, ownerId: aisha })
  await a('Late call', day(-40)); await a('Call today', day(0)); await a('Call soon', day(4))
})
test.afterAll(async () => { await salesSees('all'); await api.dispose() })

test('Owner: every filter narrows every figure, and each figure opens the records it counts', async ({ page }) => {
  await signIn(page, 'layla'); await home(page, 'all'); await expect(page.getByTestId('cd-people')).toContainText('Aisha Karim'); await shot(page, 'dashboard-owner', true)
  await page.getByTestId('cd-customer').selectOption({ label: `Dash Interiors ${T}` })
  await expect(value(page, 'Open pipeline')).toHaveText('AED 8,000'); await expect(value(page, 'Sales')).toHaveText('AED 200'); await expect(card(page, 'Sales')).toContainText('+100%'); await expect(value(page, 'Follow-ups overdue')).toHaveText('1'); await expect(value(page, 'Closing this month')).toHaveText('1')
  await expect(value(page, 'Target achieved')).toHaveText('—'); await expect(value(page, 'Customer retention')).toHaveText('100.0%'); await shot(page, 'dashboard-one-customer', true)
  // a product: only its own lines
  await page.getByTestId('cd-sku').selectOption('MCB-32'); await expect(value(page, 'Sales')).toHaveText('AED 0'); await page.getByTestId('cd-sku').selectOption('LED-18'); await expect(value(page, 'Sales')).toHaveText('AED 200'); await page.getByTestId('cd-sku').selectOption('all')
  // the invoices behind the sales, and one of them opened
  await card(page, 'Sales').click(); const pop = page.getByTestId('cd-behind'); await expect(pop.locator('tbody tr', { hasText: `Dash Interiors ${T}` })).toHaveCount(1); await shot(page, 'invoices-behind-sales'); await pop.locator('tbody tr').first().click(); await expect(page.getByRole('dialog')).toContainText(`Dash Interiors ${T}`)
  await home(page); await expect(page.getByTestId('cd-customer')).not.toHaveValue('all') // the choice stays after a reload
  // the overdue call is older than any usual period and still found
  await card(page, 'Follow-ups overdue').click(); await expect(page.locator('h1').first()).toHaveText('Follow-up Effectiveness'); await expect(page.locator('[data-report] tbody tr', { hasText: `Late call ${T}` })).toHaveCount(1); await expect(page.locator('[data-report]')).not.toContainText(`Call soon ${T}`); await shot(page, 'overdue-opened-from-dashboard')
  await home(page); await card(page, 'Open pipeline').click(); await expect(page.locator('h1').first()).toHaveText('Open Deals Ageing'); await expect(page.locator('[data-report] tbody tr', { hasText: `Dash showroom ${T}` })).toHaveCount(1); await expect(page.locator('.chips')).toContainText(`Dash Interiors ${T}`)
  // the territory, then back to everything
  await home(page); await page.getByTestId('cd-clear').click(); await expect(page.getByTestId('cd-clear')).toHaveCount(0); await page.getByTestId('cd-city').selectOption('Al Ain'); await expect(card(page, 'Lead conversion')).toContainText('0 of 1 new leads'); await card(page, 'Lead conversion').click()
  await expect(page.locator('[data-report]')).toContainText(`Noor Cafe ${T}`); await expect(page.locator('.chips')).toContainText('Territory: Al Ain'); await shot(page, 'leads-of-one-territory')
})

test('CRM Home starts light: four figures, two charts and the people; Show more brings the rest and is remembered', async ({ page }) => {
  await signIn(page, 'layla')
  const light = async () => { await expect(page.locator('.crm-dash .ws-card')).toHaveCount(4); await expect(page.locator('.chart-card')).toHaveCount(2); await expect(page.locator('.ws-linkcard')).toHaveCount(1); await expect(page.getByTestId('cd-customer')).toHaveCount(0) }
  await page.goto('/#/crm/home'); await page.reload(); if (await page.getByTestId('ws-more').getAttribute('aria-expanded') === 'true') await page.getByTestId('ws-more').click()
  await light(); await shot(page, 'home-light', true)
  // the deals by stage stand beside the sales, and the filters open when they are needed
  await expect(page.getByTestId('ws-pie-crm')).toBeVisible(); await page.getByTestId('cd-more-filters').click(); await page.getByTestId('cd-customer').selectOption({ label: `Dash Interiors ${T}` }); await expect(page.getByTestId('cd-more-filters')).toHaveCount(0); await expect(value(page, 'Sales')).toHaveText('AED 200')
  await page.reload(); await expect(page.getByTestId('cd-customer')).not.toHaveValue('all') // a filter that is set is never hidden
  await page.getByTestId('cd-clear').click(); await page.getByTestId('ws-more').click(); await expect(page.locator('.crm-dash .ws-card')).toHaveCount(8); await expect(page.locator('.chart-card')).toHaveCount(6); await expect(page.locator('.ws-linkcard')).toHaveCount(3)
  await page.reload(); await expect(page.locator('.crm-dash .ws-card')).toHaveCount(8); await page.getByTestId('ws-more').click(); await light()
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); await light(); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1); await shot(page, 'home-light-phone', true)
  await signIn(page, 'aisha'); await page.goto('/#/crm/home'); await expect(card(page, 'Follow-ups overdue')).toBeVisible(); await expect(page.getByTestId('cd-next')).toBeVisible(); await shot(page, 'home-light-salesperson-phone', true)
})

test('Periods compare with the same days before, and a custom range takes any days', async ({ page }) => {
  await signIn(page, 'layla'); await home(page, 'all'); await page.getByTestId('cd-customer').selectOption({ label: `Dash Interiors ${T}` })
  await page.getByTestId('cd-period').selectOption('Last month'); await expect(value(page, 'Sales')).toHaveText('AED 100'); await expect(card(page, 'Sales')).toContainText('0%')
  await page.getByTestId('cd-period').selectOption('Custom'); await page.getByTestId('cd-from').fill(day(-1)); await page.getByTestId('cd-to').fill(day(0)); await expect(value(page, 'Sales')).toHaveText('AED 200'); await expect(page.getByTestId('cd-range')).toContainText('compared with'); await shot(page, 'custom-days')
  // another branch has none of it
  await page.getByTestId('branch-select').first().selectOption('BR-SHJ'); await expect(value(page, 'Sales')).toHaveText('AED 0'); await expect(value(page, 'Open pipeline')).toHaveText('AED 0'); await shot(page, 'sharjah-has-none')
  await page.getByTestId('branch-select').first().selectOption('all'); await page.getByTestId('cd-clear').click()
})

test('Choose figures: my own choice is kept, and the usual ones come back', async ({ page }) => {
  await signIn(page, 'layla'); await home(page, 'all'); await page.getByTestId('cd-choose').click()
  await page.getByTestId('cd-tick-wonValue').check(); await page.getByTestId('cd-tick-winRate').check(); await page.getByTestId('cd-tick-target').uncheck(); await shot(page, 'choose-figures'); await page.getByTestId('cd-choose-save').click()
  await expect(card(page, 'Value won')).toBeVisible(); await expect(card(page, 'Target achieved')).toHaveCount(0); await home(page); await expect(card(page, 'Value won')).toBeVisible(); await page.getByTestId('cd-customer').selectOption({ label: `Dash Interiors ${T}` }); await expect(value(page, 'Deals won of those decided')).toHaveText('50.0%')
  await card(page, 'Value won').click(); await expect(page.getByTestId('cd-behind')).toContainText(`Dash office ${T}`); await shot(page, 'deals-behind-value-won'); await page.getByTestId('cd-behind').getByRole('button', { name: 'Close', exact: true }).last().click()
  await page.getByTestId('cd-clear').click(); await page.getByTestId('cd-choose').click(); await page.getByTestId('cd-choose-usual').click(); await page.getByTestId('cd-choose-save').click(); await expect(card(page, 'Target achieved')).toBeVisible(); await expect(card(page, 'Value won')).toHaveCount(0)
})

test('Charts lead to their reports', async ({ page }) => {
  await signIn(page, 'layla'); await home(page, 'all')
  for (const [box, title] of [['cd-sources', 'Lead Source Effectiveness'], ['cd-ageing', 'Open Deals Ageing'], ['cd-retention', 'Customer Retention'], ['cd-people', 'Salesperson Performance']] as const) { await home(page); await page.getByTestId(box).getByRole('button', { name: /^Open report/ }).click(); await expect(page.locator('h1').first()).toHaveText(title) }
})

test('Salesperson: opens on their own figures and next follow-ups; limited to their own records they see nobody else', async ({ page }) => {
  await signIn(page, 'aisha'); await home(page, 'BR-DXB'); await expect(page.getByTestId('cd-person')).toHaveValue('Aisha Karim'); await expect(page.getByTestId('cd-people')).toHaveCount(0)
  await expect(page.getByTestId('cd-next')).toContainText(`Late call ${T}`); await expect(page.getByTestId('cd-next')).toContainText('Overdue'); await expect(page.getByTestId('cd-next')).toContainText(`Call today ${T}`); await shot(page, 'dashboard-salesperson', true)
  await page.getByTestId('cd-next').locator('tbody tr', { hasText: `Call today ${T}` }).click(); await expect(page.getByRole('dialog')).toContainText(`Dash showroom ${T}`); await shot(page, 'follow-up-opened')
  await salesSees('own'); await signIn(page, 'aisha'); await home(page, 'BR-DXB'); expect(await page.getByTestId('cd-person').locator('option').allInnerTexts()).toEqual(['All salespeople', 'Aisha Karim']); await salesSees('all')
})

test('Finance reads it without making anything; warehouse and HR have no CRM', async ({ page }) => {
  await signIn(page, 'arjun'); await home(page); await expect(card(page, 'Open pipeline')).toBeEnabled(); await expect(page.getByTestId('ws-new-Lead')).toHaveCount(0); await shot(page, 'dashboard-finance')
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); await page.goto('/#/crm/home'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible(); await expect(page.getByTestId('crm-dash')).toHaveCount(0) }
})

test('Arabic and a phone', async ({ page }) => {
  await signIn(page, 'layla'); await home(page, 'all')
  const lang = (l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
  await lang('ar'); await home(page); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await shot(page, 'dashboard-arabic', true)
  await lang('en'); await page.setViewportSize({ width: 390, height: 844 }); await home(page); expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1); await shot(page, 'dashboard-phone', true)
})
