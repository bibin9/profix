import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, publishing at a set time and workflow files (23 Dec): the draft waits for its time and is held, the
   time can be moved or cancelled, and the server publishes it by itself. A version goes out as a file and comes back as changes on the screen. */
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

interface Tpl { id: string; draft: { publishAt: string | null; versionNo: number } | null; live: { versionNo: number; note: string; publishedBy: string } | null }
const tplOf = async (page: Page, id = 'pt-sales') => ((await (await page.request.get('/api/process/setup')).json()) as { templates: Tpl[] }).templates.find(t => t.id === id)!
/** A day and time as someone in the UAE reads them. */
const uae = (ms: number) => { const s = new Date(ms + 4 * 3_600_000).toISOString(); return { day: s.slice(0, 10), time: s.slice(11, 16) } }
const setTime = async (page: Page, ms: number) => { const t = uae(ms); await page.getByTestId('ps-publish-day').fill(t.day); await page.getByTestId('ps-publish-time').fill(t.time) }
const draftApi = (page: Page, definition: object, tpl = 'pt-sales') => call(page, `/process/templates/${tpl}/draft`, { definition }, 'put')

test('the Owner sets a time: the draft is held, the time can be moved, cancelled or not waited for', async ({ page }) => {
  await signIn(page, 'layla'); await open(page); const before = (await tplOf(page)).live!.versionNo
  await page.getByTestId('ps-rule-creditLimit').selectOption('off'); await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('No credit check from January')
  await expect(page.getByTestId('ps-publish-at')).toHaveCount(0); await page.getByTestId('ps-publish-later').click(); await shot(page, '2h-01-publish-at-a-set-time')
  // a time gone by, and one too far away
  await setTime(page, Date.now() - 86_400_000); await expect(page.getByTestId('ps-publish-when')).toContainText('still to come'); await expect(page.getByTestId('ps-publish-save')).toBeDisabled()
  await setTime(page, Date.now() + 400 * 86_400_000); await expect(page.getByTestId('ps-publish-when')).toContainText('next year'); await expect(page.getByTestId('ps-publish-save')).toBeDisabled()
  await setTime(page, Date.now() + 2 * 86_400_000); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByTestId('ps-sched')).toContainText('Layla Haddad'); await expect(page.getByTestId('ps-state')).toContainText('waits for its time'); await expect(page.getByTestId('ps-state')).toContainText(`Version ${before} is live`); await shot(page, '2h-02-waits-for-its-time')
  // held: nothing on the screen can be changed, and the buttons that no longer apply are gone
  await expect(page.getByTestId('ps-rule-creditLimit')).toBeDisabled(); for (const b of ['ps-save', 'ps-publish', 'ps-discard']) await expect(page.getByTestId(b)).toHaveCount(0)
  await page.getByTestId('ps-versions').click(); await expect(page.getByTestId('ps-import-open')).toHaveCount(0); await expect(page.locator('[data-testid^="ps-restore-"]')).toHaveCount(0); await page.getByTestId('ps-panel-close').click()
  // moved: the note is kept
  await page.getByTestId('ps-sched-change').click(); await expect(page.getByTestId('ps-publish-note')).toHaveValue('No credit check from January'); const at = Date.now() + 5 * 86_400_000; await setTime(page, at); await shot(page, '2h-03-change-the-time'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByTestId('ps-publish-save')).toHaveCount(0); const t = uae(at); expect(uae(Date.parse((await tplOf(page)).draft!.publishAt!))).toEqual(t)
  // cancelled: the draft can be changed again
  await page.getByTestId('ps-sched-cancel').click(); await expect(page.getByTestId('ps-sched')).toHaveCount(0); await expect(page.getByTestId('ps-rule-creditLimit')).toBeEnabled(); await expect(page.getByTestId('ps-publish')).toBeVisible()
  // set again, and then not waited for
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('No credit check'); await page.getByTestId('ps-publish-later').click(); await page.getByTestId('ps-publish-save').click(); await page.getByTestId('ps-sched-now').click(); await page.getByTestId('ps-publish-note').fill('No credit check, now'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByTestId('ps-live-note')).toContainText('No credit check, now'); await expect(page.getByTestId('ps-sched')).toHaveCount(0)
})

test('the server publishes it at the time by itself: the open screen shows it, the bell tells who set it, and new orders follow it', async ({ page }) => {
  test.setTimeout(240_000)
  await as(page, 'layla'); await publishApi(page, {}); await draftApi(page, { approvals: [rule('r1', 'Every order', 0)] }); const no0 = (await tplOf(page)).live!.versionNo
  const order = async () => { await as(page, 'aisha'); return call<Doc>(page, '/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }) }
  expect((await order()).approval).toBeUndefined()
  await signIn(page, 'layla'); await open(page); await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Orders need approval'); await page.getByTestId('ps-publish-later').click()
  await setTime(page, Date.now() + 125_000); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-sched')).toBeVisible()
  // nobody touches the screen
  await expect(page.getByTestId('ps-live-note')).toContainText('Orders need approval', { timeout: 150_000 }); await expect(page.getByTestId('ps-sched')).toHaveCount(0); await expect(page.getByTestId('ps-state')).toContainText(`Version ${no0 + 1} is live`); await shot(page, '2h-04-live-by-itself')
  await page.reload(); await page.locator('.notif-btn').click(); await expect(page.getByText(`Sales workflow, version ${no0 + 1} is live`)).toBeVisible(); await shot(page, '2h-05-the-bell')
  await page.goto('/#/reports/approvals'); await page.locator('.notif-btn').click(); await page.getByText(`Sales workflow, version ${no0 + 1} is live`).click(); await expect(page.getByTestId('ps-versions')).toBeVisible()
  expect((await order()).approval?.status).toBe('required')
  await as(page, 'layla'); await publishApi(page, {})
})

test('a version goes out as a file and comes back: nothing is saved, and what is different is shown at once', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, OLD, 'pt-sales', 'file one'); await publishApi(page, {}, 'pt-sales', 'file two')
  await signIn(page, 'layla'); await open(page); const v = await no(page, 'file one'), n = (await tplOf(page)).live!.versionNo
  await page.getByTestId('ps-versions').click(); await shot(page, '2h-06-export')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId(`ps-export-${v.versionNo}`).click()])
  expect(dl.suggestedFilename()).toBe(`workflow-sales-v${v.versionNo}.json`); const text = readFileSync((await dl.path())!, 'utf8'); expect(text).toContain('Large orders'); expect(text).not.toContain('@')
  const choose = async (name: string, body: string) => page.getByTestId('ps-import-file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) })
  // files that are not one, or are for another flow
  await page.getByTestId('ps-import-open').click(); await choose('notes.json', 'hello'); await expect(page.getByTestId('ps-import-err')).toContainText('not a workflow file'); await expect(page.getByTestId('ps-import-use')).toHaveCount(0)
  await choose('x.json', text.replace('"flow": "sales"', '"flow": "purchase"')); await expect(page.getByTestId('ps-import-err')).toContainText('Purchase workflow'); await shot(page, '2h-07-wrong-file')
  await choose(dl.suggestedFilename(), text); await expect(page.getByTestId('ps-import-from')).toContainText(`Version ${v.versionNo}`); await expect(page.getByTestId('ps-import-missing')).toHaveCount(0); await page.getByTestId('ps-import-use').click()
  await expect(page.getByTestId('ps-cmp-to')).toHaveValue('screen'); await expect(page.getByTestId('ps-cmp-count')).toHaveText('3 differences'); await expect(page.getByTestId('ps-cmp-approvals')).toContainText('Large orders'); await shot(page, '2h-08-what-is-different')
  const now = await tplOf(page); expect(now.draft).toBeNull(); expect(now.live!.versionNo).toBe(n)
  // it is a change like any other: undone, or saved and published
  await page.getByTestId('ps-panel-close').click(); await expect(page.getByTestId('ps-state')).toContainText('Unsaved changes'); await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-state')).toContainText('not published'); await page.getByTestId('ps-discard').click(); await expect(page.getByTestId('ps-state')).not.toContainText('not published')
})

test('a file from another company: names are matched, the rest is chosen on the same popup', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  const file = { format: 'profix-workflow', formatVersion: 1, flow: 'sales', scope: 'company', versionNo: 7, exportedAt: '2026-12-20T08:00:00.000Z', names: { role: { finance: 'Treasury', r9: 'Sales' }, user: { u9: 'Someone Else' }, branch: { b9: 'Muscat' } },
    definition: { approvals: [{ ...rule('r1', 'Large orders', 5000, ['finance', 'r9']), conditions: { amountFrom: 5000, branchIds: ['b9'] }, levels: [{ name: '', need: 'any', roles: ['finance'], users: ['u9'] }] }] } }
  await page.getByTestId('ps-versions').click(); await page.getByTestId('ps-import-open').click(); await page.getByTestId('ps-import-file').setInputFiles({ name: 'other-company.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
  const miss = page.getByTestId('ps-import-missing'); for (const w of ['Role: Treasury', 'Person: Someone Else', 'Branch: Muscat', 'Used in Large orders']) await expect(miss).toContainText(w)
  await expect(page.getByTestId('ps-import-role:finance')).toHaveValue('finance'); await expect(page.getByTestId('ps-import-use')).toBeDisabled()
  await page.getByTestId('ps-import-user:u9').selectOption('-'); await page.getByTestId('ps-import-branch:b9').selectOption('BR-SHJ'); await shot(page, '2h-09-choose-what-to-use'); await page.getByTestId('ps-import-use').click()
  await expect(page.getByTestId('ps-cmp-approvals')).toContainText('Large orders'); await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-discard').click(); await expect(page.getByTestId('ps-state')).not.toContainText('Unsaved')
})

test('the auditor sees the time and may change nothing; Finance, Sales, Warehouse and HR are refused; a branch has its own time', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, {}); await draftApi(page, OLD); const at = new Date(Date.now() + 3 * 86_400_000).toISOString(); await call(page, '/process/templates/pt-sales/schedule', { note: 'from January', at }); const live = await no(page, 'test setup')
  for (const who of ['arjun', 'aisha', 'yousuf', 'mariam', 'salma']) { await as(page, who)
    expect((await page.request.post('/api/process/templates/pt-sales/schedule', { data: { note: 'try it', at } })).status(), who).toBe(403); expect((await page.request.delete('/api/process/templates/pt-sales/schedule', { data: {} })).status(), who).toBe(403)
    expect((await page.request.get(`/api/process/templates/pt-sales/versions/${live.id}/file`)).status(), who).toBe(403); expect((await page.request.post('/api/process/templates/pt-sales/read-file', { data: { file: {} } })).status(), who).toBe(403) }
  await signIn(page, 'salma'); await open(page); await expect(page.getByTestId('ps-sched')).toContainText('Layla Haddad'); for (const b of ['ps-sched-change', 'ps-sched-now', 'ps-sched-cancel']) await expect(page.getByTestId(b)).toHaveCount(0)
  await page.getByTestId('ps-versions').click(); await expect(page.getByTestId('ps-import-open')).toHaveCount(0); await expect(page.locator('[data-testid^="ps-export-"]')).toHaveCount(0); await shot(page, '2h-10-auditor')
  // the other flows are not held, and neither is a branch
  await signIn(page, 'layla'); await open(page); await expect(page.getByTestId('ps-rule-creditLimit')).toBeDisabled(); await page.getByTestId('ps-scope').selectOption('+'); await page.getByTestId('ps-scope-branch').selectOption('BR-SHJ'); await page.getByTestId('ps-scope-save').click()
  await expect(page.getByTestId('ps-rule-creditLimit')).toBeEnabled(); await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Sharjah first'); await page.getByTestId('ps-publish-later').click(); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-sched')).toBeVisible(); await shot(page, '2h-11-branch')
})

test('on a phone, in Arabic and in dark: nothing is cut off', async ({ page }) => {
  await signIn(page, 'layla'); await open(page); await expect(page.getByTestId('ps-sched')).toBeVisible()
  for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 1300 }); expect(await wide(page)).toBeLessThanOrEqual(0); await page.getByTestId('ps-sched').scrollIntoViewIfNeeded(); await shot(page, `2h-12-phone-${w}`)
    await page.getByTestId('ps-sched-change').click(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, `2h-13-phone-time-${w}`); await page.keyboard.press('Escape'); await expect(page.getByTestId('ps-publish-save')).toHaveCount(0) }
  await page.setViewportSize({ width: 1280, height: 1500 }); await page.goto('/'); await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await open(page)
  await expect(page.getByTestId('ps-sched')).toContainText('بتوقيت الإمارات'); await shot(page, '2h-14-arabic-dark'); await page.getByTestId('ps-sched-cancel').click(); await expect(page.getByTestId('ps-sched')).toHaveCount(0)
  await page.getByTestId('ps-versions').click(); await page.getByTestId('ps-import-open').click(); await expect(page.getByTestId('ps-import')).toContainText('اختر ملفاً'); await shot(page, '2h-15-arabic-import')
})
