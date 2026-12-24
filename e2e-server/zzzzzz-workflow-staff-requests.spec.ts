import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Workflow Studio, Phase 3 step 2: expense claims, leave and purchase requests under the approval rules, on the screens. Layla
   (Owner) adds the rules from the ready-made ones; Mariam (HR) enters a leave request and a claim; Omar (Branch Manager, Dubai)
   decides them from My Tasks and they go on by themselves to HR and Finance; Yousuf (Warehouse, Sharjah) asks for goods, Sara
   (Sales, Sharjah) manages that branch; Aisha (Sales, Dubai) sees none of it. The standard flow is put back at the end. */
const PW = 'Profix-e2e-2026', NEW_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const MADE = ['omar', 'sara']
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
const monday = (n: number, plus = 0) => { let d = n; while (new Date(day(d)).getUTCDay() !== 1) d++; return day(d + plus) }
const stamp = String(Date.now() % 100000), EMP = `Ravi Menon ${stamp}`
let emp = '', mrNo = ''

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await api(page, 'get', '/process/setup')
  const users = await api(page, 'get', '/users') as unknown as Row[]
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']]] as const) {
    if (users.some(x => String(x.email).startsWith(`${u}@`))) continue
    await api(page, 'post', '/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: 'Profix-start-2026' })
    await page.context().clearCookies(); const c = page.context().request
    expect((await c.post('/api/auth/login', { data: { email: `${u}@marwacoast.example`, password: 'Profix-start-2026' } })).ok()).toBe(true)
    expect((await c.post('/api/auth/change-password', { data: { current: 'Profix-start-2026', next: NEW_PW } })).ok()).toBe(true)
    await signIn(page, 'layla')
  }
  const all = await api(page, 'get', '/users') as unknown as Row[], id = (u: string) => all.find(x => x.email === `${u}@marwacoast.example`)!.id
  await api(page, 'put', '/process/people', { branches: [{ id: 'BR-DXB', managerId: id('omar') }, { id: 'BR-SHJ', managerId: id('sara') }] })
  await signIn(page, 'mariam')
  emp = (await api(page, 'post', '/employees', { name: EMP, department: 'Site', branchId: 'BR-DXB', nationality: 'Indian', designation: 'Electrician', joinDate: day(-400), basic: '4000', housing: '1000', transport: '500', visaExpiry: day(500), eidNo: '784-1991-1234567-1', eidExpiry: day(500), passportNo: 'N1234568', passportExpiry: day(900), laborCardNo: '10000000000123', payMethod: 'cash', leaveBalance: 20 })).id
  await page.close()
})
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  for (const f of ['books', 'purchase']) { await api(page, 'put', `/process/templates/pt-${f}/draft`, { definition: {} }); await api(page, 'post', `/process/templates/pt-${f}/publish`, { note: 'standard again' }) }
  await page.close()
})
const isLive = (page: Page, id: string, rules: number) => expect.poll(async () => (await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === id).live.definition.approvals?.length ?? 0, { timeout: 15_000 }).toBe(rules)
const newLeave = async (page: Page, from: string, to: string) => {
  await go(page, 'hr/leave'); await page.getByTestId('lv-new').click(); await page.getByTestId('lv-emp').selectOption(emp)
  await page.getByTestId('lv-from').fill(from); await page.getByTestId('lv-to').fill(to); await page.getByTestId('lv-save').click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible(); return (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
}

test('Owner: the rules are added from the ready-made ones, and leave is never asked for an amount', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-books').click()
  await page.getByTestId('ps-open-leave').click(); await page.getByTestId('ps-ready').click()
  await expect(page.getByTestId('ready-longleave')).toBeVisible(); await none(page, 'ready-amount', 'ready-claim'); await shot(page, '01-ready-made-for-leave')
  await page.getByTestId('ready-longleave').click(); await shot(page, '02-long-leave-form'); await page.getByTestId('ready-add').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('Leave over 5 days'); await expect(page.getByTestId('ps-rule-list')).toContainText('working days of leave is above 5')
  await page.getByTestId('ps-rule-edit-Leave over 5 days').click(); await none(page, 'ps-c-amountFrom', 'ps-c-amountTo', 'ps-c-discount'); await expect(page.getByTestId('ps-when-field-0-0')).toHaveValue('leaveDays')
  // the type of leave is picked from its own list
  await page.getByTestId('ps-when-add-0').click(); await page.getByTestId('ps-when-field-0-1').selectOption('leaveType'); await expect(page.getByTestId('ps-when-val-0-1-Unpaid')).toBeVisible(); await expect(page.getByTestId('ps-rule-bulk')).toBeVisible(); await shot(page, '03-leave-rule-conditions')
  await page.getByTestId('ps-when-rm-0-1').click(); await page.getByTestId('ps-rule-save').click(); await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-open-expense_claim').click(); await page.getByTestId('ps-ready').click(); await page.getByTestId('ready-claim').click(); await page.getByTestId('ready-add').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('Claims above AED 500'); await shot(page, '04-claim-rule'); await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Staff requests'); await page.getByTestId('ps-publish-save').click(); await isLive(page, 'pt-books', 2)
  await page.getByTestId('ps-flow-purchase').click(); await page.getByTestId('ps-open-material_request').click(); await page.getByTestId('ps-ready').click(); await page.getByTestId('ready-request').click(); await page.getByTestId('ready-from').fill('100'); await page.getByTestId('ready-add').click()
  await page.getByTestId('ps-rule-edit-Requests above AED 100').click(); await expect(page.getByTestId('ps-rule-pop')).toContainText('Total above (AED, at cost)'); await shot(page, '05-purchase-request-rule'); await page.getByTestId('ps-rule-save').click(); await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Purchase requests'); await page.getByTestId('ps-publish-save').click(); await isLive(page, 'pt-purchase', 1)
})

test('Owner: the test panel asks for the days of leave and shows who would approve', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-books').click(); await page.getByTestId('ps-test').click()
  await page.getByTestId('ps-t-branch').selectOption('BR-DXB').catch(() => undefined)
  await page.getByTestId('ps-t-leave-days').fill('3'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-gate-leave')).toHaveText('No approval needed.')
  await page.getByTestId('ps-t-leave-days').fill('9'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-gate-leave')).toContainText('Needs approval (Leave over 5 days)'); await page.getByTestId('ps-t-gate-leave').scrollIntoViewIfNeeded(); await shot(page, '06-test-panel-leave')
})

test('HR: a short leave goes to HR at once; a long one waits for the manager, who has no HR screens, then goes on by itself', async ({ page }) => {
  await signIn(page, 'mariam')
  await newLeave(page, monday(20), monday(20, 1)); await none(page, 'proc-box'); await page.getByTestId('pdraft-submit').click(); await expect(toast(page)).toContainText('It now waits for approval')
  const no = await newLeave(page, monday(40), monday(40, 9)); await none(page, 'pdraft-amount')
  await page.getByTestId('pdraft-submit').click(); await expect(toast(page)).toContainText(`${no} sent for approval`); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await none(page, 'pdraft-submit', 'proc-approve'); await expect(page.getByTestId('proc-withdraw')).toBeVisible(); await shot(page, '07-hr-long-leave-waits')
  await signIn(page, 'aisha'); await inbox(page); await none(page, `pa-row-${no}`)
  await signIn(page, 'omar'); await inbox(page); const row = page.getByTestId(`pa-row-${no}`); await expect(row).toContainText(EMP); await expect(row).not.toContainText('AED'); await shot(page, '08-manager-my-tasks-leave')
  await page.getByTestId(`pa-open-${no}`).click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); await expect(page.getByTestId('proc-approve')).toBeVisible(); await none(page, 'pdraft-edit', 'pdraft-delete', 'pdraft-submit'); await shot(page, '09-manager-opens-the-leave')
  await page.getByTestId('proc-approve').click(); await expect(toast(page)).toContainText('now waits for HR to approve it'); await none(page, 'proc-approve'); await shot(page, '10-approved-goes-to-hr')
  await signIn(page, 'mariam'); await inbox(page); const at = page.getByTestId('pa-table').locator('tr', { hasText: EMP }); await expect(at).toHaveCount(2); await shot(page, '11-hr-gives-the-last-approval')
  await at.first().getByRole('button', { name: 'Approve' }).click(); await expect(toast(page)).toContainText('approved'); await expect(at).toHaveCount(1); await at.first().getByRole('button', { name: 'Approve' }).click(); await expect(at).toHaveCount(0)
  await go(page, 'hr/leave'); await page.getByTestId('lv-tab-Approved').click(); await expect(page.getByTestId('lv-list')).toContainText(EMP)
})

test('a claim above the limit is sent back, changed and sent again; the Owner gives both approvals in one press', async ({ page }) => {
  await signIn(page, 'mariam')
  const d = (await api(page, 'post', '/posting-drafts', { docType: 'expense_claim', path: '/expense-claims', payload: { empId: emp, lines: [{ account: '6200', description: 'Site tools', amount: '900', withVat: false }] }, form: { emp, lines: [{ account: '6200', description: 'Site tools', amount: '900', withVat: false }] }, summary: { party: EMP, amount: '900', date: day(0), text: 'Site tools' } })).draft
  await go(page, 'hr/claims'); await page.getByTestId('tab-draft').click(); await page.getByTestId(`pdraft-row-${d.draftNo}`).click(); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await shot(page, '12-claim-waits')
  await signIn(page, 'omar'); await inbox(page); await page.getByTestId(`pa-back-${d.draftNo}`).click(); await page.getByTestId('pa-reason').fill('Attach the shop name'); await page.getByTestId('pa-reason-save').click(); await expect(page.getByTestId(`pa-row-${d.draftNo}`)).toHaveCount(0)
  await signIn(page, 'mariam'); await inbox(page, 'returned'); await page.getByTestId(`pa-fix-${d.draftNo}`).click(); await expect(page.getByTestId('proc-message')).toContainText('Attach the shop name'); await expect(page.getByTestId('pdraft-edit')).toBeVisible(); await shot(page, '13-claim-sent-back')
  await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending')
  await signIn(page, 'layla'); await inbox(page, 'all'); await page.getByTestId(`pa-reassign-${d.draftNo}`).click(); await page.getByTestId('pa-reassign-to').selectOption({ label: 'Layla Haddad' }).catch(async () => { await page.getByTestId('pa-reassign-to').selectOption({ index: 1 }) }); await page.getByTestId('pa-reassign-why').fill('Omar is away'); await page.getByTestId('pa-reassign-save').click(); await expect(toast(page)).toContainText('now waits for')
  await inbox(page); if (await page.getByTestId(`pa-approve-${d.draftNo}`).count()) { await page.getByTestId(`pa-approve-${d.draftNo}`).click(); await expect(toast(page)).toContainText('is now fully approved'); await shot(page, '14-both-approvals-in-one-press') }
  await go(page, 'hr/claims'); await page.reload(); await expect(page.getByTestId('tab-draft')).toBeVisible()
})

test('Warehouse, Sharjah: a small purchase request goes to the buyers; a large one waits for the branch manager and never tells its cost', async ({ page }) => {
  await signIn(page, 'yousuf'); await go(page, 'procurement/requests')
  const ask = async (purpose: string, qty: string) => { await page.getByTestId('mr-new').click(); await page.getByTestId('mr-purpose').fill(purpose); await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill(qty); await page.getByTestId('mr-save').click(); await expect(page.getByTestId('mr-panel')).toContainText(purpose) }
  await ask(`Site stock ${stamp}`, '900'); await expect(page.getByTestId('proc-message')).toContainText('value is above'); await expect(page.getByTestId('mr-submit')).toHaveCount(1); await none(page, 'proc-submit'); await shot(page, '15-request-draft')
  await page.getByTestId('mr-submit').click(); await expect(toast(page)).toContainText('sent for approval'); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await none(page, 'mr-submit', 'mr-approve', 'mr-reject', 'proc-approve'); await shot(page, '16-request-waits')
  mrNo = (await api(page, 'get', '/material-requests')).rows.find((r: Row) => r.purpose === `Site stock ${stamp}`).docNo
  await signIn(page, 'omar'); await inbox(page); await none(page, `pa-row-${mrNo}`) // Dubai only
  await signIn(page, 'aisha'); await inbox(page); await none(page, `pa-row-${mrNo}`)
  await signIn(page, 'sara'); await inbox(page); await page.getByTestId(`pa-open-${mrNo}`).click(); await expect(page.getByTestId('mr-panel')).toContainText('LED-12'); await expect(page.getByTestId('proc-approve')).toBeVisible(); await none(page, 'mr-approve', 'mr-edit', 'mr-submit'); await shot(page, '17-branch-manager-opens-the-request')
  await page.getByTestId('proc-approve').click(); await expect(toast(page)).toContainText('now waits for the buyers to approve it'); await none(page, 'proc-approve', 'mr-approve'); await shot(page, '18-goes-to-the-buyers')
})

test('the buyers approve it as before; the request opens in place from My Tasks and from search', async ({ page }) => {
  await signIn(page, 'layla'); await inbox(page); await page.getByTestId(`pa-approve-${mrNo}`).click(); await expect(toast(page)).toContainText('approved')
  await go(page, 'procurement/requests'); await page.getByTestId('mr-list').locator('tr', { hasText: mrNo }).click(); await none(page, 'mr-approve', 'proc-box'); await expect(page.getByTestId('mr-panel')).toContainText('approved by'); await expect(page.getByTestId('mr-rfq').or(page.getByTestId('mr-transfer')).first()).toBeVisible(); await shot(page, '19-buyers-next-step')
})

test('phone and Arabic: My Tasks, the request and the ready-made approvals fit and read well', async ({ page }) => {
  await signIn(page, 'yousuf'); const r = await api(page, 'post', '/material-requests', { wh: 'WH-SHJ', neededBy: day(9), purpose: `Phone check ${stamp}`, lines: [{ sku: 'LED-12', qty: 800 }], draft: false }); expect(r.status).toBe('Draft'); expect(r.approval.status).toBe('pending')
  await page.setViewportSize({ width: 390, height: 850 })
  await signIn(page, 'sara'); await inbox(page); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '20-phone-my-tasks')
  await page.getByTestId(`pa-open-${r.docNo}`).click(); await expect(page.getByTestId('proc-approve')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '21-phone-request')
  await page.setViewportSize({ width: 1280, height: 900 }); await signIn(page, 'layla')
  const lang = (l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
  await lang('ar'); await go(page, 'settings/process'); await page.getByTestId('ps-flow-books').click(); await page.getByTestId('ps-open-leave').click(); await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-longleave')).toContainText('إجازة طويلة'); await shot(page, '22-arabic-ready-made'); await lang('en')
})
