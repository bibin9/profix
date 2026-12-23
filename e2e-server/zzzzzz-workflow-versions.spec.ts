import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, comparing two versions (23 Dec): Versions, then Compare. What is different, before and after, between any two
   versions, the draft and what is on the screen. The Owner and those who may only look can compare; it changes nothing. */
const PW = 'Profix-e2e-2026', OWN_PW = 'Copper-meadow-2041'
/** Users this file makes: a branch manager, and an auditor whose role may only look at Settings. */
const MADE: Record<string, string> = { omar: 'omar.wf@marwacoast.example', salma: 'salma.wf@marwacoast.example' }
const mail = (who: string) => MADE[who] ?? `${who}@marwacoast.example`, pw = (who: string) => MADE[who] ? OWN_PW : PW
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Doc { id: string; docNo: string; approval?: { status: string; message: string; rule: string; sides?: { who: string; done: boolean }[] }; actions: string[] }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(mail(who)); await page.getByTestId('login-password').fill(pw(who)); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: pw(who) } })).status()).toBe(200) }
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publishApi = async (page: Page, definition: object, tpl = 'pt-sales', note = 'test setup') => { await page.request.get('/api/process/setup'); await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: note }) }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
const rule = (id: string, name: string, amountFrom: number, roles = ['finance'], extra: object = {}) => ({ id, name, gate: 'sales_order.confirm', active: true, conditions: { amountFrom }, levels: [{ name: '', need: 'any', roles, users: [] }], ...extra })
const OLD = { steps: { quotation: 'mandatory' }, approvals: [rule('r1', 'Large orders', 5000), rule('r2', 'Very large orders', 50000, ['owner'])] }
const NEW = { approvals: [rule('r1', 'Large orders', 10000), rule('r3', 'Small orders', 100, ['branch_manager'])], rules: { creditLimit: 'approval', saleOrder: ['invoice_first'] }, notifications: [{ event: 'invoice.posted', maker: true, approvers: false, roles: ['finance'], users: [], channels: ['inapp'] }] }
const open = async (page: Page) => { await page.setViewportSize({ width: 1280, height: 1500 }); await page.goto('/#/settings/process'); await page.reload(); await expect(page.getByTestId('ps-versions')).toBeVisible({ timeout: 20_000 }) }
const no = async (page: Page, note: string, tpl = 'pt-sales') => ((await (await page.request.get('/api/process/setup')).json()) as { templates: { id: string; versions: { id: string; versionNo: number; note: string; status: string }[] }[] }).templates.find(t => t.id === tpl)!.versions.find(v => v.note === note)!
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await as(page, 'layla')
  await call(page, '/roles/setup_auditor', { name: 'Setup Auditor', perms: { settings: ['view'], sales: ['view'] } }, 'put')
  if (!((await (await page.request.get('/api/users')).json()) as { email: string }[]).some(u => u.email === mail('salma'))) {
    await call(page, '/users', { email: mail('salma'), name: 'Salma Idris', roleId: 'setup_auditor', branches: ['BR-DXB'], password: 'Temp-pass-2026' })
    await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: mail('salma'), password: 'Temp-pass-2026' } })).status()).toBe(200)
    await call(page, '/auth/change-password', { current: 'Temp-pass-2026', next: OWN_PW }); await as(page, 'layla')
  }
  await publishApi(page, OLD, 'pt-sales', 'cmp old'); await publishApi(page, NEW, 'pt-sales', 'cmp new'); await page.close()
})
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); await publishApi(page, {}); await page.close() })

test('the Owner compares an earlier version with the live one: every difference, before and after; other versions can be chosen', async ({ page }) => {
  await signIn(page, 'layla'); await open(page); const old = await no(page, 'cmp old'), live = await no(page, 'cmp new')
  await page.getByTestId('ps-versions').click(); await shot(page, '2g-01-versions'); await page.getByTestId(`ps-compare-${old.versionNo}`).click()
  await expect(page.getByTestId('ps-cmp-from')).toHaveValue(old.id); await expect(page.getByTestId('ps-cmp-to')).toHaveValue(live.id)
  await expect(page.getByTestId('ps-cmp-steps')).toContainText('Quotation'); await expect(page.getByTestId('ps-cmp-steps')).toContainText('Mandatory'); const ap = page.getByTestId('ps-cmp-approvals')
  await expect(ap.locator('.ps-cmp-removed')).toContainText('Very large orders'); await expect(ap.locator('.ps-cmp-added')).toContainText('Small orders'); await expect(ap.locator('.ps-cmp-changed')).toContainText('AED 5,000'); await expect(ap.locator('.ps-cmp-changed')).toContainText('AED 10,000')
  await expect(page.getByTestId('ps-cmp-rules')).toContainText('send for approval'); await expect(page.getByTestId('ps-cmp-rules')).toContainText('Order of sales documents'); await expect(page.getByTestId('ps-cmp-notifications')).toBeVisible(); await shot(page, '2g-02-old-and-live')
  const n = await page.getByTestId('ps-cmp-count').innerText()
  // the other way round, the same number of differences; with itself, none
  await page.getByTestId('ps-cmp-from').selectOption(live.id); await expect(page.getByTestId('ps-cmp-same')).toBeVisible(); await shot(page, '2g-03-no-difference')
  await page.getByTestId('ps-cmp-to').selectOption(old.id); await expect(page.getByTestId('ps-cmp-count')).toHaveText(n); await expect(ap.locator('.ps-cmp-added')).toContainText('Very large orders')
  await page.getByTestId('ps-cmp-close').click(); await expect(page.getByTestId('ps-cmp')).toHaveCount(0)
  // a version that is compared is still only read: the live one is the same
  expect((await no(page, 'cmp new')).status).toBe('published')
})

test('before publishing: the live version with what is on the screen, not saved, and with the saved draft', async ({ page }) => {
  await signIn(page, 'layla'); await open(page); const live = await no(page, 'cmp new')
  await page.getByTestId('ps-rule-creditLimit').selectOption('off'); await page.getByTestId('ps-versions').click(); await page.getByTestId(`ps-compare-${live.versionNo}`).click()
  await expect(page.getByTestId('ps-cmp-to')).toHaveValue('screen'); await expect(page.getByTestId('ps-cmp-count')).toHaveText('1 difference'); await expect(page.getByTestId('ps-cmp-rules')).toContainText('no check'); await shot(page, '2g-04-not-saved-yet')
  await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-state')).toContainText('not published')
  await page.getByTestId('ps-versions').click(); await page.getByTestId(`ps-compare-${live.versionNo}`).click(); await expect(page.getByTestId('ps-cmp-to').locator('option:checked')).toContainText('Draft'); await expect(page.getByTestId('ps-cmp-count')).toHaveText('1 difference'); await shot(page, '2g-05-live-and-draft')
  await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-discard').click(); await expect(page.getByTestId('ps-state')).not.toContainText('not published')
})

test('a branch of its own: its version is laid over the company setup; the auditor may look and compare, Finance, Sales, Warehouse and HR do not have the screen', async ({ page }) => {
  await as(page, 'layla'); const has = ((await (await page.request.get('/api/process/setup')).json()) as { templates: { id: string; flow: string; branchId: string | null }[] }).templates.find(t => t.flow === 'sales' && t.branchId === 'BR-DXB')
  const id = has?.id ?? (await call<{ id: string }>(page, '/process/templates', { flow: 'sales', scopeKind: 'branch', branchId: 'BR-DXB' })).id
  await publishApi(page, { rules: { partialDelivery: false } }, id, 'dxb one'); await publishApi(page, { rules: { numbering: 'branch' } }, id, 'dxb two')
  await signIn(page, 'salma'); await open(page); await page.getByTestId('ps-scope').selectOption(id); const v = await no(page, 'dxb one', id)
  await page.getByTestId('ps-versions').click(); await expect(page.getByTestId(`ps-restore-${v.versionNo}`)).toHaveCount(0); await page.getByTestId(`ps-compare-${v.versionNo}`).click(); await expect(page.getByTestId('ps-cmp-count')).toHaveText('2 differences'); await expect(page.getByTestId('ps-cmp-rules')).toContainText('Part delivery'); await expect(page.getByTestId('ps-cmp')).toContainText('follows the company setup'); await shot(page, '2g-06-branch-auditor-looks')
  for (const who of ['aisha', 'yousuf', 'mariam']) { await as(page, who); expect((await page.request.get(`/api/process/templates/${id}/versions/${v.id}`)).status(), who).toBe(403) }
  await signIn(page, 'arjun'); await page.goto('/#/settings/process'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible(); await expect(page.getByTestId('ps-versions')).toHaveCount(0)
  await as(page, 'layla'); await call(page, `/process/templates/${id}/retire`)
})

test('on a phone, in Arabic and in dark: nothing is cut off', async ({ page }) => {
  await signIn(page, 'layla'); await open(page); const old = await no(page, 'cmp old')
  for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 1300 }); await page.getByTestId('ps-versions').click(); await page.getByTestId(`ps-compare-${old.versionNo}`).click(); await expect(page.getByTestId('ps-cmp-list')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); expect(await page.locator('.ps-panel-body').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0); await shot(page, `2g-07-phone-${w}`); await page.getByTestId('ps-panel-close').click() }
  await page.setViewportSize({ width: 1280, height: 1500 }); await page.goto('/'); await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await open(page); await page.getByTestId('ps-versions').click(); await page.getByTestId(`ps-compare-${old.versionNo}`).click(); await expect(page.getByTestId('ps-cmp-count')).toContainText('فروق'); await shot(page, '2g-08-arabic-dark')
})
