import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import http from 'node:http'
import { execFileSync } from 'node:child_process'

/* CRM stage 4: suggestions with their reasons on My Work, the customer and the deal, each gone once its next step is taken; and
   Claude's summary before a meeting and first draft of a message. Both are off until switched on. The AI service is a stand-in on
   port 4199 (e2e-server/start.sh). Every role, Arabic and phone. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]+$/, '')}/${process.env.DB ?? 'profix_e2e'}`
let n = 0
const shot = async (page: Page, name: string, at?: string) => { n++; if (DIR) { if (at) await page.getByTestId(at).first().scrollIntoViewIfNeeded(); await page.waitForTimeout(700); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const open = async (page: Page, at: string) => { await page.goto(`/#/${at}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const panel = async (page: Page, p: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(p))}#/crm/customers`); await expect(page.locator('.drawer, .modal, [role=dialog]').first()).toBeVisible({ timeout: 15_000 }) }
const customer = (page: Page, id: string) => panel(page, { kind: 'party', type: 'customers', id })
const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text }).last()).toBeVisible()
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 950 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
let api: APIRequestContext, mock: http.Server, aisha = '', deal: R = {}, model = {} as R
const cust: Record<string, R> = {}, asked: R[] = []
let answer: R = {}, status = 200
const send = async (m: 'post' | 'put', u: string, data: object) => { const r = await api[m](`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>

test.beforeAll(async ({ playwright }) => {
  mock = http.createServer((req, res) => { let raw = ''; req.on('data', c => { raw += c }); req.on('end', () => { asked.push(JSON.parse(raw || '{}')); res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(status === 200 ? { id: 'msg_e2e', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: JSON.stringify(answer) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 120 } } : { type: 'error', error: { type: 'api_error', message: 'x' } })) }) })
  await new Promise<void>(r => mock.listen(4199, '127.0.0.1', () => r()))
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  aisha = (await get('/crm-setup')).people.find((p: R) => p.name.startsWith('Aisha')).id
  for (const [k, name] of [['repeat', 'Creek Tower Maintenance'], ['quiet', 'Marina Bay Contracting'], ['drop', 'Oasis Gardens Trading'], ['pair', 'Pearl Lobby Fitout'], ['stay', 'Harbour Lights Cafe']] as const)
    cust[k] = await send('post', '/customers', { name: `${name} ${T}`, contact: 'Huda Karam', phone: `0509${T}${k.length}`, email: `${k}${T}@shop.example`, city: 'Dubai', category: 'Contractor', creditDays: 180, creditLimit: '90000', salesmanId: aisha })
  const sell = (c: string, d: number, ...lines: [string, number][]) => send('post', '/sales-invoices', { date: day(-d), customerId: cust[c]!.id, wh: 'WH-DXB-MAIN', lines: lines.map(([sku, qty]) => ({ sku, qty, unitPrice: '60' })) })
  for (const d of [118, 88, 58, 28]) { await sell('repeat', d, ['LED-18', 4]); await sell('stay', d, ['LED-18', 3]) }
  for (const d of [110, 100, 90, 80, 70]) await sell('quiet', d, ['LED-18', 1])
  for (const d of [170, 140, 110]) await sell('drop', d, ['LED-18', 12])
  await sell('drop', 20, ['LED-18', 2])
  deal = await send('post', '/deals', { title: `Pearl lobby lights ${T}`, customerId: cust.pair!.id, expectedClose: day(20), amount: '8000', ownerId: aisha, branchId: 'BR-DXB' })
  model = await get('/settings/ai')
})
test.afterAll(async () => { await send('put', '/crm-setup/suggestions', { on: false }); await send('put', '/settings/ai', { enabled: model.enabled, crmHelp: false, model: model.model, monthlyTokenCap: model.monthlyTokenCap }); await api.dispose(); await new Promise<void>(r => mock.close(() => r())) })

test('off by default: no suggestions and no writing help anywhere; the sales manager switches suggestions on', async ({ page }) => {
  await signIn(page, 'aisha'); await customer(page, cust.repeat!.id); await expect(page.getByTestId('msg-write')).toBeVisible()
  for (const x of ['sug-panel', 'brief-open']) await expect(page.getByTestId(x)).toHaveCount(0)
  await page.getByTestId('msg-write').click(); await expect(page.getByTestId('msg-form')).toBeVisible(); await expect(page.getByTestId('draft-open')).toHaveCount(0)
  await open(page, 'crm/my-work'); await expect(page.getByTestId('mw-suggestions')).toHaveCount(0)
  await signIn(page, 'layla'); await open(page, 'crm/settings'); await page.getByTestId('sug-on').scrollIntoViewIfNeeded(); await expect(page.getByTestId('sug-off')).toHaveClass(/on/)
  await page.getByTestId('sug-on').click(); await toast(page, 'Suggestions are on.'); await expect(page.getByTestId('sug-on')).toHaveClass(/on/); await shot(page, 'manager-switches-suggestions-on', 'sug-on')
})
test('sales: My Work lists who to call and why; a planned call takes the line away', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, 'crm/my-work'); const box = page.getByTestId('mw-suggestions'); await expect(box).toBeVisible(); await expect(page.getByTestId('sug-soon')).toContainText('about AED')
  expect(await box.getByTestId('sug-list').locator('li').count()).toBeLessThanOrEqual(3); await shot(page, 'sales-my-work-suggestions', 'mw-suggestions')
  if (await page.getByTestId('sug-all').count()) await page.getByTestId('sug-all').click()
  const line = box.locator('li', { hasText: `Marina Bay Contracting ${T}` }); await expect(line).toContainText('Usually buys every 10 days. The last invoice was 70 days ago.')
  await expect(line.getByTestId('sug-quote')).toHaveCount(0); await line.getByTestId('sug-plan').click()
  await expect(page.getByTestId('act-subject')).toHaveValue('Ask why they stopped buying'); await shot(page, 'sales-plan-a-call-filled-in'); await page.getByTestId('act-save').click()
  await expect(line).toHaveCount(0); await shot(page, 'sales-line-gone-after-planning', 'mw-suggestions')
})
test('sales: the items a customer buys again go into a new quotation, and the line goes once it is saved', async ({ page }) => {
  await signIn(page, 'aisha'); await customer(page, cust.repeat!.id); await expect(page.getByTestId('sug-repeat')).toContainText('4 about every 30 days, last 28 days ago'); await shot(page, 'sales-customer-due-to-buy-again', 'sug-panel')
  await page.getByTestId('sug-repeat').getByTestId('sug-quote').click(); await expect(page.getByTestId('qn-customer')).toHaveValue(cust.repeat!.id); await expect(page.getByTestId('qty-LED-18')).toHaveValue('4')
  await shot(page, 'sales-quotation-filled-in'); await page.getByTestId('qn-save').click(); await toast(page, 'draft'); await expect(page.getByTestId('quote-submit')).toBeVisible()
  await customer(page, cust.repeat!.id); await expect(page.getByTestId('msg-write')).toBeVisible(); await expect(page.getByTestId('sug-repeat')).toHaveCount(0)
})
test('"Not now" hides a line for that person only; a deal left alone says so', async ({ page }) => {
  await signIn(page, 'aisha'); await customer(page, cust.drop!.id); await expect(page.getByTestId('sug-drop')).toContainText('94% less'); await shot(page, 'sales-customer-buys-less', 'sug-panel')
  await page.getByTestId('sug-drop').getByTestId('sug-hide').click(); await toast(page, 'Hidden for 30 days, for you only.'); await expect(page.getByTestId('sug-drop')).toHaveCount(0)
  await signIn(page, 'layla'); await customer(page, cust.drop!.id); await expect(page.getByTestId('sug-drop')).toBeVisible()
  await panel(page, { kind: 'deal', id: deal.id }); await expect(page.getByTestId('msg-write')).toBeVisible(); await expect(page.getByTestId('sug-panel')).toHaveCount(0)
  // the same deal, had it been opened 40 days ago with nobody following it up
  execFileSync('psql', [DB, '-q', '-v', 'ON_ERROR_STOP=1', '-c', `UPDATE deal SET created = current_date - 40 WHERE id = '${deal.id}'`])
  await panel(page, { kind: 'deal', id: deal.id }); await expect(page.getByTestId('sug-pace')).toContainText('No contact for'); await shot(page, 'owner-deal-left-alone', 'sug-panel')
})
test('administrator: summaries and drafts are switched on beside AI Ask, with the same key and cap', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'settings/assist'); await expect(page.getByTestId('ai-settings')).toBeVisible()
  if (!model.hasKey) { await expect(page.getByTestId('ai-crm-on')).toBeDisabled(); await page.getByTestId('ai-key').fill('sk-ant-e2e-key-0123456789') }
  await page.getByTestId('ai-crm-on').click(); await shot(page, 'administrator-turns-on-writing-help', 'ai-crm-on'); await page.getByTestId('ai-save').click(); await expect(page.getByTestId('ai-save')).toHaveCount(0)
  expect((await get('/settings/ai')).crmHelp).toBe(true); expect((await get('/settings/ai')).enabled).toBe(model.enabled)
})
test('sales: a summary before a meeting, with a wrong figure left out; no phone or email leaves; a failure can be tried again', async ({ page }) => {
  answer = { headline: 'They buy LED panels every month.', points: ['They bought 16 pieces of LED Panel 18W in the last 12 months.', 'They owe 77,777 AED.'], ask: ['Do they need more for the next site?'] }; asked.length = 0
  await signIn(page, 'aisha'); await customer(page, cust.repeat!.id); await page.getByTestId('brief-open').click(); await expect(page.getByTestId('brief-text')).toContainText('They bought 16 pieces')
  await expect(page.getByTestId('brief-text')).not.toContainText('77,777'); await expect(page.getByTestId('brief-used')).toContainText('1 point was left out'); await expect(page.getByTestId('brief-used')).toContainText('It read: 4 invoices')
  const sent = JSON.stringify(asked[0]); expect(asked).toHaveLength(1); expect(sent).not.toContain(`repeat${T}@shop.example`); expect(sent).not.toContain(`0509${T}`); await shot(page, 'sales-summary-before-a-meeting')
  status = 400; await customer(page, cust.repeat!.id); await page.getByTestId('brief-open').click(); await expect(page.getByTestId('brief-error')).toBeVisible(); await shot(page, 'sales-summary-failed')
  status = 200; await page.getByTestId('brief-again').click(); await expect(page.getByTestId('brief-text')).toBeVisible()
})
test('sales: a first draft fills in the message, names a figure to check, and nothing goes out by itself', async ({ page }) => {
  answer = { subject: 'Your next order', body: 'Dear Huda, your LED panels are due again. We can give 15% off this week. Regards, Aisha' }
  await signIn(page, 'aisha'); await customer(page, cust.repeat!.id); await page.getByTestId('msg-write').click(); await page.getByTestId('draft-open').click()
  await page.getByTestId('draft-purpose').selectOption('Something else'); await expect(page.getByTestId('draft-write')).toBeDisabled(); await page.getByTestId('draft-words').fill('Ask for the monthly order'); await shot(page, 'sales-ask-for-a-draft', 'draft-help')
  await page.getByTestId('draft-write').click(); await expect(page.getByTestId('msg-body')).toHaveValue(/due again/); await expect(page.getByTestId('msg-subject')).toHaveValue('Your next order')
  await expect(page.getByTestId('draft-note')).toContainText('15%'); await shot(page, 'sales-draft-to-read-and-change', 'msg-body')
  await customer(page, cust.repeat!.id); await expect(page.getByTestId('msg-write')).toBeVisible(); await expect(page.getByTestId('msg-list').filter({ hasText: 'Your next order' })).toHaveCount(0)
})
test('Finance, Sharjah warehouse and HR see only what their role opens', async ({ page }) => {
  for (const who of ['arjun', 'yousuf', 'mariam']) {
    await signIn(page, who); const r = await page.request.get('/api/crm-suggestions'), mine = r.ok() ? (await r.json()).rows as R[] : []
    if (who === 'mariam') expect(r.status()).toBe(403); if (who === 'yousuf') expect(mine.filter(x => x.name.endsWith(T))).toEqual([])
    await open(page, 'crm/my-work'); await page.waitForTimeout(800); if (!r.ok()) await expect(page.getByTestId('mw-suggestions')).toHaveCount(0)
    await expect(page.getByTestId('sug-plan')).toHaveCount(0); await shot(page, `${who === 'arjun' ? 'finance' : who === 'yousuf' ? 'warehouse' : 'hr'}-my-work`)
  }
})
test('phone and Arabic: My Work, the customer and the summary fit and read right', async ({ page }) => {
  answer = { headline: 'يشترون مصابيح LED كل شهر.', points: ['اشتروا 16 قطعة خلال آخر 12 شهراً.'], ask: ['هل يحتاجون المزيد؟'] }
  await signIn(page, 'aisha'); await page.setViewportSize({ width: 390, height: 844 }); await open(page, 'crm/my-work'); await expect(page.getByTestId('mw-suggestions')).toBeVisible(); await shot(page, 'phone-my-work', 'mw-suggestions')
  // the actions stand under the text, not over it
  for (const li of await page.locator('.act-item').all()) { const a = (await li.locator('.act-body').boundingBox())!, b = (await li.locator('.rem-acts').boundingBox())!; expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1) }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await page.evaluate(() => { const k = Object.keys(localStorage).find(x => x.endsWith('qanat.prefs')) ?? 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: 'ar' })) })
  await page.setViewportSize({ width: 1360, height: 950 }); await open(page, 'crm/my-work'); await expect(page.getByTestId('mw-suggestions')).toBeVisible(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('sug-plan').first()).not.toContainText(/[A-Za-z]/); await expect(page.locator('.kpis')).not.toContainText(/[A-Za-z]/); await expect(page.locator('[data-testid=mw-due] .rem-acts').first()).not.toContainText(/[A-Za-z]/); await shot(page, 'arabic-my-work', 'mw-suggestions')
  await customer(page, cust.repeat!.id); await page.getByTestId('brief-open').click(); await expect(page.getByTestId('brief-text')).toContainText('يشترون'); await expect(page.getByTestId('brief-used')).not.toContainText(/invoice|message/); expect(asked.at(-1)!.system).toContain('Arabic'); await shot(page, 'arabic-summary')
})
