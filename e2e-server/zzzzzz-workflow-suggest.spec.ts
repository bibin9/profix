import { createServer, type Server } from 'node:http'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, Phase 4: an administrator says in plain words how it should run. Layla (Owner) asks, checks, adds and publishes; Aisha
   (Sales, Dubai and Abu Dhabi) makes the orders; Arjun (Finance) approves; Yousuf (Warehouse, Sharjah) and Mariam (HR) are not asked. The AI
   service is a stand-in on port 4199 (e2e-server/start.sh), so no real tokens are used. AI is switched off and the flows put back at the end. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const go = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload() }
const toast = (page: Page) => page.locator('.toast').last()
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const inbox = async (page: Page) => { await go(page, 'reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId('pa-tab-mine').click() }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const openOrder = async (page: Page, no: string, branch = 'Dubai') => { await go(page, 'sales/orders'); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.getByTestId('branch-select').selectOption({ label: branch }); await page.getByRole('row', { name: new RegExp(no) }).first().click() }
const lang = (page: Page, l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
const order = (page: Page, qty: number, wh = 'WH-DXB-MAIN', more: Row[] = []) => api(page, 'post', '/sales-orders', { customerId: cust, wh, lines: [{ sku: 'MCB-32', qty, unitPrice: '100' }, ...more] }) // 105 each with VAT
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/suggest-${name}.png` }) } }
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const studio = async (page: Page, flow = 'sales') => { await go(page, 'settings/process'); await page.getByTestId(`ps-flow-${flow}`).click() }
const publish = async (page: Page) => { await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Described in words'); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-publish-save')).toHaveCount(0) }
const say = async (page: Page, words: string) => { await page.getByTestId('ps-suggest').click(); await page.getByTestId('sg-text').fill(words); await page.getByTestId('sg-go').click() }
const ai = (page: Page, enabled: boolean) => api(page, 'put', '/settings/ai', enabled ? { enabled, model: 'claude-opus-5-5', monthlyTokenCap: 300000, apiKey: 'sk-ant-e2e-0000000000000000000000' } : { enabled, model: 'claude-opus-5-5', monthlyTokenCap: 300000, clearKey: true })

/* what Claude would answer */
const who = (kind: string, name = '') => ({ kind, name })
const level = (...approvers: object[]) => ({ approvers, need: 'any', same_time: false })
const rule = (p: object) => ({ change: '', before: '', name: 'Above AED 1,000', document: 'sales_order', join: 'all', tests: [{ field: 'amount', op: 'gt', value: 1000 }], groups: [], levels: [level(who('role', 'Finance Manager'))], ...p })
const answers: [RegExp, object][] = [
  [/Which orders[\s\S]*Sales orders/, { understood: 'Sales orders above AED 1,000 wait for Finance.', approvals: [rule({})] }],
  [/big ones/, { question: 'Which orders do you mean, and above which amount?' }],
  [/remove/, { understood: 'Sales orders above AED 2,000, instead of 1,000, wait for Finance.', approvals: [rule({ change: 'Above AED 1,000', name: 'Above AED 2,000', tests: [{ field: 'amount', op: 'gt', value: 2000 }] })], cannot: ['A rule cannot be removed from here. Open the step and use the bin beside the rule.'] }],
  [/quotation first/, { understood: 'Every order starts with a quotation, and someone calls when an invoice is unpaid.', steps: [{ step: 'quotation', mode: 'mandatory' }], tasks: [{ change: '', title: 'Call the customer about the payment', when: 'payment', after_days: 30, prepare_draft: false, who: [who('role', 'Finance Manager')], due_in_days: 2 }] }],
  [/Every stock transfer/, { understood: 'Every stock transfer waits for the branch manager.', approvals: [rule({ name: 'Every transfer', document: 'transfer', tests: [], levels: [level(who('position', 'Branch manager'))] })] }],
  [/pirate/, { approvals: [rule({ levels: [level(who('role', 'Chief Pirate'))] })] }],
  [/./, { understood: 'فوق 1,000 درهم تنتظر أوامر البيع المالية.', approvals: [rule({ name: 'فوق 1,000 درهم' })] }],
]
let mock: Server, calls = 0
let big: Row = {}, cust = ''

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async () => {
  mock = createServer((q, s) => { let raw = ''; q.on('data', d => { raw += d }); q.on('end', () => {
    calls++; const words = JSON.parse(raw).messages[0].content[1].text.split('request:\n')[1] as string, p = answers.find(([re]) => re.test(words))![1]
    setTimeout(() => { s.writeHead(200, { 'content-type': 'application/json' }); s.end(JSON.stringify({ id: 'msg_e2e', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 200 }, content: [{ type: 'tool_use', id: `tu_${calls}`, name: 'propose', input: { understood: '', question: '', cannot: [], approvals: [], tasks: [], steps: [], ...p } }] })) }, 600)
  }) })
  await new Promise<void>(r => mock.listen(4199, '127.0.0.1', r))
})
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await ai(page, false)
  for (const f of ['sales', 'transfer']) { await api(page, 'put', `/process/templates/pt-${f}/draft`, { definition: {} }); await api(page, 'post', `/process/templates/pt-${f}/publish`, { note: 'standard again' }) }
  await page.close(); await new Promise<void>(r => mock.close(() => r()))
})

test('AI is off: it says so, and offers Settings and the ready-made approvals; other roles do not see it', async ({ page }) => {
  await signIn(page, 'layla'); await ai(page, false); await studio(page); await page.getByTestId('ps-suggest').click(); await expect(page.getByTestId('sg-off')).toContainText('not turned on'); await none(page, 'sg-text', 'sg-go'); await shot(page, '01-ai-is-off')
  await page.getByTestId('sg-ready').click(); await expect(page.getByTestId('ready-pop')).toBeVisible(); await page.keyboard.press('Escape'); await page.getByTestId('ps-suggest').click(); await page.getByTestId('sg-turn-on').click(); await expect(page).toHaveURL(/settings\/assist/)
  await signIn(page, 'arjun'); await go(page, 'settings/process'); await expect(page.getByTestId('user-menu')).toBeVisible(); await none(page, 'ps-suggest', 'ps-save', 'ps-publish'); await shot(page, '02-finance-does-not-see-it')
  for (const w of ['arjun', 'aisha', 'yousuf', 'mariam']) { await signIn(page, w); expect((await page.request.post('/api/process/templates/pt-sales/suggest', { data: { text: 'Orders need nobody', definition: {} } })).status()).toBe(403) }
  await signIn(page, 'layla'); await ai(page, true)
})

test('Owner: says it, answers the one question, sees the rule in words, adds it, saves and publishes', async ({ page }) => {
  await signIn(page, 'layla'); await studio(page); await page.getByTestId('ps-suggest').click(); await expect(page.getByTestId('sg-go')).toBeDisabled(); await page.getByTestId('sg-ex-0').click(); await expect(page.getByTestId('sg-text')).toHaveValue(/20,000/); await shot(page, '03-say-it')
  await page.getByTestId('sg-text').fill('The big ones need Finance'); await page.getByTestId('sg-go').click(); await expect(page.getByTestId('sg-busy')).toBeVisible(); await expect(page.getByTestId('sg-go')).toBeDisabled()
  await expect(page.getByTestId('sg-question')).toHaveText('Which orders do you mean, and above which amount?'); await none(page, 'sg-add'); await page.getByTestId('sg-more').pressSequentially('Sales orders above 1,000'); await expect(page.getByTestId('sg-more')).toHaveValue('Sales orders above 1,000'); await shot(page, '04-one-question')
  await page.getByTestId('sg-go').click(); const r = page.getByTestId('sg-approval-Above AED 1,000'); await expect(r).toContainText('total above AED 1,000'); await expect(r).toContainText('1. Finance Manager'); await expect(r).toContainText('New'); await none(page, 'sg-go', 'sg-was', 'sg-hidden'); await shot(page, '05-what-will-change')
  expect((await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === 'pt-sales').draft, 'nothing is saved yet').toBeNull()
  await page.getByTestId('sg-add').click(); await expect(toast(page)).toContainText('1 change added to the draft'); await none(page, 'sg-pop'); await expect(page.getByTestId('ps-chip-approval-sales_order')).toContainText('1 approval rule'); await expect(page.getByTestId('ps-save')).toBeVisible(); await shot(page, '06-in-the-draft')
  // it is an ordinary rule: its own form opens with everything filled in
  await page.getByTestId('ps-open-sales_order').click(); await page.getByTestId('ps-rule-edit-Above AED 1,000').click(); await expect(page.getByTestId('ps-c-amountFrom')).toHaveValue('1000'); await shot(page, '07-its-own-form'); await page.getByTestId('ps-rule-save').click(); await page.getByRole('button', { name: 'Done' }).click()
  await page.getByTestId('ps-save').click(); await expect(toast(page)).toContainText('Draft saved'); await publish(page)
})

test('Sales: the large order waits for Finance and the small one goes ahead; Finance approves; Sales confirms', async ({ page }) => {
  await signIn(page, 'aisha'); cust = (await api(page, 'post', '/customers', { name: `Described Trading ${Date.now() % 100000}`, city: 'Dubai', country: 'AE', vatTreatment: 'standard', creditDays: 30, creditLimit: 50000 })).id; const small = await order(page, 2); await openOrder(page, small.docNo); await page.getByTestId('so-submit').click(); await expect(toast(page)).toContainText('confirmed')
  big = await order(page, 12); await openOrder(page, big.docNo); await page.getByTestId('proc-submit').or(page.getByTestId('so-submit')).first().click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await none(page, 'proc-submit', 'so-submit', 'proc-approve'); await shot(page, '08-order-waits')
  for (const w of ['yousuf', 'mariam']) { await signIn(page, w); await inbox(page); await none(page, `pa-row-${big.docNo}`) }
  await signIn(page, 'arjun'); await inbox(page); await page.getByTestId(`pa-open-${big.docNo}`).click(); await shot(page, '09-finance-approves'); await page.getByTestId('proc-approve').click(); await none(page, 'proc-approve')
  await signIn(page, 'aisha'); await openOrder(page, big.docNo); const next = page.getByTestId('so-submit'); if (await next.count()) { await next.click(); await expect(toast(page)).toContainText('confirmed') } await none(page, 'so-submit', 'proc-submit'); await expect(page.locator('.drawer').last()).toContainText('Confirmed'); await shot(page, '10-confirmed')
})

test('a change shows before and after, and what it cannot do; steps and tasks too; Undo takes it back', async ({ page }) => {
  await signIn(page, 'layla'); await studio(page); await say(page, 'Make it 2,000 and remove the old rule'); const r = page.getByTestId('sg-approval-Above AED 2,000'); await expect(r).toContainText('Changed'); await expect(page.getByTestId('sg-was')).toContainText('total above AED 1,000'); await expect(page.getByTestId('sg-cannot')).toContainText('cannot be removed'); await shot(page, '11-before-and-after')
  await page.getByTestId('sg-back').click(); await expect(page.getByTestId('sg-text')).toHaveValue('Make it 2,000 and remove the old rule'); await page.getByTestId('sg-text').fill('A quotation first, and call when unpaid'); await page.getByTestId('sg-go').click()
  await expect(page.getByTestId('sg-step-quotation')).toContainText('Mandatory'); await expect(page.getByTestId('sg-task-Call the customer about the payment')).toContainText('after 30 days'); await shot(page, '12-step-and-task')
  await page.getByTestId('sg-add').click(); await expect(toast(page)).toContainText('2 changes added'); await expect(page.getByTestId('ps-step-quotation')).toHaveAttribute('data-mode', 'mandatory'); await expect(page.getByTestId('ps-auto-list')).toContainText('Call the customer about the payment')
  await page.getByTestId('ps-discard').click(); await expect(page.getByTestId('ps-step-quotation')).toHaveAttribute('data-mode', 'optional'); await none(page, 'ps-save')
})

test('a name that is not in the company: nothing is prepared, and it says so; the same on the canvas for transfers', async ({ page }) => {
  await signIn(page, 'layla'); await studio(page); const before = calls; await say(page, 'Orders need the pirate'); await expect(page.getByTestId('sg-answer')).toHaveAttribute('data-status', 'failed'); expect(calls - before).toBe(3); await expect(page.getByTestId('sg-cannot')).toHaveText('What stood in the wayThere is no role called "Chief Pirate".'); await none(page, 'sg-add', 'sg-go', 'sg-changes'); await shot(page, '13-could-not-prepare'); await page.keyboard.press('Escape'); await expect(page.getByTestId('sg-text')).toBeVisible(); await page.keyboard.press('Escape'); await none(page, 'sg-pop')
  await studio(page, 'transfer'); await page.getByTestId('ps-view-canvas').click(); await say(page, 'Every stock transfer needs the branch manager'); await expect(page.getByTestId('sg-approval-Every transfer')).toContainText('every document'); await page.getByTestId('sg-add').click(); await expect(page.getByTestId('ps-canvas')).toContainText('Every transfer'); await shot(page, '14-on-the-canvas'); await page.getByTestId('cv-undo').click(); await expect(page.getByTestId('ps-canvas')).not.toContainText('Every transfer')
})

test('phone and Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 }); await signIn(page, 'layla'); await studio(page); await say(page, 'Make it 2,000 and remove the old rule'); await expect(page.getByTestId('sg-was')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '15-phone')
  await page.setViewportSize({ width: 1280, height: 900 }); await lang(page, 'ar'); await studio(page); await page.getByTestId('ps-suggest').click(); await expect(page.getByTestId('sg-go')).toHaveText('تحضير'); await shot(page, '16-arabic'); await page.getByTestId('sg-text').fill('أوامر البيع فوق 1,000 درهم تحتاج المالية'); await page.getByTestId('sg-go').click(); await expect(page.getByTestId('sg-understood')).toContainText('المالية'); await shot(page, '17-arabic-answer'); await lang(page, 'en')
})
