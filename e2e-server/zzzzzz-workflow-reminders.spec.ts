import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, step 2D (23 Dec): reminders, working hours and holidays. Set by Layla (Owner) in Canvas, Simple and the
   Working hours panel; Salma (auditor) may only look, Finance and Sales do not have the screen. Real orders of Dubai and
   Sharjah: who is reminded, by when it must be decided, and how a holiday or a branch's own hours move that. */
const PW = 'Profix-e2e-2026', OWN_PW = 'Copper-meadow-2041'
/** Users this file makes: a branch manager, and an auditor whose role may only look at Settings. */
const MADE: Record<string, string> = { omar: 'omar.wf@marwacoast.example', salma: 'salma.wf@marwacoast.example' }
const mail = (who: string) => MADE[who] ?? `${who}@marwacoast.example`, pw = (who: string) => MADE[who] ? OWN_PW : PW
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Doc { id: string; docNo: string; approval?: { status: string; message: string; rule: string; sides?: { who: string; done: boolean }[] }; actions: string[] }
interface Rule { id: string; name: string; gate: string; active: boolean; conditions: Record<string, unknown>; levels: { roles: string[]; positions?: string[]; need: string; with?: true }[] }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(mail(who)); await page.getByTestId('login-password').fill(pw(who)); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: pw(who) } })).status()).toBe(200) }
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publishApi = async (page: Page, definition: object, tpl = 'pt-sales') => { await page.request.get('/api/process/setup'); await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: 'browser test' }) }
interface Tpl { id: string; flow: string; scopeKind: string; branchId: string | null; live?: { definition: { approvals?: Rule[]; rules?: Record<string, unknown> } }; draft?: { definition: { approvals?: Rule[]; rules?: Record<string, unknown> } } }
const tpls = async (page: Page) => ((await (await page.request.get('/api/process/setup')).json()) as { templates: Tpl[] }).templates
const tplById = async (page: Page, id: string) => (await tpls(page)).find(t => t.id === id)!
const order = (page: Page, qty: number, wh = 'WH-DXB-MAIN') => call<Doc>(page, '/sales-orders', { customerId: CUST, wh, lines: [{ sku: 'LED-18', qty }] })
const canvas = async (page: Page, doc = 'sales_order') => { await page.goto('/#/settings/process'); await page.reload(); await page.getByTestId('ps-view-canvas').click(); await page.getByTestId(`ps-doc-${doc}`).click(); await expect(page.getByTestId('cv-free')).toBeVisible(); await page.waitForTimeout(400) }
const publish = async (page: Page, note: string) => { await page.getByTestId('ps-publish').first().click(); await page.getByTestId('ps-publish-note').fill(note); await page.getByTestId('ps-publish-save').click(); await expect(page.getByText(`“${note}”`)).toBeVisible() }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** Who the branch manager of every branch is; nobody puts it back as the sample has it. */
const managers = async (page: Page, who: string | null, only = ['BR-DXB', 'BR-AUH', 'BR-SHJ']) => {
  const id = who && ((await (await page.request.get('/api/users')).json()) as { id: string; email: string }[]).find(u => u.email === mail(who))!.id
  await call(page, '/process/people', { branches: only.map(b => ({ id: b, managerId: id })) }, 'put')
}
let CUST = ''

test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
const lv = (x: object) => ({ name: '', need: 'any', roles: [], users: [], ...x }), BM = lv({ positions: ['branch_manager'] }), FIN = lv({ roles: ['finance'] }), OWN = lv({ roles: ['owner'] }), beside = (x: object) => ({ ...x, with: true })
const rule = (levels: object[], extra: object = {}) => ({ approvals: [{ id: 'rem', name: 'Large orders', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 500 }, separate: true, levels, ...extra }] })
const seen = async (page: Page, id: string) => (await (await page.request.get(`/api/sales-orders/${id}`)).json()) as Doc
const sent = async (page: Page, qty = 20) => { const d = await order(page, qty); await call(page, '/approvals', { docType: 'sales_order', docId: d.id }); return d }
const tasks = async (page: Page, tab = 'mine') => { await page.goto('/#/reports/approvals'); await page.reload(); await page.getByTestId(`pa-tab-${tab}`).click(); await page.waitForTimeout(500) }
const openOrder = async (page: Page, no: string) => { await page.goto('/#/sales/orders'); await page.reload(); const at = page.getByTestId('branch-select'); await expect(page.getByTestId('user-menu')).toBeVisible(); if (await at.count()) await at.selectOption({ label: 'Dubai' }); await page.getByRole('row', { name: new RegExp(no) }).first().click(); await expect(page.getByTestId('proc-box')).toBeVisible() }

// a branch manager for Dubai, a customer, and the standard flow; each test then sets what it starts from
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await as(page, 'layla')
  await call(page, '/roles/setup_auditor', { name: 'Setup Auditor', perms: { settings: ['view'], sales: ['view'] } }, 'put')
  for (const [who, name, roleId] of [['omar', 'Omar Farouk', 'branch_manager'], ['salma', 'Salma Idris', 'setup_auditor']] as const) {
    if (((await (await page.request.get('/api/users')).json()) as { email: string }[]).some(u => u.email === mail(who))) continue
    await call(page, '/users', { email: mail(who), name, roleId, branches: ['BR-DXB'], password: 'Temp-pass-2026' })
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: 'Temp-pass-2026' } })).status()).toBe(200)
    await call(page, '/auth/change-password', { current: 'Temp-pass-2026', next: OWN_PW })
    await as(page, 'layla')
  }
  CUST = (await call<{ id: string }>(page, '/customers', { name: `Harbour Trading ${Date.now() % 100000}`, creditLimit: 500000 })).id
  await managers(page, 'omar'); await publishApi(page, {}); await page.close()
})

interface Cal { active: boolean; version: number; hours: ({ from: string; to: string } | null)[]; branches: { branchId: string; hours: Cal['hours'] }[]; holidays: { name: string; from: string; to: string; branchId: string | null }[] }
const cal = async (page: Page) => ((await (await page.request.get('/api/process/setup')).json()) as { calendar: Cal }).calendar
const ALWAYS = Array.from({ length: 7 }, () => ({ from: '00:00', to: '24:00' })), WEEK = [null, ...Array.from({ length: 5 }, () => ({ from: '09:00', to: '18:00' })), null]
const setCal = async (page: Page, b: Partial<Cal>) => call(page, '/process/calendar', { active: false, hours: WEEK, branches: [], holidays: [], ...b, version: (await cal(page)).version }, 'put')
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(Date.now() + n * 86_400_000))
const notes = async (page: Page, no: string) => (await (await page.request.get('/api/notifications')).json() as { rows: { event: string; docNo: string; title: string }[] }).rows.filter(x => x.docNo === no && x.event === 'approval.reminder')
const due = (page: Page, no: string) => page.getByTestId(`pa-due-${no}`)
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); await setCal(page, {}); await publishApi(page, {}); await page.close() })

test('Canvas: set a reminder, what is refused, test it, publish; Simple says the same', async ({ page }) => {
  await signIn(page, 'layla'); await setCal(page, {}); await publishApi(page, rule([FIN, OWN])); await canvas(page)
  await page.getByTestId('cv-level-Large orders-1').click(); await expect(page.getByTestId('ps-level-every-1')).toHaveCount(0); await expect(page.getByTestId('ps-level-hours-1')).toHaveCount(0)
  await page.getByTestId('ps-level-remind-1').fill('24'); await page.getByTestId('ps-level-every-1').fill('8'); await page.getByTestId('ps-level-esc-1').fill('20'); await page.getByTestId('ps-level-escto-1').selectOption('r:owner')
  await expect(page.getByTestId('cv-problem').first()).toContainText('he first reminder must come before it escalates'); await expect(page.getByTestId('ps-save')).toBeDisabled(); await page.getByTestId('ps-level-remind-1').scrollIntoViewIfNeeded(); await shot(page, '2d-01-owner-reminder-too-late')
  await page.getByTestId('ps-level-esc-1').fill('48'); await expect(page.getByTestId('cv-check')).toHaveText('No problems'); await expect(page.getByTestId('ps-level-hours-1')).toContainText('Every hour of every day')
  await expect(page.getByTestId('cv-level-Large orders-1')).toContainText('Reminder after 24 h · Late after 48 h'); await shot(page, '2d-02-owner-reminder-set')
  await page.getByTestId('cv-side-close').click(); await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-amount').fill('9000'); await page.getByTestId('ps-t-run').click()
  await expect(page.getByTestId('ps-t-gate-sales_order')).toContainText('reminder after 24 h, then every 8 h · escalates after 48 h to Owner'); await shot(page, '2d-03-owner-test'); await page.getByTestId('ps-panel-close').click()
  await publish(page, 'Remind Finance after a day')
  const l = (await tplById(page, 'pt-sales')).live!.definition.approvals![0]!.levels as { remindAfterHours?: number; remindEveryHours?: number }[]
  expect([l[0]!.remindAfterHours, l[0]!.remindEveryHours, l[1]!.remindAfterHours]).toEqual([24, 8, undefined])
  await page.getByTestId('ps-view-simple').click(); await page.getByTestId('ps-open-sales_order').click()
  await expect(page.getByTestId('ps-rule-list').locator('ol li').first()).toContainText('reminder after 24 h and every 8 h, escalates after 48 h to Owner'); await shot(page, '2d-04-owner-simple')
  // taking the first reminder away takes the repeats with it
  await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-view-canvas').click(); await page.getByTestId('cv-level-Large orders-1').click(); await page.getByTestId('ps-level-remind-1').fill(''); await expect(page.getByTestId('ps-level-every-1')).toHaveCount(0)
  await page.getByTestId('ps-save').first().click(); await expect.poll(async () => ((await tplById(page, 'pt-sales')).draft?.definition.approvals?.[0]!.levels[0] as { remindEveryHours?: number } | undefined)?.remindEveryHours ?? 'none').toBe('none')
})

test('Working hours panel: week, a branch of its own, holidays; mistakes are named; saved and read back', async ({ page }) => {
  await signIn(page, 'layla'); await setCal(page, {}); await page.goto('/#/settings/process'); await page.reload(); await page.getByTestId('ps-calendar').click()
  await expect(page.getByTestId('ps-cal-active')).not.toBeChecked(); await expect(page.getByTestId('ps-cal-save')).toBeDisabled(); await expect(page.getByTestId('ps-cal-week')).toHaveCount(0); await shot(page, '2d-05-owner-hours-off')
  await page.getByTestId('ps-cal-active').check(); await expect(page.getByTestId('ps-cal-note')).toContainText('24 working hours')
  await page.getByTestId('ps-cal-week-to-5').selectOption('12:00'); await page.getByTestId('ps-cal-week-on-6').check(); await expect(page.getByTestId('ps-cal-week-from-6')).toHaveValue('09:00')
  // a day never ends before it starts
  await page.getByTestId('ps-cal-week-from-6').selectOption('19:00'); await expect(page.getByTestId('ps-cal-week-to-6')).toHaveValue('19:30')
  await page.getByTestId('ps-cal-own-BR-SHJ').or(page.getByTestId('ps-cal-own-SHJ')).check(); const shj = page.locator('.ps-cal-branch .ps-week').first()
  for (const d of [1, 2, 3, 4, 5, 6]) await shj.locator('input[type=checkbox]').nth(d - 1).uncheck()
  await expect(page.getByTestId('ps-cal-problems')).toContainText('Choose at least one working day for'); await expect(page.getByTestId('ps-cal-save')).toBeDisabled(); await shot(page, '2d-06-owner-hours-branch-problem')
  await shj.locator('input[type=checkbox]').nth(6).check(); await expect(page.getByTestId('ps-cal-problems')).toHaveCount(0)
  await page.getByTestId('ps-cal-add').click(); await expect(page.getByTestId('ps-cal-problems')).toContainText('Give every holiday a name'); await page.getByTestId('ps-cal-name-0').fill('Eid Al Fitr'); await page.getByTestId('ps-cal-from-0').fill('2027-03-10'); await expect(page.getByTestId('ps-cal-to-0')).toHaveValue('2027-03-10'); await page.getByTestId('ps-cal-to-0').fill('2027-03-12')
  await page.getByTestId('ps-cal-add').click(); await page.getByTestId('ps-cal-name-1').fill('Stock count'); await page.getByTestId('ps-cal-from-1').fill('2027-01-04'); await page.getByTestId('ps-cal-branch-1').selectOption({ label: 'Sharjah' }); await page.getByTestId('ps-cal-add').scrollIntoViewIfNeeded(); await shot(page, '2d-07-owner-holidays')
  await page.getByTestId('ps-cal-save').click(); await expect(page.getByText('Working hours saved.')).toBeVisible(); await expect(page.getByTestId('ps-cal-save')).toBeDisabled()
  const c = await cal(page); expect(c.active).toBe(true); expect(c.hours[5]).toEqual({ from: '09:00', to: '12:00' }); expect(c.hours[0]).toBeNull(); expect(c.branches).toHaveLength(1); expect(c.branches[0]!.hours.filter(Boolean)).toHaveLength(1); expect(c.holidays.map(h => [h.name, h.from, h.to, h.branchId])).toEqual([['Stock count', '2027-01-04', '2027-01-04', 'BR-SHJ'], ['Eid Al Fitr', '2027-03-10', '2027-03-12', null]])
  await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-calendar').click(); await expect(page.getByTestId('ps-cal-name-0')).toHaveValue('Stock count'); await page.getByTestId('ps-cal-del-0').click(); await page.getByTestId('ps-cal-save').click(); await expect.poll(async () => (await cal(page)).holidays.length).toBe(1)
  await expect(page.getByTestId('ps-calendar-panel')).toBeVisible()
  // phone, dark and Arabic
  await page.setViewportSize({ width: 390, height: 844 }); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '2d-08-owner-phone'); await page.getByTestId('ps-cal-holidays').scrollIntoViewIfNeeded(); await shot(page, '2d-09-owner-phone-holidays')
  const over = await page.getByTestId('ps-calendar-panel').evaluate(el => { const b = el.querySelector('.ps-panel-body') ?? el; return b.scrollWidth - b.clientWidth }); expect(over).toBeLessThanOrEqual(0)
})

test('who may look and who may change: an auditor read only, Finance, Sales, Warehouse and HR not at all', async ({ page }) => {
  await as(page, 'layla'); await setCal(page, { active: true, holidays: [{ name: 'Eid Al Fitr', from: '2027-03-10', to: '2027-03-12', branchId: null }] })
  for (const who of ['salma']) {
    await signIn(page, who); await page.goto('/#/settings/process'); await page.reload(); await page.getByTestId('ps-calendar').click()
    await expect(page.getByTestId('ps-cal-active')).toBeDisabled(); await expect(page.getByTestId('ps-cal-week-from-1')).toBeDisabled(); await expect(page.getByTestId('ps-cal-name-0')).toBeDisabled(); await expect(page.getByTestId('ps-cal-save')).toHaveCount(0); await expect(page.getByTestId('ps-cal-add')).toHaveCount(0); await expect(page.getByTestId('ps-cal-del-0')).toHaveCount(0)
    await shot(page, `2d-10-${who}-read-only`)
  }
  for (const who of ['aisha', 'yousuf', 'mariam', 'omar', 'salma', 'arjun']) { await as(page, who); expect((await page.request.put('/api/process/calendar', { data: { active: false, hours: WEEK, version: 0 } })).status(), who).toBe(403) }
  for (const who of ['aisha', 'arjun']) { await signIn(page, who); await page.goto('/#/settings/process'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.waitForTimeout(1200); await expect(page.getByTestId('ps-calendar')).toHaveCount(0); await shot(page, `2d-11-${who}-cannot-open`) }
})

test('a real order: Finance is reminded in the bell, not Sales or the Owner; decided, nothing more comes and the buttons go', async ({ page }) => {
  test.setTimeout(150_000)
  await as(page, 'layla'); await setCal(page, {}); await publishApi(page, rule([lv({ roles: ['finance'], remindAfterHours: 0.01, escalateAfterHours: 24, escalateToRole: 'owner' })]))
  await as(page, 'aisha'); const d = await sent(page)
  await signIn(page, 'aisha'); await openOrder(page, d.docNo); await expect(page.getByTestId('proc-due')).toContainText('To be decided by'); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await shot(page, '2d-12-sales-order-waiting')
  await page.waitForTimeout(37_000)
  await signIn(page, 'arjun'); await tasks(page); await expect(due(page, d.docNo)).toContainText('decide by'); await shot(page, '2d-13-finance-my-tasks')
  const mine = await notes(page, d.docNo); expect(mine.map(x => x.title)).toEqual([`Reminder: Sales order ${d.docNo} still needs approval`])
  await page.reload(); await page.getByTestId('notif-btn').click(); await expect(page.getByText(`Reminder: Sales order ${d.docNo} still needs approval`).first()).toBeVisible(); await shot(page, '2d-14-finance-bell'); await page.keyboard.press('Escape')
  for (const who of ['aisha', 'layla', 'omar', 'yousuf', 'mariam']) { await as(page, who); expect(await notes(page, d.docNo), who).toEqual([]) }
  await signIn(page, 'arjun'); await openOrder(page, d.docNo); await page.getByTestId('proc-approve').click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'approved'); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await expect(page.getByTestId('proc-due')).toHaveCount(0); await shot(page, '2d-15-finance-approved')
  await tasks(page); expect(await notes(page, d.docNo)).toHaveLength(1)
})

test('working hours move the time to decide: a holiday in Dubai only, with Sharjah going on; no reminder on a holiday', async ({ page }) => {
  test.setTimeout(150_000)
  await as(page, 'layla'); await setCal(page, { active: true, hours: ALWAYS, holidays: [{ name: 'Office closed', from: day(-1), to: day(2), branchId: 'BR-DXB' }] })
  await publishApi(page, rule([lv({ roles: ['finance'], remindAfterHours: 0.01, escalateAfterHours: 10, escalateToRole: 'owner' })]))
  await as(page, 'aisha'); const dxb = await sent(page); await as(page, 'layla'); const shj = await order(page, 20, 'WH-SHJ'); await call(page, '/approvals', { docType: 'sales_order', docId: shj.id })
  await page.waitForTimeout(37_000)
  await signIn(page, 'arjun'); await tasks(page)
  const at = async (no: string) => (await due(page, no).textContent())!, [x, y] = [await at(dxb.docNo), await at(shj.docNo)]
  const words = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })
  expect(x).toContain(words(day(3))); expect(x).toContain('10:00'); expect(x).not.toBe(y); await shot(page, '2d-16-finance-holiday-in-dubai')
  expect(await notes(page, dxb.docNo)).toEqual([]); expect(await notes(page, shj.docNo)).toHaveLength(1)
  // the holiday is taken away: the clock runs again for the order already waiting
  await as(page, 'layla'); await setCal(page, { active: true, hours: ALWAYS }); await as(page, 'arjun'); await page.request.get('/api/approvals/tasks'); expect(await notes(page, dxb.docNo)).toHaveLength(1)
})

test('approvals at the same time each show their own time; Arabic and dark', async ({ page }) => {
  await as(page, 'layla'); await setCal(page, {}); await publishApi(page, rule([lv({ roles: ['finance'], remindAfterHours: 2, escalateAfterHours: 5, escalateToRole: 'owner' }), beside(lv({ positions: ['branch_manager'], remindAfterHours: 3 })), OWN]))
  await as(page, 'aisha'); const d = await sent(page)
  await signIn(page, 'omar'); await openOrder(page, d.docNo); await expect(page.getByTestId('proc-side-1')).toContainText('decide by'); await expect(page.getByTestId('proc-side-2')).toContainText('waiting'); await expect(page.getByTestId('proc-side-2')).not.toContainText('decide by'); await shot(page, '2d-17-branch-manager-two-sides')
  await as(page, 'arjun'); const rid = ((await (await page.request.get('/api/approvals?scope=mine')).json()) as { id: string; docNo: string }[]).find(r => r.docNo === d.docNo)!.id; await call(page, `/approvals/${rid}/approve`)
  await openOrder(page, d.docNo); await expect(page.getByTestId('proc-side-1')).not.toContainText('decide by')
  await as(page, 'layla'); await setCal(page, { active: true, holidays: [{ name: 'عيد الفطر', from: '2027-03-10', to: '2027-03-12', branchId: null }] })
  await signIn(page, 'layla'); await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.goto('/#/settings/process'); await page.reload()
  await page.getByTestId('ps-calendar').click(); await expect(page.getByTestId('ps-calendar-panel')).toContainText('ساعات العمل والعطلات'); await shot(page, '2d-18-owner-arabic-dark')
})
