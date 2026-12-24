import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 2b: targets for a person, a team, a branch and the company, the forecast by team and branch, and commissions on sales or
   profit that the sales manager agrees before Finance approves them. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', NEW1 = 'harbour lantern 4821', NEW2 = 'quiet tide 7306 anchor', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 20
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(350); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string, pw = PW) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(pw); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.reload(); await expect(page.locator('h1').first()).toBeVisible() }
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 1000 } })
test.describe.configure({ mode: 'serial', timeout: 100_000 })
let api: APIRequestContext, people: { id: string; name: string }[] = [], inv: R = {}, old: R = {}
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<R> }
const put = async (u: string, data: object) => { const r = await api.put(`/api${u}`, { data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<R> }
const who = (name: string) => people.find(p => p.name.startsWith(name))!
const save = async (page: Page) => { await page.getByTestId('goal-save').click(); await expect(page.getByTestId('goal-form')).toHaveCount(0) }
const row = (page: Page, text: string) => page.getByTestId('goal-table').locator('tr', { hasText: text }).first()
const LAST = (() => { const d = new Date(`${day(0).slice(0, 7)}-01T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 7) })()
const NEXT_MONTH = (() => { const d = new Date(`${day(0).slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) })()
const sellLastMonth = (qty: number) => post('/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', date: `${LAST}-15`, salesmanId: who('Salem').id, lines: [{ sku: 'LED-12', qty, unitPrice: '50' }] })
const openCommissions = async (page: Page) => { await go(page, 'sales/commissions'); await page.getByTestId('com-month').selectOption(LAST) }
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  const sales = (await get('/roles') as unknown as R[]).find(r => r.id === 'sales')!
  await put('/roles/sales_lead', { name: 'Sales Manager', perms: { ...sales.perms, sales: ['view', 'create', 'post'], crm: ['view', 'create', 'post', 'export'] } })
  await post('/users', { email: `rana${T}@marwacoast.example`, name: `Rana Aziz ${T}`, roleId: 'sales_lead', branches: ['BR-DXB', 'BR-SHJ'], password: NEW1 })
  const c = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await c.post('/api/auth/login', { data: { email: `rana${T}@marwacoast.example`, password: NEW1 } }); expect((await c.post('/api/auth/change-password', { data: { current: NEW1, next: NEW2 } })).ok()).toBe(true); await c.dispose()
  // Salem sells: a salesperson of this test's own, and last month for the commissions, so that the figures of the other tests stay as they are
  await post('/users', { email: `salem${T}@marwacoast.example`, name: `Salem Noor ${T}`, roleId: 'sales', branches: ['BR-DXB'], password: NEW1 })
  people = (await get('/crm-setup')).people
  await post('/crm-setup/teams', { name: `Projects ${T}`, managerId: who('Rana').id, members: [who('Aisha').id, who('Salem').id], active: true })
  await post('/deals', { title: `Villa lights ${T}`, customerId: 'c5', expectedClose: day(0), amount: '30000', ownerId: who('Aisha').id, branchId: 'BR-DXB' })
  await put(`/salesmen/${who('Salem').id}`, { code: `S${T}`, branchId: 'BR-DXB' })
  inv = await post('/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', salesmanId: who('Salem').id, deliver: true, lines: [{ sku: 'LED-12', qty: 7, unitPrice: '50' }] })
  old = await sellLastMonth(7)
})
test.afterAll(async () => { await put('/commission-plans', { agreeFirst: false }); await api.dispose() })

test('Sales manager: the forecast by team and by branch; targets for a salesperson, a team and a branch', async ({ page }) => {
  // Aisha is in the team: her open deals from other tests of the same run count too
  const teamOpen = (await get('/deals') as unknown as R[]).filter(x => [who('Rana').id, who('Aisha').id, who('Salem').id].includes(x.ownerId) && x.stage !== 'Won' && x.stage !== 'Lost' && x.expectedClose < NEXT_MONTH).reduce((n, x) => n + (x.lines?.length ? x.lines.reduce((m: number, l: R) => m + Number(l.qty) * Number(l.price), 0) : Number(x.amount ?? 0)), 0)
  await signIn(page, `rana${T}`, NEW2); await go(page, 'crm/forecast')
  await page.getByTestId('fc-by-team').click(); await expect(page.getByTestId('fc-table')).toContainText(`Projects ${T}`); await expect(page.getByTestId('fc-table').locator('tr', { hasText: `Projects ${T}` })).toContainText(teamOpen.toLocaleString('en-US')); await shot(page, 'forecast-by-team')
  await page.getByTestId('fc-by-branch').click(); await expect(page.getByTestId('fc-table')).toContainText('Dubai'); await shot(page, 'forecast-by-branch'); await page.getByTestId('fc-by-owner').click()
  await expect(page.getByTestId('goal-table')).toContainText('New target sets the first one')
  await page.getByTestId('goal-new').click()
  // a person's month of sales has its own place, so it is not offered twice
  await expect(page.getByTestId('goal-month-note')).toBeVisible(); await expect(page.getByTestId('goal-period').locator('option')).toHaveText(['Quarter', 'Year'])
  await expect(page.getByTestId('goal-save')).toBeDisabled(); await expect(page.getByTestId('goal-scope').locator('option', { hasText: 'whole company' })).toHaveCount(0)
  await page.getByTestId('goal-who').selectOption({ label: `Salem Noor ${T}` }); await page.getByTestId('goal-metric').selectOption('quantity'); await page.getByTestId('goal-products').selectOption('item'); await page.getByTestId('goal-item').selectOption('LED-12'); await page.getByTestId('goal-period').selectOption('month'); await page.getByTestId('goal-amount').fill('20'); await shot(page, 'new-target'); await save(page)
  await page.getByTestId('goal-new').click(); await page.getByTestId('goal-scope').selectOption('team'); await page.getByTestId('goal-who').selectOption({ label: `Projects ${T}` }); await page.getByTestId('goal-amount').fill('300'); await save(page)
  await page.getByTestId('goal-new').click(); await page.getByTestId('goal-scope').selectOption('branch'); await page.getByTestId('goal-who').selectOption({ label: 'Sharjah' }); await page.getByTestId('goal-metric').selectOption('new_customers'); await page.getByTestId('goal-period').selectOption('year'); await page.getByTestId('goal-amount').fill('12'); await save(page)
  await expect(row(page, `Projects ${T}`)).toContainText('Achieved'); await expect(row(page, `Salem Noor ${T}`)).toContainText('Quantity of products'); await page.getByTestId('goal-table').scrollIntoViewIfNeeded(); await shot(page, 'targets-and-what-is-achieved')
  await row(page, `Projects ${T}`).click(); await expect(page.getByTestId('goal-lines')).toContainText(inv.docNo); await expect(page.getByTestId('goal-lines')).toContainText('350'); await page.getByTestId('goal-lines').scrollIntoViewIfNeeded(); await shot(page, 'documents-behind-a-target')
  await page.getByTestId('goal-new').click(); await page.getByTestId('goal-scope').selectOption('team'); await page.getByTestId('goal-who').selectOption({ label: `Projects ${T}` }); await page.getByTestId('goal-amount').fill('9'); await page.getByTestId('goal-save').click(); await expect(page.locator('.toast').last()).toContainText('already a target for the same period'); await page.keyboard.press('Escape')
})

test('Owner sets one for the company and removes it; Aisha sees her own and her team\'s, and changes nothing', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'crm/forecast'); await page.getByTestId('goal-new').click(); await page.getByTestId('goal-scope').selectOption('company'); await expect(page.getByTestId('goal-who')).toHaveCount(0); await page.getByTestId('goal-period').selectOption('year'); await page.getByTestId('goal-amount').fill('1000000'); await save(page)
  await expect(row(page, 'The whole company')).toContainText('1,000,000'); await shot(page, 'owner-company-target')
  await signIn(page, 'aisha'); await go(page, 'crm/forecast'); await expect(row(page, `Projects ${T}`)).toBeVisible(); await expect(page.getByTestId('goal-table')).not.toContainText('The whole company'); await expect(page.getByTestId('goal-table')).not.toContainText('Sharjah'); await expect(page.getByTestId('goal-new')).toHaveCount(0); await shot(page, 'aisha-sees-hers')
  await signIn(page, 'layla'); await go(page, 'crm/forecast'); await row(page, 'The whole company').hover(); await row(page, 'The whole company').getByRole('button', { name: 'Remove' }).click(); await page.getByTestId('goal-remove-ok').click(); await expect(page.getByTestId('goal-table')).not.toContainText('The whole company')
})

test('Finance: a plan on profit with an amount for each new customer, and the sales manager agrees first', async ({ page }) => {
  await signIn(page, 'arjun'); await openCommissions(page)
  const aisha = page.getByTestId(`com-edit-${who('Salem').id}`); if (await aisha.count()) await aisha.click(); else { await page.getByTestId('com-plan-new').click(); await page.getByTestId('com-plan-user').selectOption({ label: `Salem Noor ${T}` }) }
  await page.getByTestId('com-rate').fill('10'); await page.getByTestId('com-basis').selectOption('revenue'); await page.getByTestId('com-new-customer').fill('100'); await shot(page, 'commission-plan'); await page.getByTestId('com-plan-save').click()
  await expect(page.getByTestId('com-plans')).toContainText('Sales invoiced'); await expect(page.getByTestId('com-table')).toContainText('on sales invoiced'); await expect(page.getByTestId('com-approve')).toBeVisible()
  await page.getByTestId('com-agree-first').click(); await expect(page.getByText('Waiting for the sales manager')).toBeVisible(); await expect(page.getByTestId('com-approve')).toHaveCount(0); await expect(page.getByTestId('com-agree')).toHaveCount(0); await shot(page, 'finance-waits-for-the-sales-manager')
  await signIn(page, `rana${T}`, NEW2); await openCommissions(page); await page.getByTestId(`com-open-${who('Salem').id}`).click(); await expect(page.getByTestId('com-detail')).toContainText(old.docNo); await page.getByTestId('com-agree').click(); await page.getByTestId('com-agree-note').fill('Checked with Aisha'); await shot(page, 'sales-manager-agrees'); await page.getByTestId('com-agree-ok').click()
  await expect(page.getByTestId('com-agreed')).toContainText('Checked with Aisha'); await expect(page.getByTestId('com-agree')).toHaveCount(0)
  await sellLastMonth(1)
  await signIn(page, 'arjun'); await openCommissions(page); await expect(page.getByTestId('com-agreed')).toContainText('agreed again'); await expect(page.getByTestId('com-approve')).toHaveCount(0); await shot(page, 'figures-changed')
  await signIn(page, `rana${T}`, NEW2); await openCommissions(page); await page.getByTestId('com-agree').click(); await page.getByTestId('com-agree-ok').click(); await expect(page.getByTestId('com-agree')).toHaveCount(0)
  await signIn(page, 'arjun'); await openCommissions(page); await page.getByTestId('com-approve').click(); await expect(page.getByTestId('com-status')).toContainText('COM-'); await expect(page.getByTestId('com-approve')).toHaveCount(0); await shot(page, 'commission-approved')
})

test('Arabic, and on a phone', async ({ page }) => {
  await signIn(page, 'layla'); const lang = (l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
  await lang('ar'); await go(page, 'crm/forecast'); await expect(page.getByTestId('goal-table')).toContainText('كمية المنتجات'); await page.getByTestId('goal-table').scrollIntoViewIfNeeded(); await shot(page, 'arabic-targets')
  await page.getByTestId('goal-new').click(); await shot(page, 'arabic-new-target'); await page.keyboard.press('Escape'); await lang('en')
  await page.setViewportSize({ width: 390, height: 844 }); await go(page, 'crm/forecast'); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); await page.getByTestId('goal-new').scrollIntoViewIfNeeded(); await shot(page, 'phone-targets'); await page.getByTestId('goal-new').click(); await shot(page, 'phone-new-target')
})
