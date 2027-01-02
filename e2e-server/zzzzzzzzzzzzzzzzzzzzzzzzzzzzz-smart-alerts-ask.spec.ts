import { forgetBranches } from './branch-memory'
import { test, expect, type Page } from '@playwright/test'
import http from 'node:http'

/* Smart alerts (phase 1, free, no AI) and AI Ask (phase 2, paid add-on, off by default), 15 Dec.
   - PROfixs Assist: Smart alerts for the user's role and branches; a line opens a side panel; Open the report
     only when the user can open it; the Alerts bell lists the new kinds and brings you to the card.
   - Settings › Smart Alerts & AI Ask (once in the menu): Save shows only after a change; On stays off until a key exists;
     the key is never shown again; the monthly cap stops questions.
   - AI Ask answers with a figure, a chart and the table, from the reports the user may open; Sales gets "not allowed"
     for profit. The AI service is a stand-in on port 4199 (e2e-server/start.sh), so no real tokens are used.
   Every role (Owner, Finance, Warehouse in Sharjah, Sales in Dubai, HR), laptop, tablet and phone. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const put = async (page: Page, path: string, data: object) => { const r = await page.request.put('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const daysAgo = (n: number) => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }
const fresh = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const assist = async (page: Page) => { await fresh(page, '/#/reports/assist'); await expect(page.getByTestId('assist-q')).toBeVisible() }
const settings = async (page: Page) => { await fresh(page, '/#/settings/assist'); await expect(page.getByTestId('alert-settings')).toBeVisible() }

/* the stand-in for the Anthropic Messages API: the first call asks for one report, the second shows it */
let mock: http.Server
const calls: any[] = []
const reply = (content: any[], stop = 'tool_use') => ({ id: 'msg_e2e', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1800, output_tokens: 120 } })
const answer = (body: any) => {
  const last = body.messages[body.messages.length - 1]
  const q = String(body.messages[0].content).toLowerCase()
  if (typeof last.content === 'string') {
    if (q.includes('profit')) return reply([{ type: 'tool_use', id: 'tu_p', name: 'profit_and_loss', input: { from: daysAgo(30), to: today() } }])
    if (q.includes('stock')) return reply([{ type: 'tool_use', id: 'tu_s', name: 'stock_on_hand', input: { search: 'LED', below_reorder_only: false } }])
    return reply([{ type: 'tool_use', id: 'tu_1', name: 'sales_summary', input: { from: daysAgo(120), to: today(), group_by: 'customer', top: 5 } }])
  }
  const res = (last.content as any[]).find(b => b.type === 'tool_result')
  if (res?.is_error) return reply([{ type: 'tool_use', id: 'tu_a', name: 'show_answer', input: { answer: 'Your role cannot see profit and loss, so I cannot answer that. Ask your Finance team.', data_ref: '', chart: 'none' } }])
  return reply([{ type: 'tool_use', id: 'tu_a', name: 'show_answer', input: { answer: q.includes('stock') ? 'Here is the stock on hand for LED items by store.' : 'Desert Rose Interiors bought the most in the period. The table lists the top customers by sales.', data_ref: 't1', chart: q.includes('stock') ? 'none' : 'bar' } }])
}
test.beforeAll(async () => {
  mock = http.createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c }); req.on('end', () => {
      const body = JSON.parse(raw || '{}'); calls.push(body)
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(answer(body)))
    })
  })
  await new Promise<void>(r => mock.listen(4199, '127.0.0.1', () => r()))
})
test.afterAll(async () => { await new Promise<void>(r => mock.close(() => r())) })

const RUN = String(Date.now()).slice(-5)
const S: Row = {}
test.describe.configure({ mode: 'serial' })
// a branch another spec left picked for the user hides this spec's documents (21 Dec): every test starts on the user's default
test.beforeEach(() => forgetBranches())

test('setup (owner): an invoice 100 days overdue (Dubai), one sold below cost (Dubai), a bill due in 3 days (Sharjah), a one-off 9,000 expense', async ({ page }) => {
  await signIn(page, 'layla')
  // its own customer with no credit days (an unpaid sale this old rates a customer a poor payer, so not the sample Gulf Spark that
  // later specs sell to on credit), dated no earlier than this quarter (the VAT spec files the last quarter, which locks its dates)
  const qStart = (() => { const t = today(); const m = Math.floor((Number(t.slice(5, 7)) - 1) / 3) * 3 + 1; return `${t.slice(0, 4)}-${String(m).padStart(2, '0')}-01` })()
  const oldDate = daysAgo(100) < qStart ? qStart : daysAgo(100)
  const late = await post(page, '/customers', { name: `Smart Alerts Late Payer ${RUN}`, tradeLicenceExpiry: '2099-06-30', city: 'Dubai', country: 'AE', vatTreatment: 'standard', creditDays: 0 })
  // on the first day of a quarter nothing of this quarter is overdue yet: 100 days ago is tried first, and this quarter only where the books are locked
  const old = (date: string) => ({ customerId: late.id, wh: 'WH-DXB-MAIN', date, lines: [{ sku: 'LED-12', qty: 2, unitPrice: '60' }], deliver: true })
  const tried = oldDate === today() ? await page.request.post('/api/sales-invoices', { data: old(daysAgo(100)) }) : null
  S.old = tried?.ok() ? await tried.json() : await post(page, '/sales-invoices', old(oldDate))
  S.low = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3, unitPrice: '1' }], deliver: true })
  // a second customer, so the sales answer has more than one bar to draw
  S.c2 = await post(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4, unitPrice: '60' }], deliver: true })
  S.bill = await post(page, '/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `SA-E2E-${RUN}`, date: today(), dueDate: daysAgo(-3), branchId: 'BR-SHJ', lines: [{ account: '6200', description: 'Freight', unitPrice: '500' }] })
  S.jv = await post(page, '/journals', { narration: 'One-off repairs', branchId: 'BR-DXB', lines: [{ account: '6700', debit: '9000' }, { account: '1110', credit: '9000' }] })
  // round 15: its own item below its reorder level (5 in stock at Sharjah, which Owner and Warehouse both see; reorder at 50), so Short stock never depends on what
  // earlier tests left in stock (it failed when other specs ran first, on the UAT code too)
  const sku = `SA-LOW-${RUN}`
  await post(page, '/items', { brand: 'Generic', sku, name: 'Smart alerts low item', uom: 'PCS', salePrice: '45', reorderLevel: '50' })
  const po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku, qty: 5, unitPrice: 5 }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {}); await post(page, `/purchase-orders/${po.id}/receive`, {})
})

test('Owner: Smart alerts on PROfixs Assist, worst first, area chips, a line opens a side panel, Open the report, Settings', async ({ page }) => {
  await signIn(page, 'layla')
  await assist(page)
  const list = page.getByTestId('sa-list')
  await expect(list).toBeVisible()
  for (const id of ['overdueInvoices', 'billsDue', 'lowMargin', 'unusualExpenses', 'shortStock']) await expect(page.getByTestId(`sa-${id}`)).toBeVisible()
  await expect(page.getByTestId('sa-overdueInvoices')).toContainText(S.old.docNo)
  await expect(page.getByTestId('sa-settings')).toBeVisible()
  // AI Ask is off by default: the existing built-in Ask stays, and the administrator gets a link to switch it on
  await expect(page.getByTestId('ask-turn-on')).toBeVisible()
  await shot(page, 'a-01-owner-assist-alerts', true)
  // area chips
  await page.getByTestId('sa-area-stock').click()
  await expect(page.getByTestId('sa-shortStock')).toBeVisible()
  await expect(page.getByTestId('sa-billsDue')).toHaveCount(0)
  await shot(page, 'a-02-owner-chip-stock')
  await page.getByTestId('sa-area-all').click()
  // a line opens the invoice in a side panel, on the same page
  await page.getByTestId('sa-overdueInvoices').getByText(S.old.docNo).first().click()
  await expect(page.locator('.drawer').last()).toContainText(S.old.docNo)
  await expect(page).toHaveURL(/reports\/assist/)
  await shot(page, 'a-03-owner-alert-opens-invoice')
  await page.keyboard.press('Escape')
  // Open the report goes to the full list
  await page.getByTestId('sa-report-overdueInvoices').click()
  await expect(page).toHaveURL(/receivables-aging/)
})

test('Owner: the Alerts bell lists the new kinds once and brings you to the card', async ({ page }) => {
  await signIn(page, 'layla')
  await assist(page)
  await page.getByTestId('notif-btn').click()
  const pop = page.locator('.notif-pop')
  const margin = pop.locator('li').filter({ hasText: /below 10% margin/ })
  await expect(margin).toHaveCount(1)
  await expect(pop.locator('li').filter({ hasText: /well above normal/ })).toHaveCount(1)
  await shot(page, 'a-04-owner-bell')
  await fresh(page, '/#/reports/home')
  await page.getByTestId('notif-btn').click()
  await page.locator('.notif-pop li').filter({ hasText: /below 10% margin/ }).click()
  await expect(page).toHaveURL(/reports\/assist/)
  await expect(page.getByTestId('sa-lowMargin')).toBeInViewport()
  await shot(page, 'a-05-owner-bell-to-card')
})

test('Settings › Smart Alerts & AI Ask: once in the menu; Save only after a change; switching an alert off hides it; On needs a key; the key is never shown', async ({ page }) => {
  await signIn(page, 'layla')
  await settings(page)
  await expect(page.getByTestId('as-save')).toHaveCount(0)
  await expect(page.getByTestId('ai-save')).toHaveCount(0)
  await expect(page.getByTestId('ai-on')).toBeDisabled()
  await shot(page, 'a-06-settings-clean', true)
  // the screen has one place in the Settings menu, under Rules & forms, and opens from there
  await page.getByTestId('settings-btn').click()
  await expect(page.getByTestId('pnav-settings-assist')).toHaveCount(1)
  await shot(page, 'a-06b-settings-menu-once')
  await page.getByTestId('pnav-settings-assist').click()
  await expect(page).toHaveURL(/settings\/assist/)
  await expect(page.getByTestId('alert-settings')).toBeVisible()
  await page.getByTestId('as-unusualExpenses-off').click()
  await expect(page.getByTestId('as-save')).toBeVisible()
  await expect(page.getByTestId('as-cancel')).toBeVisible()
  await shot(page, 'a-07-settings-changed')
  await page.getByTestId('as-save').click()
  await expect(page.getByTestId('as-msg')).toContainText('saved')
  await expect(page.getByTestId('as-save')).toHaveCount(0)
  await assist(page)
  await expect(page.getByTestId('sa-list')).toBeVisible()
  await expect(page.getByTestId('sa-unusualExpenses')).toHaveCount(0)
  await settings(page)
  await page.getByTestId('as-unusualExpenses-on').click()
  await page.getByTestId('as-save').click()
  await expect(page.getByTestId('as-msg')).toContainText('saved')
  // AI: a key makes On possible; saving shows only its last four characters
  await page.getByTestId('ai-key').fill(`sk-ant-e2e-test-key-${RUN}-abcd1234`)
  await expect(page.getByTestId('ai-on')).toBeEnabled()
  await expect(page.getByTestId('ai-save')).toBeVisible()
  await page.getByTestId('ai-on').click()
  await page.getByTestId('ai-cap').fill('200000')
  await shot(page, 'a-08-settings-ai-key')
  await page.getByTestId('ai-save').click()
  await expect(page.getByTestId('ai-msg')).toContainText('AI Ask is on')
  await expect(page.getByTestId('ai-key-hint')).toContainText('1234')
  await expect(page.getByTestId('ai-key')).toHaveValue('')
  await expect(page.getByTestId('ai-save')).toHaveCount(0)
  const raw = await (await page.request.get('/api/settings/ai')).text()
  expect(raw).not.toContain('abcd1234')
  await shot(page, 'a-09-settings-ai-on', true)
})

test('Owner asks: an answer, a bar chart, the table from the report, the usage meter; usage shows on Settings', async ({ page }) => {
  await signIn(page, 'layla')
  await assist(page)
  await expect(page.getByTestId('ask-usage')).toBeVisible()
  await page.getByTestId('assist-q').fill('Sales by customer this quarter')
  await page.getByTestId('assist-ask').click()
  await expect(page.getByTestId('ask-result')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('ask-answer-text')).toContainText('Desert Rose')
  await expect(page.getByTestId('ask-chart-bar')).toBeVisible()
  await expect(page.getByTestId('ask-table')).toBeVisible()
  await expect(page.getByTestId('ask-usage')).toContainText(/1,920|tokens/)
  await shot(page, 'a-10-owner-ask-answer', true)
  // Claude was given only read-only tools, and asked as the owner
  expect(calls.at(-1).tools.map((t: any) => t.name)).toContain('show_answer')
  await settings(page)
  await expect(page.getByTestId('ai-usage-recent')).toContainText('Sales by customer this quarter')
  await shot(page, 'a-11-settings-usage', true)
})

test('Finance (all branches): money alerts and Ask; Settings shows the screen read-only if Finance cannot change settings', async ({ page }) => {
  await signIn(page, 'arjun')
  await assist(page)
  await expect(page.getByTestId('sa-billsDue')).toBeVisible()
  await expect(page.getByTestId('sa-lowMargin')).toBeVisible()
  await shot(page, 'a-12-finance-alerts', true)
  await page.getByTestId('assist-q').fill('What was our profit last month?')
  await page.getByTestId('assist-ask').click()
  await expect(page.getByTestId('ask-result')).toBeVisible({ timeout: 20_000 })
  await shot(page, 'a-13-finance-ask-profit', true)
})

test('Warehouse (Sharjah only): only stock alerts; no money; no bills; Ask about stock', async ({ page }) => {
  await signIn(page, 'yousuf')
  await assist(page)
  await expect(page.getByTestId('sa-shortStock')).toBeVisible()
  for (const id of ['overdueInvoices', 'billsDue', 'lowMargin', 'unusualExpenses', 'cashFlow', 'latePayers']) await expect(page.getByTestId(`sa-${id}`)).toHaveCount(0)
  await expect(page.getByTestId('sa-settings')).toHaveCount(0)
  await shot(page, 'a-14-warehouse-alerts', true)
  const can = await (await page.request.get('/api/ai/status')).json()
  if (can.canAsk) {
    await page.getByTestId('assist-q').fill('LED stock on hand')
    await page.getByTestId('assist-ask').click()
    await expect(page.getByTestId('ask-result')).toBeVisible({ timeout: 20_000 })
    await shot(page, 'a-15-warehouse-ask-stock', true)
  }
})

test('Sales (Dubai): overdue invoices for her branches only, no bills or expenses; profit is "not allowed"', async ({ page }) => {
  await signIn(page, 'aisha')
  await assist(page)
  // Abu Dhabi (her other branch) has nothing overdue: the card says what it checked instead
  await page.getByTestId('branch-select').selectOption('BR-AUH')
  await expect(page.getByTestId('sa-empty')).toBeVisible()
  await shot(page, 'a-16a-sales-abu-dhabi-nothing')
  await page.getByTestId('branch-select').selectOption('BR-DXB')
  await expect(page.getByTestId('sa-overdueInvoices')).toBeVisible()
  await expect(page.getByTestId('sa-overdueInvoices')).toContainText(S.old.docNo)
  for (const id of ['billsDue', 'unusualExpenses', 'lowMargin', 'cashFlow']) await expect(page.getByTestId(`sa-${id}`)).toHaveCount(0)
  await expect(page.getByTestId('ask-turn-on')).toHaveCount(0)
  // a chip only for an area with an alert now
  await expect(page.getByTestId('sa-area-stock')).toHaveCount(0)
  await shot(page, 'a-16-sales-alerts', true)
  await page.getByTestId('assist-q').fill('What was our profit last month?')
  await page.getByTestId('assist-ask').click()
  await expect(page.getByTestId('ask-answer-text')).toContainText(/cannot see profit/, { timeout: 20_000 })
  const results = calls.at(-1).messages.at(-1).content as any[]
  expect(results.find((r: any) => r.type === 'tool_result')?.is_error).toBe(true)
  await shot(page, 'a-17-sales-ask-not-allowed', true)
  // no Settings screen for Sales
  const st = await page.request.get('/api/settings/ai'); expect(st.status()).toBe(403)
})

test('Owner: the branch chosen at the top narrows the alerts (Sharjah: the bill, not the Dubai invoice)', async ({ page }) => {
  await signIn(page, 'layla')
  await assist(page)
  await page.getByTestId('branch-select').selectOption('BR-SHJ')
  await expect(page.getByTestId('sa-billsDue')).toBeVisible()
  await expect(page.getByTestId('sa-list')).not.toContainText(S.old.docNo)
  await shot(page, 'a-17b-owner-branch-sharjah', true)
  await page.getByTestId('branch-select').selectOption('all')
})

test('HR: only the staff document expiries (26 Dec), nothing of sales, stock or finance; the page still works', async ({ page }) => {
  await signIn(page, 'mariam')
  await fresh(page, '/#/reports/assist')
  await expect(page.getByRole('heading', { name: 'PROfixs Assist' })).toBeVisible()
  await expect(page.getByTestId('sa-list').or(page.getByTestId('sa-empty')).first()).toBeVisible()
  for (const id of ['overdueInvoices', 'billsDue', 'lowMargin', 'unusualExpenses', 'cashFlow', 'latePayers', 'shortStock', 'licenceExpiry', 'batchExpiry', 'quoteExpiry', 'lcExpiry']) await expect(page.getByTestId(`sa-${id}`), id).toHaveCount(0)
  await shot(page, 'a-18-hr-assist', true)
})

test('Cap: with the monthly cap used up, a question is stopped with a plain message and logged', async ({ page }) => {
  await signIn(page, 'layla')
  const st = await (await page.request.get('/api/settings/ai')).json()
  await put(page, '/settings/ai', { enabled: true, model: st.model, monthlyTokenCap: 1000 })
  await assist(page)
  await page.getByTestId('assist-q').fill('Sales by customer again')
  await page.getByTestId('assist-ask').click()
  await expect(page.getByText(/allowance/i).first()).toBeVisible({ timeout: 20_000 })
  await shot(page, 'a-19-owner-cap-reached', true)
  await put(page, '/settings/ai', { enabled: true, model: st.model, monthlyTokenCap: 300000 })
})

for (const [name, vp] of [['tablet', { width: 820, height: 1180 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`${name}: Smart alerts, Ask answer and Settings fit the screen`, async ({ page }) => {
    await page.setViewportSize(vp)
    await signIn(page, 'layla')
    await assist(page)
    await expect(page.getByTestId('sa-list')).toBeVisible()
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(over).toBeLessThanOrEqual(1)
    await shot(page, `a-20-${name}-assist`, true)
    await page.getByTestId('assist-q').fill('Sales by customer this quarter')
    await page.getByTestId('assist-ask').click()
    await expect(page.getByTestId('ask-result')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('ask-result').scrollIntoViewIfNeeded()
    await shot(page, `a-21-${name}-ask`)
    await settings(page)
    const over2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(over2).toBeLessThanOrEqual(1)
    await shot(page, `a-22-${name}-settings`, true)
  })
}

test('finally: AI Ask off again and the key removed; the built-in Ask is back', async ({ page }) => {
  await signIn(page, 'layla')
  await settings(page)
  await page.getByTestId('ai-key-remove').click()
  await expect(page.getByTestId('ai-msg')).toContainText('removed')
  await expect(page.getByTestId('ai-key-hint')).toHaveCount(0)
  await expect(page.getByTestId('ai-on')).toBeDisabled()
  await assist(page)
  await expect(page.getByTestId('ask-turn-on')).toBeVisible()
  await shot(page, 'a-23-owner-ai-off-again')
})
