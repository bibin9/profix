import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 2a: automatic actions of the CRM set in Workflow Studio (a message to the sales manager, a follow-up planned for the
   salesperson, on time and only once), what each person then sees, and lead assignment by rules. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', NEW1 = 'harbour lantern 4821', NEW2 = 'quiet tide 7306 anchor', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 0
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
let api: APIRequestContext, people: { id: string; name: string }[] = [], lead: R = {}, deal: R = {}, quote: R = {}
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<R> }
const put = async (u: string, data: object) => { const r = await api.put(`/api${u}`, { data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<R> }
const who = (name: string) => people.find(p => p.name.startsWith(name))!
const acts = async (id: string) => (await get('/activities') as unknown as R[]).filter(a => a.relId === id)
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  // a branch manager of Dubai leads the sales team
  await post('/users', { email: `omar${T}@marwacoast.example`, name: `Omar Farouk ${T}`, roleId: 'branch_manager', branches: ['BR-DXB'], password: NEW1 })
  const c = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await c.post('/api/auth/login', { data: { email: `omar${T}@marwacoast.example`, password: NEW1 } }); expect((await c.post('/api/auth/change-password', { data: { current: NEW1, next: NEW2 } })).ok()).toBe(true); await c.dispose()
  await get('/process/setup'); people = (await get('/crm-setup')).people
  await post('/crm-setup/teams', { name: `Team ${T}`, managerId: who('Omar Farouk').id, members: [who('Aisha').id], active: true })
})
test.afterAll(async () => {
  await put('/process/templates/pt-crm/draft', { definition: {} }); await post('/process/templates/pt-crm/publish', { note: 'nothing automatic' })
  await put('/lead-routing', { mode: 'manual', owners: [], cityOwners: {}, rules: [] }); await api.dispose()
})

test('Owner: from CRM Settings to the CRM in Workflow Studio; an action opens filled in and says itself in one sentence', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'crm/settings'); await page.getByTestId('crm-auto-open').scrollIntoViewIfNeeded(); await shot(page, 'settings-automatic-actions')
  await page.getByTestId('crm-auto-open').click(); await expect(page.getByTestId('ps-flow-crm')).toHaveAttribute('aria-selected', 'true')
  // the CRM has no approvals of its own, so nothing about them is shown
  for (const id of ['ps-test', 'ps-notify-new', 'ps-rules']) await expect(page.getByTestId(id), id).toHaveCount(0)
  await expect(page.getByTestId('ps-auto-empty')).toBeVisible(); await shot(page, 'studio-crm')
  await page.getByTestId('ps-auto-new').click()
  await expect(page.getByTestId('ps-auto-act-notify')).toBeChecked(); await expect(page.getByTestId('ps-auto-pos-sales_manager')).toBeChecked(); await expect(page.getByTestId('ps-auto-days')).toHaveValue('1')
  await expect(page.getByTestId('ps-auto-says')).toHaveText('New lead, not contacted yet, after 1 day · tell Sales manager')
  await page.getByTestId('ps-auto-now').check(); await page.getByTestId('ps-auto-title').fill(`New lead for your team ${T}`); await shot(page, 'action-tell-sales-manager'); await page.getByTestId('ps-auto-save').click()
})

test('Owner: follow-ups for the salesperson, with the days counted back from a date; then published', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-crm').click()
  const add = async (on: string, f: () => Promise<void>) => { await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption(on); await f(); await page.getByTestId('ps-auto-save').click(); await expect(page.getByTestId('ps-auto-pop')).toHaveCount(0) }
  await add('lead', async () => { await page.getByTestId('ps-auto-now').check(); await page.getByTestId('ps-auto-title').fill(`New lead for your team ${T}`) })
  await add('quote_expiring', async () => {
    await expect(page.getByTestId('ps-auto-now')).toHaveCount(0); await expect(page.getByTestId('ps-auto-act-followup')).toBeChecked()
    await page.getByTestId('ps-auto-days').fill(''); await expect(page.getByTestId('ps-auto-save')).toBeDisabled(); await expect(page.getByTestId('ps-auto-says')).toHaveText('Enter how many days before.')
    await page.getByTestId('ps-auto-days').fill('3'); await expect(page.getByTestId('ps-auto-says')).toHaveText('Quotation about to expire, not ordered yet, 3 days before · plan a follow-up (Phone call) for the salesperson'); await shot(page, 'action-before-a-quotation-expires')
  })
  await add('deal_quiet', async () => { await page.getByTestId('ps-auto-now').check(); await page.getByTestId('ps-auto-kind').selectOption('Visit'); await page.getByTestId('ps-auto-due').fill('2'); await expect(page.getByTestId('ps-auto-says')).toHaveText('Open deal with no follow-up planned, at once · plan a follow-up (Visit) for the salesperson · due in 2 days') })
  await expect(page.getByTestId('ps-auto-list').locator('li')).toHaveCount(3); await shot(page, 'three-actions')
  await page.getByTestId('ps-save').click(); await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('CRM follow-ups'); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-state')).toContainText('Version'); await expect(page.getByTestId('ps-state')).not.toContainText('not published')
})

test('it happens by itself, once: the manager is told, the salesperson has a visit to a deal and a call about a quotation', async ({ page }) => {
  lead = await post('/leads', { name: `Hana ${T}`, company: `Palm Fitout ${T}`, email: `hana${T}@palm.example`, source: 'Website', city: 'Dubai', estValue: 8000, ownerId: who('Aisha').id, branchId: 'BR-DXB' })
  deal = await post('/deals', { title: `Lobby lights ${T}`, customerId: 'c5', expectedClose: day(30), amount: '9000', ownerId: who('Aisha').id, branchId: 'BR-DXB' })
  quote = await post('/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', validDays: 2, lines: [{ sku: 'MCB-32', qty: 2, unitPrice: '60' }] })
  await expect.poll(async () => (await acts(deal.id)).length, { timeout: 40_000, intervals: [1000] }).toBe(1)
  await expect.poll(async () => (await acts('c5')).filter(a => a.subject.includes(quote.docNo)).length, { timeout: 40_000, intervals: [1000] }).toBe(1)
  await page.waitForTimeout(16_000); expect((await acts(deal.id)).length, 'only once').toBe(1)
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-crm').click(); await page.getByTestId('ps-auto-log').click()
  await expect(page.getByTestId(`ps-auto-run-${deal.docNo}`)).toContainText('Visit'); await expect(page.getByTestId(`ps-auto-run-${lead.no}`)).toContainText('Omar Farouk'); await shot(page, 'what-profixs-did')
})

test('the salesperson finds the visit in My Work, says it is from PROfixs, and does it', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/my-work'); const [a] = await acts(deal.id)
  await expect(page.getByText('Follow up the deal').first()).toBeVisible(); expect(a.notes).toContain('Planned by PROfixs'); await shot(page, 'aisha-my-work')
  await page.getByTestId('notif-btn').click(); await expect(page.getByText('Visit: Follow up the deal').first()).toBeVisible(); await shot(page, 'aisha-bell')
  await go(page, 'crm/pipeline'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'deal', id: deal.id }))}#/crm/pipeline`); await expect(page.getByText('Follow up the deal').first()).toBeVisible(); await shot(page, 'deal-with-the-visit')
})

test('the sales manager opens the lead from the bell', async ({ page }) => {
  await signIn(page, `omar${T}`, NEW2); await page.getByTestId('notif-btn').click(); await shot(page, 'manager-bell')
  await page.getByText(`New lead for your team ${T}`).first().click(); await expect(page.getByText(`Palm Fitout ${T}`).first()).toBeVisible(); await shot(page, 'manager-opens-the-lead')
})

test('Owner: assignment rules by source, city and value; a new lead says which rule gave it out', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'crm/lead-rules'); await page.getByTestId('lr-rule-add').click()
  await expect(page.getByTestId('lr-rule-ok')).toBeDisabled(); await page.getByTestId('lr-rule-name').fill('Large projects'); await expect(page.getByTestId('lr-rule-says')).toHaveText('Choose at least one condition.')
  await page.getByTestId('lr-rule-value').fill('100000'); await page.getByTestId('lr-rule-to-Layla Haddad').or(page.locator('[data-testid^="lr-rule-to-Layla"]')).first().check(); await page.getByTestId('lr-rule-ok').click()
  await page.getByTestId('lr-rule-add').click(); await page.getByTestId('lr-rule-name').fill('Exhibition, Sharjah'); await page.getByTestId('lr-rule-cities').fill('Sharjah, Ajman'); await page.getByTestId('lr-rule-src-Exhibition').check(); await page.getByTestId('lr-rule-to-Aisha Karim').check()
  await expect(page.getByTestId('lr-rule-says')).toHaveText('Source: Exhibition · City: Sharjah, Ajman · goes to Aisha Karim'); await shot(page, 'assignment-rule'); await page.getByTestId('lr-rule-ok').click()
  await page.getByTestId('lr-save').click(); await expect(page.locator('.toast').last()).toContainText('rules saved'); await page.reload(); await expect(page.getByTestId('lr-rules').locator('li')).toHaveCount(2); await shot(page, 'assignment-rules')
  await go(page, 'crm/leads'); await page.getByTestId('lead-new').click(); await page.getByTestId('lead-name').fill(`Omar ${T}`); await page.getByTestId('lead-company').fill(`Ajman Signs ${T}`); await page.getByTestId('lead-email').fill(`omar${T}@signs.example`)
  await page.getByLabel('City / emirate').fill('Ajman'); await page.getByTestId('lead-source').selectOption('Exhibition'); await page.getByTestId('lead-save').click()
  await expect.poll(async () => (await get('/leads') as unknown as R[]).find(l => l.name === `Omar ${T}`)?.assignedBy).toBe('rule “Exhibition, Sharjah”')
  await expect(page.getByText('rule “Exhibition, Sharjah”').first()).toBeVisible(); await shot(page, 'lead-given-out-by-a-rule')
})

test('Finance and Warehouse: nobody but an administrator changes it; Arabic and a phone', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'settings/process').catch(() => undefined); if (await page.getByTestId('ps-flow-crm').count()) { await page.getByTestId('ps-flow-crm').click(); await expect(page.getByTestId('ps-auto-new')).toHaveCount(0) }
  await signIn(page, 'aisha'); await go(page, 'crm/settings'); await expect(page.getByTestId('crm-auto-open')).toHaveCount(0)
  await signIn(page, 'layla'); await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await go(page, 'settings/process'); await page.getByTestId('ps-flow-crm').click(); await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('customer_quiet'); await expect(page.getByTestId('ps-auto-says')).toContainText('مندوب المبيعات'); await shot(page, 'arabic-action')
  await page.setViewportSize({ width: 390, height: 844 }); await go(page, 'crm/lead-rules'); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); await shot(page, 'phone-assignment-rules')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'en'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
})
