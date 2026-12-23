import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, step 2C (23 Dec): approvals asked at the same time. Set on the Canvas and in Simple, then real documents:
   Aisha (Sales, Dubai and Abu Dhabi) sends orders, Arjun (Finance) and Omar (Branch Manager, Dubai) are asked together and
   Layla (Owner) after both; Yousuf (Warehouse, Sharjah) and Mariam (HR) see none of it. Phone, dark and Arabic. */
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
const levelsOn = async (page: Page, rule: string) => { const c = page.locator(`[data-testid^="cv-level-${rule}-"] b`); return c.allTextContents() }
/** Pick a step up with the mouse and let it go in the middle of another place. */
const dragTo = async (page: Page, from: string, to: string) => {
  const a = (await page.getByTestId(from).boundingBox())!, b = (await page.getByTestId(to).boundingBox())!
  const x = a.x + a.width / 2, y = a.y + a.height / 2, tx = b.x + b.width / 2, ty = b.y + b.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + tx) / 2, (y + ty) / 2, { steps: 6 }); await page.mouse.move(tx, ty, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(350)
}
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
const rule = (levels: object[], extra: object = {}) => ({ approvals: [{ id: 'side', name: 'Large orders', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 500 }, separate: true, levels, ...extra }] })
const BOTH = rule([FIN, beside(BM), OWN])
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

test('Canvas: add an approval at the same time, see the two come together, and publish; Simple says the same', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, rule([FIN, OWN])); await canvas(page)
  await expect(page.locator('.cv-join')).toHaveCount(0); await shot(page, '2c-01-owner-before')
  await page.getByTestId('cv-add-beside-side-0').click()
  await expect.poll(() => levelsOn(page, 'Large orders')).toEqual(['Finance Manager', 'Choose who approves', 'Owner'])
  await expect(page.getByTestId('cv-join-Large orders')).toBeVisible(); await expect(page.getByTestId('cv-side')).toContainText('Approval 1b'); await expect(page.getByTestId('ps-level-with-2')).toHaveValue('with')
  await expect(page.getByTestId('cv-problem').first()).toContainText('Choose at least one approver'); await expect(page.getByTestId('ps-save')).toBeDisabled(); await shot(page, '2c-02-owner-added-to-finish')
  await page.getByTestId('ps-level-pos-2-branch_manager').check(); await expect(page.getByTestId('cv-check')).toHaveText('No problems')
  const a = (await page.getByTestId('cv-level-Large orders-1').boundingBox())!, b = (await page.getByTestId('cv-level-Large orders-2').boundingBox())!, c = (await page.getByTestId('cv-level-Large orders-3').boundingBox())!
  expect(Math.abs(a.x - b.x)).toBeLessThan(2); expect(b.y).toBeGreaterThan(a.y + a.height); expect(c.x).toBeGreaterThan(a.x + a.width)
  await page.getByTestId('cv-side-close').click(); await expect(page.getByTestId('cv-overview')).toContainText('At the same time: Finance Manager + Branch manager then Owner'); await shot(page, '2c-03-owner-side-by-side')
  await page.locator('.react-flow__node[data-id^="join:"]').click(); await expect(page.getByTestId('cv-side')).toContainText('goes on when all of them have approved'); await expect(page.getByTestId('cv-remove')).toHaveCount(0); await shot(page, '2c-04-owner-come-together')
  // Test a document lights both sides
  await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-amount').fill('9000'); await page.getByTestId('ps-t-run').click()
  await expect(page.getByTestId('ps-t-gate-sales_order')).toContainText('At the same time: Finance Manager + Branch manager'); await expect(page.getByTestId('ps-t-gate-sales_order').locator('li')).toHaveCount(2); await shot(page, '2c-05-owner-test-in-words'); await page.getByTestId('ps-panel-close').click()
  await expect(page.locator('.cv-level.path')).toHaveCount(3); await expect(page.locator('.cv-join.path')).toHaveCount(1); await shot(page, '2c-06-owner-tested-way')
  await publish(page, 'Finance and the branch manager together')
  expect((await tplById(page, 'pt-sales')).live!.definition.approvals![0]!.levels.map(l => !!l.with)).toEqual([false, true, false])
  await page.getByTestId('ps-view-simple').click(); await page.getByTestId('ps-open-sales_order').click(); await expect(page.getByTestId('ps-rule-list').locator('ol li')).toHaveText(['At the same time: Finance Manager + Branch manager', 'Owner']); await shot(page, '2c-07-owner-simple-list')
})

test('Canvas: drag, buttons and keyboard keep who is asked with whom; undo brings it back', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, BOTH); await canvas(page)
  const say = async () => page.getByTestId('cv-overview').locator('.cv-words li').first().textContent().then(x => x!.split('→')[1]!.trim())
  const is = async (w: string) => { if (await page.getByTestId('cv-side-close').count()) await page.getByTestId('cv-side-close').click(); await expect.poll(say).toBe(w) }
  const start = 'At the same time: Finance Manager + Branch manager then Owner', back = async () => { await page.getByTestId('cv-undo').click(); await is(start) }
  await is(start)
  // the palette onto the + under a card
  await page.getByTestId('cv-new-level').dragTo(page.getByTestId('cv-add-beside-side-2')); await is(`${start.replace(' then Owner', '')} then At the same time: Owner + ?`); await shot(page, '2c-08-owner-two-pairs'); await back()
  // hardly moved: nothing changes
  const a = (await page.getByTestId('cv-level-Large orders-2').boundingBox())!; await page.mouse.move(a.x + 40, a.y + 30); await page.mouse.down(); await page.mouse.move(a.x + 52, a.y + 38, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(300); await is(start)
  await dragTo(page, 'cv-level-Large orders-3', 'cv-add-beside-side-1'); await is('At the same time: Finance Manager + Branch manager + Owner'); await back()
  await dragTo(page, 'cv-level-Large orders-2', 'cv-add-level-side-0'); await is('Branch manager then Finance Manager then Owner'); await back()
  await page.getByTestId('cv-level-Large orders-1').click(); await page.getByTestId('cv-move-on').click(); await is('Branch manager then Finance Manager then Owner'); await back()
  await page.getByTestId('cv-level-Large orders-3').click(); await expect(page.getByTestId('cv-move-on')).toHaveCount(0); await page.getByTestId('cv-move-back').click(); await is('Owner then At the same time: Finance Manager + Branch manager'); await back()
  await page.getByTestId('cv-level-Large orders-1').click(); await page.keyboard.press('Delete'); await is('Branch manager then Owner'); await back()
  await page.getByTestId('cv-level-Large orders-2').click(); await page.getByTestId('cv-twin').click(); await is('At the same time: Finance Manager + Branch manager + Branch manager then Owner'); await back()
  await page.getByTestId('cv-level-Large orders-2').click(); await page.getByTestId('ps-level-with-2').selectOption('after'); await is('Finance Manager then Branch manager then Owner'); await back()
  await page.getByTestId('cv-level-Large orders-1').click(); await expect(page.getByTestId('ps-level-with-1')).toHaveCount(0)
  // five in all: the + under the cards goes, and the bar says why
  await page.getByTestId('cv-level-Large orders-2').click(); await page.getByTestId('cv-beside').click(); await page.getByTestId('cv-beside').click(); await expect(page.locator('.cv-beside')).toHaveCount(0)
  await page.getByTestId('cv-new-level').click(); await expect(page.locator('.toast').last()).toContainText('A rule can have 5 approvals'); await shot(page, '2c-09-owner-five-in-all')
})

test('Simple: the same choice in the rule popup', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, rule([FIN])); await page.goto('/#/settings/process'); await page.reload(); await page.getByTestId('ps-open-sales_order').click(); await page.getByTestId('ps-rule-edit-Large orders').click()
  await expect(page.getByTestId('ps-level-with-1')).toHaveCount(0); await page.getByTestId('ps-level-add').click(); await expect(page.getByTestId('ps-level-with-2')).toHaveValue('after')
  await page.getByTestId('ps-level-pos-2-branch_manager').check(); await page.getByTestId('ps-level-with-2').selectOption('with'); await expect(page.getByTestId('ps-level-2')).toContainText('Level 1b'); await page.getByTestId('ps-level-2').scrollIntoViewIfNeeded(); await shot(page, '2c-10-owner-simple-popup')
  await page.getByTestId('ps-rule-save').click(); await expect(page.getByTestId('ps-rule-list').locator('ol li')).toHaveText(['At the same time: Finance Manager + Branch manager']); await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-save').first().click(); await expect(page.getByTestId('ps-publish').first()).toBeVisible(); await publish(page, 'Together, from Simple')
  expect((await tplById(page, 'pt-sales')).live!.definition.approvals![0]!.levels[1]).toMatchObject({ with: true, positions: ['branch_manager'] })
})

test('a real order: Finance and Omar are asked at once, in either order, then the Owner; each button goes once used', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, BOTH); await signIn(page, 'aisha')
  expect((await order(page, 5)).approval, 'below the amount').toBeUndefined()
  const d = await order(page, 20)
  await openOrder(page, d.docNo); await expect(page.getByTestId('proc-message')).toContainText('Needs Finance Manager and Branch manager (Omar Farouk) approval'); await page.getByTestId('proc-submit').click()
  await expect(page.getByTestId('proc-sides').locator('li')).toHaveCount(2); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await expect(page.getByTestId('proc-withdraw')).toBeVisible(); await shot(page, '2c-11-sales-waits-for-both')
  for (const who of ['layla', 'arjun', 'omar']) { await signIn(page, who); await tasks(page); await expect(page.getByTestId(`pa-row-${d.docNo}`), who).toHaveCount(who === 'layla' ? 0 : 1) }
  await shot(page, '2c-12-branch-manager-my-tasks')
  await page.getByTestId(`pa-approve-${d.docNo}`).click(); await expect(page.locator('.toast').last()).toContainText(`${d.docNo} approved by you. It still waits for Finance Manager.`); await expect(page.getByTestId(`pa-row-${d.docNo}`)).toHaveCount(0)
  await openOrder(page, d.docNo); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await expect(page.getByTestId('proc-side-2')).toHaveText(/Branch manager \(Omar Farouk\) approved$/); await shot(page, '2c-13-branch-manager-done')
  await signIn(page, 'arjun'); await tasks(page); await expect(page.getByTestId(`pa-given-${d.docNo}`)).toContainText('Omar Farouk'); await openOrder(page, d.docNo); await shot(page, '2c-14-finance-decides')
  await page.getByTestId('proc-approve').click(); await expect(page.getByTestId('proc-message')).toContainText('Waiting for Owner approval'); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await expect(page.getByTestId('proc-sides')).toHaveCount(0)
  await signIn(page, 'layla'); await tasks(page); await page.getByTestId(`pa-trail-${d.docNo}`).click(); await expect(page.getByTestId('pa-steps').locator('li')).toHaveCount(2); await expect(page.getByTestId('pa-steps')).toContainText('Level 1, Finance Manager'); await shot(page, '2c-15-owner-trail')
  await page.getByTestId(`pa-approve-${d.docNo}`).click(); await expect(page.getByTestId(`pa-row-${d.docNo}`)).toHaveCount(0)
  await signIn(page, 'aisha'); await openOrder(page, d.docNo); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'approved'); await page.getByTestId('proc-next').click(); await expect(page.getByTestId('proc-box')).toHaveCount(0); expect((await seen(page, d.id)).actions).not.toContain('confirm'); await shot(page, '2c-16-sales-confirmed')
  await as(page, 'layla'); if (!(await (await page.request.get('/api/items?q=SRV-FIT')).text()).includes('SRV-FIT')) await call(page, '/items', { sku: 'SRV-FIT', name: 'Fitting on site', kind: 'service', uom: 'PCS', brand: 'Generic', salePrice: '150' })
  // the other way round, with a service that is not kept in stock: Finance first
  await as(page, 'aisha'); const e = await call<Doc>(page, '/sales-orders', { customerId: CUST, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 13 }, { sku: 'SRV-FIT', qty: 1 }] }); await call(page, '/approvals', { docType: 'sales_order', docId: e.id }); await as(page, 'arjun'); const rid = ((await (await page.request.get('/api/approvals/tasks?box=mine')).json()) as { rows: { id: string; docId: string }[] }).rows.find(r => r.docId === e.id)!.id
  expect((await call<{ waitingFor?: string }>(page, `/approvals/${rid}/approve`)).waitingFor).toContain('Omar'); expect((await page.request.post(`/api/approvals/${rid}/approve`, { data: {} })).status()).toBe(409)
  await as(page, 'omar'); await call(page, `/approvals/${rid}/approve`); expect((await seen(page, e.id)).approval!.message).toContain('Waiting for Owner')
})

test('sent back by one while the other has approved; moved to another person; other branches and roles', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, rule([FIN, beside(BM)])); await as(page, 'aisha'); const d = await sent(page), m = await sent(page, 30)
  await signIn(page, 'arjun'); await tasks(page); await page.getByTestId(`pa-approve-${d.docNo}`).click(); await expect(page.getByTestId(`pa-row-${d.docNo}`)).toHaveCount(0)
  await signIn(page, 'omar'); await tasks(page); await page.getByTestId(`pa-back-${d.docNo}`).click(); await page.getByTestId('pa-reason').fill('Delivery date is missing'); await page.getByTestId('pa-reason-save').click(); await expect(page.getByTestId(`pa-row-${d.docNo}`)).toHaveCount(0)
  await signIn(page, 'aisha'); await tasks(page, 'returned'); await expect(page.getByTestId(`pa-row-${d.docNo}`)).toContainText('Delivery date is missing'); await shot(page, '2c-17-sales-returned')
  await openOrder(page, d.docNo); await page.getByTestId('proc-submit').click(); await expect(page.getByTestId('proc-sides').locator('li.done')).toHaveCount(0)
  // an administrator moves one of the two; the other stays
  await signIn(page, 'layla'); await tasks(page, 'all'); await page.getByTestId(`pa-reassign-${m.docNo}`).click(); await page.getByTestId('pa-reassign-to').selectOption({ label: 'Mariam Saeed' }).catch(async () => { await page.getByTestId('pa-reassign-to').selectOption({ index: 1 }) }); await page.getByTestId('pa-reassign-why').fill('Omar is on leave')
  await expect(page.getByTestId('pa-reassign-save')).toBeDisabled(); await page.getByTestId('pa-reassign-side').selectOption('2'); await shot(page, '2c-18-owner-moves-one'); await page.getByTestId('pa-reassign-save').click(); await expect(page.getByTestId('pa-reassign-save')).toHaveCount(0)
  await as(page, 'omar'); expect((await seen(page, m.id)).actions).not.toContain('approve'); await as(page, 'arjun'); expect((await seen(page, m.id)).actions).toContain('approve')
  // Warehouse and HR (unless it was moved to them) have no approval here; Sharjah does not see a Dubai order
  await as(page, 'yousuf'); expect((await page.request.get(`/api/sales-orders/${m.id}`)).status()).not.toBe(200)
  // Abu Dhabi: Omar cannot see it, so the Owner is asked in his place, beside Finance
  await as(page, 'aisha');
  const x = await order(page, 20, 'WH-AUH-MUS'); await call(page, '/approvals', { docType: 'sales_order', docId: x.id })
  await as(page, 'layla'); expect((await seen(page, x.id)).actions).toContain('approve'); await as(page, 'arjun'); expect((await seen(page, x.id)).actions).toContain('approve')
})

test('a role that may only look, phone, Arabic and dark', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, BOTH); await as(page, 'aisha'); const d = await sent(page)
  await signIn(page, 'salma'); await canvas(page); await expect(page.locator('.cv-plus')).toHaveCount(0); await expect(page.getByTestId('cv-join-Large orders')).toBeVisible(); await shot(page, '2c-19-auditor-looks-only')
  await signIn(page, 'arjun'); await page.setViewportSize({ width: 390, height: 844 }); await tasks(page); expect(await wide(page)).toBeLessThanOrEqual(1); await openOrder(page, d.docNo); await page.getByTestId('proc-sides').scrollIntoViewIfNeeded(); expect(await wide(page)).toBeLessThanOrEqual(1); await shot(page, '2c-20-phone-order')
  await signIn(page, 'layla'); await canvas(page); await page.getByTestId('cv-chart').scrollIntoViewIfNeeded(); await shot(page, '2c-21-phone-chart')
  await page.setViewportSize({ width: 1366, height: 900 }); await canvas(page); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await page.getByTestId('cv-level-Large orders-2').click(); await expect(page.getByTestId('ps-level-with-2')).toContainText('في الوقت نفسه'); expect(await wide(page)).toBeLessThanOrEqual(1); await shot(page, '2c-22-arabic-chart')
  await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await canvas(page); await page.getByTestId('cv-level-Large orders-2').click(); await shot(page, '2c-23-dark-chart'); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click()
})

test('the standard flow is put back: orders go ahead as before', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, {}); await managers(page, null); await as(page, 'aisha')
  expect((await order(page, 100)).approval).toBeUndefined()
})
