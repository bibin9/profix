import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, step 2B (23 Dec): the Canvas view next to the Simple view, and the ready-made approvals. Both views
   change the same approval rules. Walked as Layla (Owner), Omar (Branch Manager, Dubai), Arjun (Finance), Salma (an auditor role that may only look at Settings),
   Aisha (Sales, Dubai and Abu Dhabi), Yousuf (Warehouse), Mariam (HR). Desktop, phone, dark and Arabic. Screenshots go to
   SHOTS_DIR. The standard flow is put back at the end. */
const PW = 'Profix-e2e-2026', OWN_PW = 'Copper-meadow-2041'
/** Users this file makes: a branch manager, and an auditor whose role may only look at Settings. */
const MADE: Record<string, string> = { omar: 'omar.wf@marwacoast.example', salma: 'salma.wf@marwacoast.example' }
const mail = (who: string) => MADE[who] ?? `${who}@marwacoast.example`, pw = (who: string) => MADE[who] ? OWN_PW : PW
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Doc { id: string; docNo: string; approval?: { status: string; message: string; rule: string }; actions: string[] }
interface Rule { id: string; name: string; gate: string; active: boolean; conditions: Record<string, unknown>; levels: { roles: string[]; positions?: string[]; need: string }[] }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(mail(who)); await page.getByTestId('login-password').fill(pw(who)); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // the app puts the company and the first page in the address after signing in; opening a page before that is done is cut
  // off in Safari's engine: wait until the address stands still
  await page.waitForURL(/[?&]org=[^#]+#\/./); let last = ''
  await expect.poll(() => { const now = page.url(), still = now === last; last = now; return still }, { intervals: [400] }).toBe(true); await page.waitForLoadState('networkidle')
}
/** A screen by its full address, company included, read afresh. */
const open = async (page: Page, hash: string) => { await page.goto(`/?org=marwa-coast${hash}`); await page.reload() }
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: pw(who) } })).status()).toBe(200) }
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publishApi = async (page: Page, definition: object, tpl = 'pt-sales') => { await page.request.get('/api/process/setup'); await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: 'browser test' }) }
interface Tpl { id: string; flow: string; scopeKind: string; branchId: string | null; live?: { definition: { approvals?: Rule[]; rules?: Record<string, unknown> } }; draft?: { definition: { approvals?: Rule[]; rules?: Record<string, unknown> } } }
const tpls = async (page: Page) => ((await (await page.request.get('/api/process/setup')).json()) as { templates: Tpl[] }).templates
const tplById = async (page: Page, id: string) => (await tpls(page)).find(t => t.id === id)!
const order = (page: Page, qty: number, wh = 'WH-DXB-MAIN') => call<Doc>(page, '/sales-orders', { customerId: CUST, wh, lines: [{ sku: 'LED-18', qty }] })
const canvas = async (page: Page, doc = 'sales_order') => { await open(page, '#/settings/process'); await page.getByTestId('ps-view-canvas').click(); await page.getByTestId(`ps-doc-${doc}`).click(); await expect(page.getByTestId('cv-free')).toBeVisible(); await page.waitForTimeout(400) }
const publish = async (page: Page, note: string) => { await page.getByTestId('ps-publish').first().click(); await page.getByTestId('ps-publish-note').fill(note); await page.getByTestId('ps-publish-save').click(); await expect(page.getByText(`“${note}”`)).toBeVisible() }
/** The rules on the chart from the top, as the cards say. */
const rulesOn = async (page: Page) => {
  const c = page.locator('.cv-card.cv-rule'), out: { y: number; name: string }[] = []
  for (let i = 0; i < await c.count(); i++) out.push({ y: (await c.nth(i).boundingBox())!.y, name: (await c.nth(i).locator('b').textContent())! })
  return out.sort((a, b) => a.y - b.y).map(x => x.name)
}
const levelsOn = async (page: Page, rule: string) => { const c = page.locator(`[data-testid^="cv-level-${rule}-"] b`); return c.allTextContents() }
/** Pick a step up with the mouse and let it go in the middle of another place. */
const dragTo = async (page: Page, from: string, to: string) => {
  const a = (await page.getByTestId(from).boundingBox())!, b = (await page.getByTestId(to).boundingBox())!
  const x = a.x + a.width / 2, y = a.y + a.height / 2, tx = b.x + b.width / 2, ty = b.y + b.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + tx) / 2, (y + ty) / 2, { steps: 6 }); await page.mouse.move(tx, ty, { steps: 6 })
  // a hand rests on the place before letting go: Safari's engine only offers the place on the move after the one that reached it
  for (const [dx, dy] of [[-5, -3], [5, 0], [-5, 3], [0, 0]] as const) { await page.mouse.move(tx + dx, ty + dy); await page.waitForTimeout(40) }
  await page.mouse.up(); await page.waitForTimeout(350)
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
/** The two rules the ready-made approval by amount gives. */
const lv = (x: object) => ({ name: '', need: 'any', roles: [], users: [], ...x }), BM = lv({ positions: ['branch_manager'] }), FIN = lv({ roles: ['finance'] })
const BY_AMOUNT = { approvals: [{ id: 'big', name: 'Above AED 1,000', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 1000 }, separate: true, levels: [BM, FIN] }, { id: 'mid', name: 'Above AED 100', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 100 }, separate: true, levels: [BM] }] }
const LARGE = { approvals: [{ id: 'c1', name: 'Large orders', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 1000 }, separate: true, levels: [FIN] }] }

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
  CUST = (await call<{ id: string }>(page, '/customers', { name: `Canvas Trading ${Date.now() % 100000}`, creditLimit: 500000 })).id
  await managers(page, 'omar'); await publishApi(page, {}); await page.close()
})

test('Owner: Canvas is a second view of the same page; a ready-made approval by amount fills the chart, and Simple shows the same rules', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, '#/settings/process')
  // the Simple view is still what opens, as before; the chart's library is not loaded until it is asked for
  await expect(page.getByTestId('ps-open-sales_order')).toBeVisible()
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('vendor-canvas')))).toBe(false)
  await canvas(page)
  await expect(page.getByTestId('cv-overview')).toContainText('these documents need no approval'); await expect(page.getByTestId('cv-check')).toHaveText('No problems')
  await expect(page.getByTestId('cv-undo')).toBeDisabled(); await expect(page.getByTestId('cv-redo')).toBeDisabled()
  await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await shot(page, '2b-01-owner-canvas-empty')
  await page.getByTestId('cv-ready-empty').click(); await expect(page.getByTestId('ready-pop')).toBeVisible()
  // only what suits a sales order
  await expect(page.getByTestId('ready-credit')).toBeVisible(); await expect(page.getByTestId('ready-p2p')).toHaveCount(0); await expect(page.getByTestId('ready-journal')).toHaveCount(0)
  await shot(page, '2b-02-owner-ready-made-list')
  await page.getByTestId('ready-amount').click()
  await page.getByTestId('ready-from').fill('30000'); await expect(page.getByTestId('ready-problem')).toContainText('must be the larger one'); await expect(page.getByTestId('ready-add')).toBeDisabled()
  await shot(page, '2b-03-owner-ready-made-refuses-wrong-amounts')
  await page.getByTestId('ready-from').fill('100'); await page.getByTestId('ready-big').fill('1000'); await page.getByTestId('ready-w2').selectOption('r:finance'); await expect(page.getByTestId('ready-problem')).toHaveCount(0)
  await page.getByTestId('ready-add').click(); await expect(page.getByTestId('ready-form')).toHaveCount(0)
  await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 100'])
  await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Branch manager', 'Finance Manager'])
  await expect(page.getByTestId('cv-check')).toHaveText('No problems'); await expect(page.getByTestId('cv-overview')).toContainText('Otherwise: no approval is needed.')
  await shot(page, '2b-04-owner-canvas-by-amount')
  await page.getByTestId('ps-view-simple').click(); await page.getByTestId('ps-open-sales_order').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('Above AED 1,000'); await expect(page.getByTestId('ps-rule-list')).toContainText('Above AED 100')
  await shot(page, '2b-05-owner-simple-same-rules')
  // a change in Simple is on the chart
  await page.getByTestId('ps-rule-Above AED 100-up').click(); await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-view-canvas').click(); await expect(page.getByTestId('cv-free')).toBeVisible()
  await expect.poll(() => rulesOn(page)).toEqual(['Above AED 100', 'Above AED 1,000'])
  await expect(page.getByTestId('cv-check')).toHaveText('1 warning'); await expect(page.getByTestId('cv-found')).toContainText('Never used: “Above AED 100” above it')
  await shot(page, '2b-06-owner-warning-never-used')
  await page.getByTestId('cv-undo').click(); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 100']); await expect(page.getByTestId('cv-check')).toHaveText('No problems')
  await publish(page, 'Orders by amount, from the canvas')
  // a branch without a manager is said on the chart: its orders would go to the Owner
  await managers(page, null, ['BR-SHJ']); await canvas(page); await expect(page.getByTestId('cv-check')).toHaveText('2 warnings'); await expect(page.getByTestId('cv-found')).toContainText('No branch manager is set for Sharjah'); await shot(page, '2b-06b-owner-warning-no-manager')
  await managers(page, 'omar', ['BR-SHJ'])
})

test('a real order follows what was drawn: small goes ahead, larger waits for Omar, the largest for Omar and then Finance', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, BY_AMOUNT); await signIn(page, 'aisha')
  expect((await order(page, 1)).approval).toBeUndefined()
  const mid = await order(page, 5), big = await order(page, 200), seen = async (id: string) => (await (await page.request.get(`/api/sales-orders/${id}`)).json()) as Doc
  expect((await seen(mid.id)).approval!.rule).toBe('Above AED 100'); expect((await seen(big.id)).approval!.rule).toBe('Above AED 1,000')
  await call(page, '/approvals', { docType: 'sales_order', docId: mid.id }); await call(page, '/approvals', { docType: 'sales_order', docId: big.id })
  // the order's own screen: it waits, and Confirm is not offered
  await open(page, '#/sales/orders'); await page.getByTestId('branch-select').selectOption({ label: 'Dubai' })
  await page.getByRole('row', { name: new RegExp(big.docNo) }).first().click(); await expect(page.getByTestId('proc-message')).toContainText(/Omar Farouk|branch manager/i)
  await shot(page, '2b-07-sales-order-waits-for-branch-manager')
  await signIn(page, 'arjun'); await open(page, '#/reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.waitForTimeout(600)
  await expect(page.getByTestId(`pa-row-${big.docNo}`)).toHaveCount(0) // not their turn yet
  await signIn(page, 'omar'); await open(page, '#/reports/approvals')
  for (const d of [mid, big]) { await page.getByTestId(`pa-row-${d.docNo}`).getByTestId(/^pa-approve/).click(); await page.waitForTimeout(200); const ok = page.getByTestId('pa-confirm'); if (await ok.count()) await ok.click(); await expect.poll(async () => (await seen(d.id)).approval!.message).toMatch(d === mid ? /[Aa]pproved/ : /Finance|Arjun/) }
  expect((await seen(mid.id)).approval!.status).toBe('approved'); expect((await seen(big.id)).approval!.status).toBe('pending')
  await signIn(page, 'arjun'); await open(page, '#/reports/approvals'); await expect(page.getByTestId(`pa-row-${big.docNo}`)).toBeVisible(); await expect(page.getByTestId(`pa-row-${mid.docNo}`)).toHaveCount(0)
  await shot(page, '2b-08-finance-second-approval')
  await page.getByTestId(`pa-row-${big.docNo}`).getByTestId(/^pa-approve/).click(); await page.waitForTimeout(200); const ok = page.getByTestId('pa-confirm'); if (await ok.count()) await ok.click()
  await expect.poll(async () => (await seen(big.id)).approval!.status).toBe('approved')
})

test('while a card is dragged, the lines of the chart and the places to drop on stay on the screen', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, BY_AMOUNT); await canvas(page)
  const lines = page.locator('.react-flow__edge'), count = await lines.count(); expect(count).toBeGreaterThan(0)
  const a = (await page.getByTestId('cv-rule-Above AED 1,000').boundingBox())!, x = a.x + a.width / 2, y = a.y + a.height / 2
  await page.mouse.move(x, y); await page.mouse.down()
  const seen: number[] = []
  for (let i = 1; i <= 8; i++) { await page.mouse.move(x + i * 5, y + i * 4); seen.push(await lines.count()) }
  await shot(page, '2b-08b-owner-lines-stay-while-dragging')
  expect(seen).toEqual(seen.map(() => count)); await expect(page.getByTestId('cv-add-level-big-1')).toBeVisible()
  await page.mouse.up(); await expect(lines).toHaveCount(count)
})

test('drag and drop: steps from the bar onto a +, a rule and an approval to another place; what cannot be done says why', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, BY_AMOUNT); await canvas(page)
  await dragTo(page, 'cv-new-rule', 'cv-add-rule-1')
  await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'New rule', 'Above AED 100'])
  // the new rule is open on the right, and is not finished: it cannot be saved or published yet
  await expect(page.getByTestId('cv-name')).toHaveValue('New rule'); await expect(page.getByTestId('cv-check')).toHaveText('1 thing to finish')
  await expect(page.getByTestId('ps-save')).toBeDisabled(); await expect(page.getByTestId('ps-publish')).toBeDisabled()
  await shot(page, '2b-09-owner-dropped-rule-to-finish')
  await page.getByTestId('cv-level-New rule-1').click(); await expect(page.getByTestId('cv-problem').first()).toBeVisible()
  await page.getByTestId('ps-level-role-1-owner').check(); await expect(page.getByTestId('cv-problem')).toHaveCount(0)
  await expect(page.getByTestId('ps-save')).toBeEnabled()
  await page.getByTestId('cv-side-close').click()
  // an approval from the bar onto a line of the last rule
  const last = 'cv-add-level-mid-1'
  await dragTo(page, 'cv-new-level', last)
  await expect.poll(() => levelsOn(page, 'Above AED 100')).toEqual(['Branch manager', 'Choose who approves'])
  await page.getByTestId('cv-undo').click(); await expect.poll(() => levelsOn(page, 'Above AED 100')).toEqual(['Branch manager'])
  // a rule dropped on an approval line changes nothing
  await dragTo(page, 'cv-new-rule', last); await expect.poll(() => rulesOn(page)).toHaveLength(3)
  // a rule moves; its approvals go with it
  await dragTo(page, 'cv-rule-New rule', 'cv-add-rule-0'); await expect.poll(() => rulesOn(page)).toEqual(['New rule', 'Above AED 1,000', 'Above AED 100']); await expect.poll(() => levelsOn(page, 'New rule')).toEqual(['Owner'])
  await dragTo(page, 'cv-rule-New rule', 'cv-add-rule-3'); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 100', 'New rule'])
  // an approval changes places in its rule, then goes to another rule
  const ends = async (rule: string) => { const n = await page.locator(`[data-testid^="cv-level-${rule}-"]`).count(); const id = (await page.getByTestId(`cv-rule-${rule}`).locator('xpath=ancestor::*[@data-id][1]').getAttribute('data-id'))!.slice(5); return `cv-add-level-${id}-${n}` }
  await dragTo(page, 'cv-level-Above AED 1,000-1', await ends('Above AED 1,000')); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Finance Manager', 'Branch manager'])
  await dragTo(page, 'cv-level-Above AED 1,000-2', await ends('New rule')); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Finance Manager']); await expect.poll(() => levelsOn(page, 'New rule')).toEqual(['Owner', 'Branch manager'])
  await shot(page, '2b-10-owner-approval-moved-to-another-rule')
  // the only approval of a rule stays
  await dragTo(page, 'cv-level-Above AED 1,000-1', await ends('New rule')); await expect(page.locator('.toast').last()).toContainText('keeps at least one approval'); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Finance Manager'])
  // let go far from any line, it goes back
  const before = await rulesOn(page), box = (await page.getByTestId('cv-chart').boundingBox())!, r = (await page.getByTestId('cv-level-New rule-2').boundingBox())!
  await page.mouse.move(r.x + 30, r.y + 30); await page.mouse.down(); await page.mouse.move(box.x + box.width - 30, box.y + 30, { steps: 8 }); await page.mouse.up(); await expect.poll(() => rulesOn(page)).toEqual(before); await expect.poll(() => levelsOn(page, 'New rule')).toEqual(['Owner', 'Branch manager'])
  // undo all the way back, and forward again
  while (await page.getByTestId('cv-undo').isEnabled()) await page.getByTestId('cv-undo').click()
  await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 100']); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await page.getByTestId('cv-redo').click(); await expect.poll(() => rulesOn(page)).toHaveLength(3)
  await page.getByTestId('cv-undo').click()
})

test('the buttons and the keyboard: move, duplicate, copy to another document, remove, undo and redo; only possible moves are shown', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, BY_AMOUNT); await canvas(page)
  await page.getByTestId('cv-rule-Above AED 1,000').click()
  await expect(page.getByTestId('cv-move-back')).toHaveCount(0); await page.getByTestId('cv-move-on').click()
  await expect.poll(() => rulesOn(page)).toEqual(['Above AED 100', 'Above AED 1,000']); await expect(page.getByTestId('cv-move-on')).toHaveCount(0); await page.getByTestId('cv-move-back').click()
  await page.getByTestId('cv-twin').click(); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 1,000 (2)', 'Above AED 100'])
  await expect(page.getByTestId('cv-name')).toHaveValue('Above AED 1,000 (2)')
  // a name another rule has is refused; typing it is one step to undo
  await page.getByTestId('cv-name').fill('Above AED 100'); await expect(page.getByTestId('cv-problem').first()).toBeVisible(); await expect(page.getByTestId('ps-save')).toBeDisabled()
  await page.getByTestId('cv-name').fill('Special orders'); await expect(page.getByTestId('cv-problem').filter({ hasText: /name/i })).toHaveCount(0)
  await page.getByTestId('cv-active').selectOption('off'); await expect(page.getByTestId('cv-rule-Special orders')).toHaveAttribute('data-off', 'true')
  await shot(page, '2b-11-owner-rule-switched-off')
  await page.getByTestId('cv-remove').click(); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 100'])
  // the only approval of a rule has no Remove
  await page.getByTestId('cv-level-Above AED 100-1').click(); await expect(page.getByTestId('cv-remove')).toHaveCount(0); await expect(page.getByTestId('cv-move-back')).toHaveCount(0); await expect(page.getByTestId('cv-move-on')).toHaveCount(0)
  // keyboard: the step itself has the focus after a click
  await page.getByTestId('cv-level-Above AED 1,000-1').click(); await page.keyboard.press('Alt+ArrowRight'); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Finance Manager', 'Branch manager'])
  await page.keyboard.press('Control+z'); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Branch manager', 'Finance Manager'])
  await page.keyboard.press('Control+Shift+z'); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toEqual(['Finance Manager', 'Branch manager']); await page.keyboard.press('Control+z')
  await page.getByTestId('cv-level-Above AED 1,000-2').click(); await page.keyboard.press('Control+d'); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toHaveLength(3)
  await page.keyboard.press('Delete'); await expect.poll(() => levelsOn(page, 'Above AED 1,000')).toHaveLength(2)
  await page.getByTestId('cv-rule-Above AED 1,000').click(); await page.keyboard.press('Control+c'); await expect(page.locator('.toast').last()).toContainText('Copied')
  await page.keyboard.press('Control+v'); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 1,000 (2)', 'Above AED 100'])
  await page.keyboard.press('Control+z'); await page.keyboard.press('Escape'); await expect(page.getByTestId('cv-overview')).toBeVisible()
  // Tab reaches a step and Enter opens it
  await page.getByTestId('cv-chart').locator('.react-flow__node').nth(1).focus(); await page.keyboard.press('Enter'); await expect(page.getByTestId('cv-name')).toHaveValue('Above AED 1,000')
  // pasted on the quotation, another document of the flow
  await page.getByTestId('ps-doc-quotation').click(); await page.waitForTimeout(400); await expect.poll(() => rulesOn(page)).toEqual([])
  await page.getByTestId('cv-chart').locator('.react-flow__node').first().click(); await page.keyboard.press('Control+v'); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000 (2)'])
  await shot(page, '2b-12-owner-rule-pasted-on-quotation')
  await page.keyboard.press('Control+z'); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  // typing in a box never sets off a shortcut of the chart
  await page.getByTestId('ps-doc-sales_order').click(); await page.getByTestId('cv-rule-Above AED 100').click()
  // to the end of the name: on a Mac the End key does not move the caret in a box
  await page.getByTestId('cv-name').press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End'); expect(await page.getByTestId('cv-name').evaluate((e: HTMLInputElement) => e.selectionStart === e.value.length && e.selectionEnd === e.value.length)).toBe(true)
  await page.getByTestId('cv-name').press('Backspace'); await expect.poll(() => rulesOn(page)).toEqual(['Above AED 1,000', 'Above AED 10'])
  await page.getByTestId('cv-undo').click()
})

test('full screen, zoom, the small map, and Test a document showing its way on the chart', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, BY_AMOUNT); await canvas(page)
  await page.getByTestId('cv-full').click(); await expect(page.locator('.cv-full')).toBeVisible(); await expect(page.locator('.react-flow__minimap')).toBeVisible(); await page.waitForTimeout(500)
  const scale = () => page.locator('.react-flow__viewport').evaluate(e => new DOMMatrix(getComputedStyle(e).transform).a), was = await scale()
  await page.getByRole('button', { name: 'Zoom out' }).click(); await page.waitForTimeout(300); expect(await scale()).toBeLessThan(was)
  await page.getByRole('button', { name: 'Show the whole chart' }).click(); await page.waitForTimeout(400); expect(await scale()).toBeCloseTo(was, 1)
  await page.getByTestId('cv-new-rule').click(); await page.getByTestId('cv-level-New rule-1').click(); await page.getByTestId('ps-level-role-1-owner').check()
  await expect(page.locator('.cv-full').getByTestId('ps-save')).toBeEnabled(); await shot(page, '2b-13-owner-full-screen')
  await page.keyboard.press('Escape'); await page.getByTestId('cv-chart').locator('.react-flow__node').first().click(); await page.keyboard.press('Escape'); await expect(page.locator('.cv-full')).toHaveCount(1); await page.keyboard.press('Escape'); await expect(page.locator('.cv-full')).toHaveCount(0)
  // the draft is tried: an amount for two approvals
  await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-maker').selectOption({ label: 'Aisha Rahman' }).catch(async () => page.getByTestId('ps-t-maker').selectOption({ index: 1 })); await page.getByTestId('ps-t-amount').fill('5000'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-gate-sales_order')).toContainText('Above AED 1,000'); await page.getByTestId('ps-panel-close').click()
  await expect(page.getByTestId('cv-tested')).toContainText('“Above AED 1,000” applies'); await expect(page.getByTestId('cv-rule-Above AED 1,000')).toHaveClass(/path/); await expect(page.getByTestId('cv-rule-Above AED 100')).toHaveClass(/dim/)
  expect((await levelsOn(page, 'Above AED 1,000'))[0]).toContain('Omar Farouk') // the person, for the branch tried
  await shot(page, '2b-14-owner-tested-way-on-chart')
  await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-amount').fill('50'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toBeVisible(); await page.getByTestId('ps-panel-close').click()
  await expect(page.getByTestId('cv-tested')).toContainText('“New rule” applies')
  // a change makes the test old: it goes
  await page.getByTestId('cv-rule-New rule').click(); await page.getByTestId('cv-remove').click(); await expect(page.getByTestId('cv-tested')).toHaveCount(0)
  await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-amount').fill('50'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toBeVisible(); await page.getByTestId('ps-panel-close').click()
  await expect(page.getByTestId('cv-tested')).toContainText('no approval needed'); await expect(page.getByTestId('cv-free')).toHaveClass(/path/); await shot(page, '2b-15-owner-tested-no-approval')
  await page.getByTestId('cv-test-clear').click(); await expect(page.getByTestId('cv-tested')).toHaveCount(0)
})

test('order to cash, ready-made: two documents at once, the credit limit asks for approval, and what was there can be replaced', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, {}); await open(page, '#/settings/process')
  // from the Simple view's document panel this time
  await page.getByTestId('ps-open-sales_order').click(); await page.getByTestId('ps-ready').click(); await page.getByTestId('ready-one').click(); await expect(page.getByTestId('ready-replace')).toHaveCount(0); await page.getByTestId('ready-add').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('Every document')
  await page.getByTestId('ps-ready').click(); await page.getByTestId('ready-o2c').click(); await expect(page.getByTestId('ready-form')).toContainText('There is 1 rule already'); await expect(page.getByTestId('ready-form')).toContainText('Send for approval')
  await page.getByTestId('ready-replace').selectOption('replace'); await shot(page, '2b-16-owner-order-to-cash-replace')
  await page.getByTestId('ready-add').click(); await expect(page.getByTestId('ps-rule-list')).not.toContainText('Every document'); await expect(page.getByTestId('ps-rule-list')).toContainText('Over credit limit')
  await page.getByTestId('ps-panel-done').click(); await page.getByTestId('ps-view-canvas').click(); await page.getByTestId('ps-doc-sales_order').click(); await expect(page.getByTestId('cv-credit')).toBeVisible(); await expect.poll(() => rulesOn(page)).toEqual(['Over credit limit'])
  await page.getByTestId('cv-credit').click(); await expect(page.getByTestId('cv-side')).toContainText('goes to Finance'); await expect(page.getByTestId('cv-remove')).toHaveCount(0); await shot(page, '2b-17-owner-built-in-credit-question')
  await page.getByTestId('ps-doc-quotation').click(); await page.waitForTimeout(300); await expect.poll(() => rulesOn(page)).toEqual(['Quotation discount above 10%'])
  await publish(page, 'Order to cash'); const t = await tplById(page, 'pt-sales'); expect(t.live!.definition.rules).toMatchObject({ creditLimit: 'approval' }); expect(t.live!.definition.approvals).toHaveLength(2)
  // a customer over the limit: the order waits instead of stopping on hold
  await as(page, 'layla'); const tight = await call<{ id: string }>(page, '/customers', { name: `Tight Credit ${Date.now() % 100000}`, creditLimit: 100 })
  await as(page, 'aisha'); const o = await call<Doc>(page, '/sales-orders', { customerId: tight.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 50 }] }); expect(o.approval?.rule ?? o.approval?.message).toContain('Over credit limit')
  expect((await order(page, 5)).approval).toBeUndefined()
})

test('purchase to payment, ready-made: purchase orders and supplier payments wait', async ({ page }) => {
  await signIn(page, 'layla'); await canvas(page, 'purchase_order')
  await page.getByTestId('cv-ready').click(); await expect(page.getByTestId('ready-o2c')).toHaveCount(0); await expect(page.getByTestId('ready-discount')).toHaveCount(0)
  await page.getByTestId('ready-p2p').click(); await page.getByTestId('ready-po').fill('1000'); await page.getByTestId('ready-hours').fill('4'); await page.getByTestId('ready-add').click()
  await expect(page.getByTestId('cv-level-Purchase orders above AED 1,000-1')).toContainText('Late after 4 h')
  await page.getByTestId('ps-doc-supplier_payment').click(); await page.waitForTimeout(300); await expect.poll(() => rulesOn(page)).toEqual(['Payments above AED 5,000']); await shot(page, '2b-18-owner-purchase-to-payment')
  await publish(page, 'Purchase to payment')
  const sup = await call<{ id: string }>(page, '/suppliers', { name: `Canvas Supply ${Date.now() % 100000}` })
  const po = (qty: number) => call<Doc>(page, '/purchase-orders', { supplierId: sup.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: String(qty), unitPrice: '10' }] })
  expect((await po(5)).approval).toBeUndefined(); expect((await po(500)).approval?.rule).toBe('Purchase orders above AED 1,000')
  await publishApi(page, {}, 'pt-purchase')
})

test('a branch of its own: the chart shows the company’s rules until it is changed, then only Abu Dhabi follows it', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, LARGE)
  // the Process Setup tests may have made this branch's setup before: then it is taken out of use and used again
  const made = (await tpls(page)).find(t => t.flow === 'sales' && t.scopeKind === 'branch' && t.branchId === 'BR-AUH')
  if (made?.live) await call(page, `/process/templates/${made.id}/retire`)
  await open(page, '#/settings/process')
  if (made) await page.getByTestId('ps-scope').selectOption(made.id)
  else { await page.getByTestId('ps-scope').selectOption('+'); await page.getByTestId('ps-scope-branch').selectOption({ label: 'Abu Dhabi' }); await page.getByTestId('ps-scope-save').click() }
  await expect(page.getByTestId('ps-scope')).toContainText('Branch: Abu Dhabi')
  await page.getByTestId('ps-view-canvas').click(); await page.getByTestId('ps-doc-sales_order').click(); await expect(page.getByTestId('cv-from')).toContainText('come from the company setup'); await expect.poll(() => rulesOn(page)).toEqual(['Large orders'])
  await shot(page, '2b-19-owner-branch-inherits')
  await page.getByTestId('cv-new-rule').click(); await page.getByTestId('cv-name').fill('Every Abu Dhabi order'); await page.getByTestId('cv-level-Every Abu Dhabi order-1').click(); await page.getByTestId('ps-level-role-1-owner').check()
  await expect(page.getByTestId('cv-from')).toContainText('its own approval rules'); await publish(page, 'Abu Dhabi of its own'); await shot(page, '2b-20-owner-branch-own-rules')
  // testing a Dubai order here says that it follows the company
  await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-branch').selectOption('BR-DXB'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toBeVisible(); await page.getByTestId('ps-panel-close').click()
  await expect(page.getByTestId('cv-tested')).toContainText('follows Company'); await expect(page.locator('.cv-card.path')).toHaveCount(0)
  await as(page, 'aisha'); expect((await order(page, 1, 'WH-AUH-MUS')).approval?.rule).toBe('Every Abu Dhabi order'); expect((await order(page, 1)).approval).toBeUndefined()
  await signIn(page, 'layla'); await open(page, '#/settings/process'); const own = (await tpls(page)).find(t => t.flow === 'sales' && t.scopeKind === 'branch' && t.live)!; await page.getByTestId('ps-scope').selectOption(own.id)
  await page.getByTestId('ps-view-canvas').click(); await page.getByTestId('ps-doc-sales_order').click(); await page.getByRole('button', { name: 'Use the company’s instead' }).click(); await expect.poll(() => rulesOn(page)).toEqual(['Large orders'])
  await page.getByTestId('cv-undo').click(); await page.getByTestId('ps-retire').click(); await expect(page.getByTestId('ps-state')).toContainText('Not in use')
})

test('a role that may only look sees the chart and changes nothing; Finance, Sales, Warehouse, HR and the Branch Manager have no Workflow Studio', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, LARGE); await signIn(page, 'salma'); await canvas(page)
  await expect.poll(() => rulesOn(page)).toEqual(['Large orders'])
  for (const id of ['cv-new-rule', 'cv-new-level', 'cv-ready', 'cv-undo', 'cv-redo', 'ps-save', 'ps-publish']) await expect(page.getByTestId(id)).toHaveCount(0)
  await expect(page.locator('.cv-plus')).toHaveCount(0)
  await page.getByTestId('cv-rule-Large orders').click(); await expect(page.getByTestId('cv-side')).toContainText('Applies when'); await expect(page.getByTestId('cv-side').locator('input, select')).toHaveCount(0); await expect(page.getByTestId('cv-remove')).toHaveCount(0)
  await page.keyboard.press('Delete'); await page.keyboard.press('Control+d'); await expect.poll(() => rulesOn(page)).toEqual(['Large orders'])
  const a = (await page.getByTestId('cv-level-Large orders-1').boundingBox())!; await page.mouse.move(a.x + 40, a.y + 40); await page.mouse.down(); await page.mouse.move(a.x + 40, a.y + 160, { steps: 5 }); await page.mouse.up(); await expect.poll(() => levelsOn(page, 'Large orders')).toEqual(['Finance Manager'])
  await shot(page, '2b-21-auditor-looks-only')
  await page.getByTestId('cv-test').click(); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toBeVisible(); await page.getByTestId('ps-panel-close').click(); await expect(page.getByTestId('cv-tested')).toContainText('“Large orders” applies')
  for (const who of ['arjun', 'aisha', 'yousuf', 'mariam', 'omar']) {
    await signIn(page, who); await open(page, '#/settings/process'); await page.waitForTimeout(500)
    await expect(page.getByTestId('ps-view-canvas')).toHaveCount(0); await expect(page.locator('main')).toContainText(/No access|Not available/)
    expect((await page.request.put('/api/process/templates/pt-sales/draft', { data: { definition: {} } })).status(), who).toBe(403)
    if (who === 'aisha') await shot(page, '2b-22-sales-no-access')
  }
  await as(page, 'salma'); expect((await page.request.put('/api/process/templates/pt-sales/draft', { data: { definition: {} } })).status()).toBe(403)
})

test('phone, Arabic and dark: the chart fits and reads well; the phone changes rules in Simple', async ({ page }) => {
  await signIn(page, 'layla'); await publishApi(page, LARGE); await page.setViewportSize({ width: 390, height: 844 }); await canvas(page)
  await expect(page.getByTestId('cv-narrow')).toBeVisible(); await expect(page.getByTestId('cv-new-rule')).toHaveCount(0); await expect(page.locator('.cv-plus')).toHaveCount(0); expect(await wide(page)).toBeLessThanOrEqual(1)
  await page.getByTestId('cv-chart').scrollIntoViewIfNeeded(); await shot(page, '2b-23-phone-chart')
  await page.getByTestId('cv-rule-Large orders').click(); await expect(page.getByTestId('cv-side')).toContainText('Applies when'); await page.getByTestId('cv-side').scrollIntoViewIfNeeded(); await shot(page, '2b-24-phone-step')
  await page.getByTestId('ps-view-simple').click(); await page.getByTestId('ps-open-sales_order').click(); await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-pop')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(1); await shot(page, '2b-25-phone-ready-made')
  await page.getByTestId('ready-amount').click(); await shot(page, '2b-26-phone-ready-made-form')
  await page.setViewportSize({ width: 1366, height: 900 }); await page.getByRole('button', { name: 'Back' }).last().click(); await page.keyboard.press('Escape'); await canvas(page); await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await expect(page.getByTestId('cv-new-rule')).not.toContainText('Rule'); await page.getByTestId('cv-rule-Large orders').click(); expect(await wide(page)).toBeLessThanOrEqual(1); await shot(page, '2b-27-arabic-chart')
  await page.getByTestId('cv-ready').click(); await expect(page.getByTestId('ready-pop')).toContainText('موافقات جاهزة'); await shot(page, '2b-28-arabic-ready-made')
  await page.keyboard.press('Escape'); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await expect(page.locator('html')).toHaveClass(/dark/); await open(page, '#/home'); await open(page, '#/settings/process'); await page.getByTestId('ps-view-canvas').click(); await page.getByTestId('ps-doc-sales_order').click(); await page.getByTestId('cv-rule-Large orders').click(); await shot(page, '2b-29-dark-chart')
  await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click()
})

test('the standard flow is put back: orders go ahead as before', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, {}); await publishApi(page, {}, 'pt-purchase'); await managers(page, null); await as(page, 'aisha')
  expect((await order(page, 100)).approval).toBeUndefined()
})
