import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, Phase 3 step 2: payroll under the approval rules, on the screens. Layla (Owner) adds the rule; Mariam (HR) prepares
   the month and sends it; Zayd (Sales, every branch, no HR screens) sees totals only, sends it back and later approves; then Arjun
   (Finance) approves as always. Omar (Branch Manager, Dubai) and Yousuf (Warehouse, Sharjah) see none of it. All is put back at the end. */
const PW = 'Profix-e2e-2026', NEW_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const MADE = ['omar', 'zkhan']
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: MADE.includes(who) ? NEW_PW : PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload() }
const toast = (page: Page) => page.locator('.toast').last()
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const inbox = async (page: Page, tab = 'mine') => { await go(page, 'reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId(`pa-tab-${tab}`).click() }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const EMP = `Ravi Menon ${Date.now() % 100000}`
let no = '', id = ''
const openRun = async (page: Page) => { await go(page, 'hr/payroll'); await page.getByTestId('pr-list').getByText(no, { exact: true }).click(); await expect(page.getByTestId('pr-panel')).toBeVisible() }

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await api(page, 'get', '/process/setup')
  const users = await api(page, 'get', '/users') as unknown as Row[]
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['zkhan', 'Zayd Khan', 'sales', 'all']] as const) {
    if (users.some(x => String(x.email).startsWith(`${u}@`))) continue
    await api(page, 'post', '/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: 'Profix-start-2026' })
    await page.context().clearCookies(); const c = page.context().request
    expect((await c.post('/api/auth/login', { data: { email: `${u}@marwacoast.example`, password: 'Profix-start-2026' } })).ok()).toBe(true)
    expect((await c.post('/api/auth/change-password', { data: { current: 'Profix-start-2026', next: NEW_PW } })).ok()).toBe(true)
    await signIn(page, 'layla')
  }
  await signIn(page, 'mariam')
  await api(page, 'post', '/employees', { name: EMP, department: 'Site', branchId: 'BR-DXB', nationality: 'Indian', designation: 'Electrician', joinDate: day(-400), basic: '4000', housing: '1000', transport: '500', visaExpiry: day(500), eidNo: '784-1991-1234567-1', eidExpiry: day(500), passportNo: 'N1234567', passportExpiry: day(900), laborCardNo: '10000000000123', payMethod: 'cash' })
  await page.close()
})
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  await api(page, 'put', '/process/templates/pt-books/draft', { definition: {} }); await api(page, 'post', '/process/templates/pt-books/publish', { note: 'standard again' })
  await page.close()
})

test('Owner: the ready-made payroll approval; nothing about a branch is offered', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-books').click()
  await page.getByTestId('ps-open-payroll').click(); await page.getByTestId('ps-ready').click()
  await expect(page.getByTestId('ready-payroll')).toBeVisible(); await none(page, 'ready-branch', 'ready-claim', 'ready-longleave'); await shot(page, '01-ready-made-for-payroll')
  await page.getByTestId('ready-payroll').click(); await expect(page.getByTestId('ready-w1')).toHaveValue('r:owner'); await expect(page.getByTestId('ready-w1').locator('option[value="p:branch_manager"]')).toHaveCount(0)
  await page.getByTestId('ready-w1').selectOption({ label: 'Zayd Khan' }); await page.getByTestId('ready-add').click()
  await page.getByTestId('ps-rule-edit-Payroll').click(); const pop = page.getByTestId('ps-rule-pop')
  await expect(pop).toContainText('Total above (AED, net to pay)'); await expect(pop).not.toContainText('Only in branch'); await none(page, 'ps-level-pos-1-branch_manager', 'ps-rule-bulk'); await expect(page.getByTestId('ps-level-pos-1-department_head')).toBeVisible(); await shot(page, '02-payroll-rule')
  await page.getByTestId('ps-rule-save').click(); await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-test').click(); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-gate-payroll')).toContainText('Needs approval (Payroll)'); await expect(page.getByTestId('ps-t-gate-payroll')).toContainText('Zayd Khan')
  await page.getByTestId('ps-t-gate-payroll').scrollIntoViewIfNeeded(); await shot(page, '03-test-panel-payroll'); await page.keyboard.press('Escape')
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Payroll'); await page.getByTestId('ps-publish-save').click()
  await expect.poll(async () => (await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === 'pt-books').live.definition.approvals?.length ?? 0, { timeout: 15_000 }).toBe(1)
})

test('HR prepares and sends; Finance has no button before the approval; other branches see nothing', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/payroll'); await page.getByTestId('pr-new').click(); await expect(page.getByTestId('pr-panel')).toBeVisible()
  const r = (await api(page, 'get', '/payroll')).rows[0]; no = r.docNo; id = r.id
  await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'required'); await none(page, 'pr-approve', 'pr-waiting', 'proc-approve'); await page.getByTestId('proc-box').scrollIntoViewIfNeeded(); await shot(page, '04-hr-payroll-needs-approval')
  await signIn(page, 'arjun'); await inbox(page); await none(page, `pa-row-${no}`); await openRun(page); await expect(page.getByTestId('proc-box')).toBeVisible(); await none(page, 'pr-approve', 'proc-submit', 'proc-approve', 'pr-recalc')
  await signIn(page, 'mariam'); await openRun(page); await page.getByTestId('proc-submit').click(); await expect(toast(page)).toContainText(`${no} sent for approval`)
  await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await none(page, 'proc-submit', 'proc-approve'); await expect(page.getByTestId('proc-withdraw')).toBeVisible(); await page.getByTestId('proc-box').scrollIntoViewIfNeeded(); await shot(page, '05-hr-payroll-waits')
  for (const who of ['omar', 'yousuf']) { await signIn(page, who); await inbox(page); await none(page, `pa-row-${no}`); await inbox(page, 'all'); await none(page, `pa-row-${no}`) }
})

test('the approver without HR screens sees the totals only, sends it back; HR finds it under Returned to me and sends it again', async ({ page }) => {
  await signIn(page, 'zkhan'); await inbox(page); const row = page.getByTestId(`pa-row-${no}`); await expect(row).toContainText('All branches'); await none(page, `pa-approve-${no}`, `pa-reject-${no}`, `pa-back-${no}`); await shot(page, '06-approver-my-tasks')
  await page.getByTestId(`pa-review-${no}`).click(); const v = page.getByTestId('pa-review'); await expect(v).toContainText('Net to pay'); await expect(page.getByTestId('pa-review-totals')).toBeVisible(); await expect(v).not.toContainText(EMP); await none(page, 'pa-review-lines'); await shot(page, '07-approver-sees-totals')
  expect((await page.request.get(`/api/payroll/${id}`)).status()).toBe(403)
  await page.getByTestId('pa-review-back').click(); await page.getByTestId('pa-reason').fill('Check the overtime of the site team'); await page.getByTestId('pa-reason-save').click(); await expect(toast(page)).toContainText('sent back'); await none(page, `pa-row-${no}`, 'pa-review')
  await signIn(page, 'mariam'); await inbox(page, 'returned'); await expect(page.getByTestId(`pa-row-${no}`)).toContainText('Check the overtime'); await page.getByTestId(`pa-fix-${no}`).click(); await expect(page).toHaveURL(/hr\/payroll/)
  await page.getByTestId('pr-list').getByText(no, { exact: true }).click(); await expect(page.getByTestId('proc-box')).toContainText('Check the overtime'); await page.getByTestId('proc-box').scrollIntoViewIfNeeded(); await shot(page, '08-hr-sent-back')
  await page.getByTestId('proc-submit').click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending')
})

test('phone: the approver approves; it goes to Finance, who approves as always', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'zkhan'); await inbox(page); expect(await wide(page)).toBeLessThanOrEqual(0)
  await page.getByTestId(`pa-review-${no}`).click(); await expect(page.getByTestId('pa-review-approve')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '09-phone-approver')
  await page.getByTestId('pa-review-approve').click(); await expect(toast(page)).toContainText('now waits for Finance to approve it'); await none(page, 'pa-review', `pa-row-${no}`)
  await page.setViewportSize({ width: 1280, height: 900 })
  await signIn(page, 'mariam'); await openRun(page); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'approved'); await none(page, 'pr-approve', 'proc-submit', 'proc-withdraw', 'proc-approve'); await expect(page.getByTestId('pr-waiting')).toBeVisible()
  await signIn(page, 'arjun'); await openRun(page); await none(page, 'proc-approve'); await page.getByTestId('pr-approve').scrollIntoViewIfNeeded(); await shot(page, '10-finance-may-approve-now')
  await inbox(page); await page.getByTestId(`pa-review-${no}`).click(); await expect(page.getByTestId('pa-review-lines')).toContainText(EMP); await shot(page, '11-finance-review'); await page.getByTestId('pa-review-approve').click(); await expect(toast(page)).toContainText(`${no} approved`)
  await openRun(page); await none(page, 'proc-box', 'pr-approve'); await expect(page.getByTestId('pr-pay')).toBeVisible(); await page.getByTestId('pr-pay').scrollIntoViewIfNeeded(); await shot(page, '12-approved-ready-to-pay')
  // the bell: who prepared it is told
  await signIn(page, 'mariam'); expect((await api(page, 'get', '/notifications')).rows.some((x: Row) => String(x.body).includes(no) && String(x.body).includes('waits for Finance') && !/AED/.test(x.body))).toBe(true)
})

test('Arabic: the ready-made approvals of payroll', async ({ page }) => {
  await signIn(page, 'layla'); await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }); await go(page, 'settings/process'); await page.getByTestId('ps-flow-books').click(); await page.getByTestId('ps-open-payroll').click(); await page.getByTestId('ps-ready').click()
  await expect(page.getByTestId('ready-payroll')).toContainText('يوافق شخص واحد'); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '13-arabic')
})
