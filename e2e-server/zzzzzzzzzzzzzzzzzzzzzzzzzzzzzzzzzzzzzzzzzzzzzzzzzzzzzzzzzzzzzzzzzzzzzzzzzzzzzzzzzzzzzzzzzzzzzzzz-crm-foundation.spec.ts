import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { pickFirst } from './first-party'

/* CRM stage 0: the company's own pipeline stages, sales teams, records by owner and branch, one set of targets, and
   matching typed owner names to users. As the owner, a team leader, two salespeople of different branches, and the
   roles without CRM rights. Screenshots go to CRM_SHOTS when set. */
const PW = 'Profix-e2e-2026', NEW1 = 'harbour lantern 4821', NEW2 = 'quiet tide 7306 anchor', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000)
const SARA = `sara${T}@marwacoast.example`, OMAR = `omar${T}@marwacoast.example`, LEAD = `lead${T}@marwacoast.example`
let n = 0
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(250); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
const get = async <X,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<X>
async function signIn(page: Page, email: string, pw = email.includes(T) ? NEW2 : PW) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(email); await page.getByTestId('login-password').fill(pw); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.keyboard.press('Escape'); await page.goto('/#/' + hash); await expect(page.locator('h1').first()).toBeVisible() }
const owner = 'layla@marwacoast.example'
test.describe.configure({ mode: 'serial' })
let api: APIRequestContext
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' })
  await api.post('/api/auth/login', { data: { email: owner, password: PW } })
  const roles = await (await api.get('/api/roles')).json() as { id: string; name: string; perms: Record<string, string[]> }[]
  const sales = roles.find(r => r.id === 'sales')!
  expect((await api.put('/api/roles/teamlead', { data: { name: 'Sales team leader', perms: sales.perms } })).ok()).toBe(true)
  for (const u of [{ name: `Sara Nabil ${T}`, email: SARA, roleId: 'sales', branches: ['BR-DXB'] }, { name: `Omar Said ${T}`, email: OMAR, roleId: 'sales', branches: ['BR-SHJ'] }, { name: `Huda Team ${T}`, email: LEAD, roleId: 'teamlead', branches: 'all' }]) {
    const r = await api.post('/api/users', { data: { ...u, password: NEW1 } }); expect(r.ok(), await r.text()).toBe(true)
    // they change the starting password when they first sign in
    const c = await playwright.request.newContext({ baseURL: 'http://localhost:4100' })
    await c.post('/api/auth/login', { data: { email: u.email, password: NEW1 } })
    expect((await c.post('/api/auth/change-password', { data: { current: NEW1, next: NEW2 } })).ok()).toBe(true)
    await c.dispose()
  }
})
test.afterAll(async () => { // leave the shared sample as it was: the sales role sees every record of its branches
  const roles = await (await api.get('/api/roles')).json() as { id: string; name: string; description: string; perms: unknown }[]
  const sales = roles.find(r => r.id === 'sales')!
  await api.put('/api/roles/sales', { data: { name: sales.name, description: sales.description ?? '', perms: sales.perms, crmScope: 'all' } })
  await api.dispose()
})

test('owner: names the stages, adds one, and the pipeline follows', async ({ page }) => {
  await signIn(page, owner)
  await go(page, 'crm/settings')
  await expect(page.getByTestId('stage-table')).toBeVisible()
  await shot(page, 'owner-crm-settings-stages')
  await page.getByTestId('stage-name-3').fill('Final terms')
  await page.getByTestId('stage-add').click()
  await page.getByTestId('stage-name-4').fill('Qualified')
  await expect(page.getByTestId('stage-unsaved')).toContainText('two stages called Qualified')
  await expect(page.getByTestId('stage-save')).toBeDisabled()
  await page.getByTestId('stage-name-4').fill('Site visit'); await page.getByTestId('stage-prob-4').fill('35')
  await page.getByTestId('stage-up-4').click(); await page.getByTestId('stage-up-3').click()
  await shot(page, 'owner-crm-settings-new-stage')
  await page.getByTestId('stage-save').click()
  await expect(toast(page)).toContainText('Pipeline stages saved')
  await expect(page.getByTestId('stage-unsaved')).toHaveCount(0)
  await go(page, 'crm/pipeline')
  for (const s of ['Site visit', 'Final terms', 'Won', 'Lost']) await expect(page.locator('.col', { hasText: s }).first()).toBeVisible()
  await shot(page, 'owner-pipeline-own-stages')
})

test('owner: makes a sales team and sets what each role sees', async ({ page }) => {
  await signIn(page, owner)
  await go(page, 'crm/settings')
  await page.getByTestId('crm-tab-teams').click()
  await page.getByTestId('team-add').click()
  await expect(page.getByTestId('team-save')).toBeDisabled()
  await page.getByTestId('team-name').fill(`Dubai Projects ${T}`)
  await page.getByTestId('team-manager').selectOption({ label: `Huda Team ${T}` })
  await page.getByTestId('team-members').getByLabel(`Sara Nabil ${T}`, { exact: true }).check()
  await shot(page, 'owner-new-team')
  await page.getByTestId('team-save').click()
  await expect(page.getByTestId('team-table')).toContainText(`Dubai Projects ${T}`)
  await shot(page, 'owner-teams')
  await go(page, 'settings/users')
  await page.getByRole('tab', { name: /^Sales team leader/ }).click()
  await page.getByTestId('role-crm-scope').selectOption('team'); await page.getByTestId('role-save').click()
  await expect(toast(page)).toContainText('saved')
  await page.locator('.role-tabs').getByRole('tab').filter({ hasNotText: 'leader' }).filter({ hasText: /^Sales/ }).first().click()
  await page.getByTestId('role-crm-scope').selectOption('own')
  await page.getByTestId('role-crm').scrollIntoViewIfNeeded(); await shot(page, 'owner-role-sees-own-records')
  await page.getByTestId('role-save').click()
  await expect(page.getByTestId('role-unsaved')).toHaveCount(0)
})

test('salesperson: a lead, a call, a deal through the stages, an enquiry, all theirs and in their branch', async ({ page }) => {
  await signIn(page, SARA)
  await go(page, 'crm/leads')
  await page.getByTestId('lead-new').first().click()
  await page.getByTestId('lead-name').fill(`Yasir ${T}`); await page.getByTestId('lead-company').fill(`Yasir Contracting ${T}`)
  await page.getByTestId('lead-phone').fill('+971 50 111 2233'); await page.getByTestId('lead-value').fill('45000')
  await expect(page.getByTestId('lead-owner')).toContainText(`Sara Nabil ${T}`)
  await shot(page, 'sales-new-lead-owner-branch')
  await page.getByTestId('lead-save').click()
  await expect(page.locator('.drawer').last()).toContainText('Dubai')
  await shot(page, 'sales-lead')
  await go(page, 'crm/pipeline')
  await page.getByRole('button', { name: /New deal/ }).first().click()
  await page.getByTestId('deal-title').fill(`Villa lighting ${T}`)
  await pickFirst(page, 'deal-customer')
  await page.getByTestId('deal-stage').selectOption({ label: 'Site visit' })
  await page.getByTestId('deal-mode-amount').click(); await page.getByTestId('deal-amount').fill('45000')
  await shot(page, 'sales-new-deal')
  await page.getByTestId('deal-save').click()
  const dr = page.locator('.drawer').last()
  await expect(dr).toContainText('Site visit'); await expect(dr).toContainText('35%')
  await dr.getByRole('button', { name: 'Final terms' }).click()
  await expect(toast(page)).toContainText('moved to Final terms')
  await shot(page, 'sales-deal-final-terms')
  const deals = await get<{ title: string; ownerId: string; branchId: string; stage: string }[]>(page, '/deals')
  expect(deals.find(d => d.title === `Villa lighting ${T}`)).toMatchObject({ branchId: 'BR-DXB', stage: 'Negotiation' })
  expect(new Set(deals.map(d => d.title)).size).toBe(1)
  await go(page, 'sales/enquiries')
  await page.getByTestId('enq-new').first().click()
  await expect(page.getByTestId('enq-owner')).toContainText(`Sara Nabil ${T}`)
  await shot(page, 'sales-new-enquiry')
  await go(page, 'crm/settings')
  await expect(page.getByTestId('stage-table')).toBeVisible()
  await expect(page.getByTestId('stage-add')).toHaveCount(0); await expect(page.getByTestId('crm-set-tabs')).toHaveCount(0)
  await shot(page, 'sales-crm-settings-read-only')
})

test('another salesperson, in another branch, sees none of it; the team leader sees the team', async ({ page }) => {
  await signIn(page, OMAR)
  await go(page, 'crm/leads'); await expect(page.getByTestId('lead-list')).not.toContainText(`Yasir ${T}`)
  await shot(page, 'other-salesperson-leads')
  await go(page, 'crm/pipeline'); await expect(page.locator('body')).not.toContainText(`Villa lighting ${T}`)
  await signIn(page, LEAD)
  await go(page, 'crm/leads'); await expect(page.getByTestId('lead-list')).toContainText(`Yasir ${T}`)
  await shot(page, 'team-leader-leads')
  await go(page, 'crm/pipeline'); await expect(page.locator('body')).toContainText(`Villa lighting ${T}`)
  await shot(page, 'team-leader-pipeline')
})

test('owner: one set of targets, the same in the forecast and in Sales Performance', async ({ page }) => {
  await signIn(page, owner)
  await go(page, 'crm/forecast')
  await page.getByTestId('fc-set-targets').click()
  await page.getByTestId('fc-target-Aisha Karim').fill('80000')
  await shot(page, 'owner-set-targets')
  await page.getByTestId('fc-save').click()
  await expect(page.getByTestId('fc-table')).toContainText('80,000')
  await shot(page, 'owner-forecast')
  const month = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 7)
  const t = await get<{ salesmanId: string; month: string; amount: string }[]>(page, `/salesman-targets?from=${month}&to=${month}`)
  expect(Number(t.find(x => x.salesmanId === 'aisha')!.amount)).toBe(80000)
  await page.getByTestId('fc-copy').click(); await expect(toast(page)).toContainText('copied')
})

test('owner: gives records with a typed owner name to a user', async ({ page }) => {
  const r = await api.post('/api/leads', { data: { name: `Old lead ${T}`, company: `Old Co ${T}`, source: 'Referral', rating: 'Warm', phone: '+971 50 765 4321', owner: `Old Name ${T}`, estValue: 1000 } })
  expect(r.ok(), await r.text()).toBe(true)
  await signIn(page, owner)
  await go(page, 'crm/settings')
  await page.getByTestId('crm-tab-owners').click()
  await page.getByTestId(`match-user-Old Name ${T}`).selectOption({ label: 'Aisha Karim' })
  await shot(page, 'owner-match-owners')
  await page.getByTestId(`match-save-Old Name ${T}`).click()
  await expect(toast(page)).toContainText('now belong')
  await expect(page.getByTestId(`match-user-Old Name ${T}`)).toHaveCount(0)
  await go(page, 'crm/leads'); await expect(page.getByTestId('lead-list')).toContainText('Aisha Karim')
  await shot(page, 'owner-all-leads-with-branch')
})

test('owner: a new lead for another branch, given to a new salesman added from the form', async ({ page }) => {
  await signIn(page, owner)
  await go(page, 'crm/leads')
  await page.getByTestId('lead-new').first().click()
  await page.getByTestId('lead-name').fill(`Noura ${T}`); await page.getByTestId('lead-company').fill(`Noura Trading ${T}`)
  await page.getByTestId('lead-phone').fill('+971 50 444 5566')
  await page.getByTestId('lead-branch').selectOption({ label: 'Sharjah' })
  await page.getByTestId('lead-owner').selectOption('__new__')
  const pop = page.locator('.drawer, .modal').last()
  await pop.getByLabel('Name').first().fill(`Tariq Agent ${T}`)
  await shot(page, 'owner-new-salesman-from-lead')
  await pop.getByRole('button', { name: /^(Save|Add)/ }).first().click()
  // back on the same lead, nothing lost, the new salesman picked
  await expect(page.getByTestId('lead-name')).toHaveValue(`Noura ${T}`)
  await expect(page.getByTestId('lead-owner').locator('option:checked')).toHaveText(`Tariq Agent ${T}`)
  await expect(page.getByTestId('lead-branch').locator('option:checked')).toHaveText('Sharjah')
  await shot(page, 'owner-lead-new-salesman-picked')
  await page.getByTestId('lead-save').click()
  await expect(page.locator('.drawer').last()).toContainText('Sharjah')
  const l = (await get<{ name: string; owner: string; branchId: string }[]>(page, '/leads')).find(x => x.name === `Noura ${T}`)
  expect(l).toMatchObject({ owner: `Tariq Agent ${T}`, branchId: 'BR-SHJ' })
})

test('finance, warehouse and HR: nothing more than before', async ({ page }) => {
  for (const who of ['arjun', 'yousuf', 'mariam']) {
    await signIn(page, `${who}@marwacoast.example`)
    const put = await page.request.put('/api/crm-setup/stages', { data: { stages: [{ key: 'Lead', label: 'X', probability: 1 }] } }); expect(put.status(), who).toBe(403)
    await page.goto('/#/crm/settings'); await page.waitForTimeout(600)
    await expect(page.getByTestId('stage-add')).toHaveCount(0)
    await shot(page, `${who}-crm-settings`)
  }
})
