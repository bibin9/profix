import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, step 2E (23 Dec): a whole process walked through under Test a document. The Owner sees each document in
   order, who can do it, who approves and by when, what it moves, and what would get stuck; for a sample or a saved document.
   Nothing is written. The auditor may test, others do not have the screen. What it says is checked against a real order. */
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
const publishApi = async (page: Page, definition: object, tpl = 'pt-sales') => { await page.request.get('/api/process/setup'); await call(page, `/process/templates/${tpl}/draft`, { definition }, 'put'); await call(page, `/process/templates/${tpl}/publish`, { note: 'browser test' }) }
const order = (page: Page, qty: number, wh = 'WH-DXB-MAIN') => call<Doc>(page, '/sales-orders', { customerId: CUST, wh, lines: [{ sku: 'LED-18', qty }] })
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


const open = async (page: Page, flow = 'sales', tall = true) => { if (tall) await page.setViewportSize({ width: 1280, height: 1900 }); await page.goto('/#/settings/process'); await page.reload(); if (flow !== 'sales') await page.getByTestId(`ps-flow-${flow}`).click(); await page.getByTestId('ps-test').click(); await expect(page.getByTestId('ps-test-panel')).toBeVisible() }
const run = async (page: Page) => { await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-result')).toBeVisible() }
const step = (page: Page, id: string) => page.getByTestId(`ps-t-step-${id}`)
const steps = (page: Page) => page.locator('.ps-sim > li').evaluateAll(l => l.map(x => x.getAttribute('data-testid')!.replace('ps-t-step-', '')))
const FLOW = (levels: object[]) => ({ approvals: [rule([]).approvals[0]!].map(r => ({ ...r, levels })) })
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); await publishApi(page, {}); await publishApi(page, {}, 'pt-purchase'); await page.close() })

test('the standard flows: every document in order, who does it and what it moves; nothing is saved', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, {}); await signIn(page, 'layla'); await open(page); await shot(page, '2e-01-test-a-document-empty')
  const before = (await (await page.request.get('/api/sales-orders')).text()).length
  await run(page); expect((await steps(page)).slice(0, 7)).toEqual(['enquiry', 'quotation', 'sales_order', 'delivery_note', 'invoice', 'delivery_receipt', 'payment'])
  await expect(page.getByTestId('ps-t-sum')).toHaveText('No approval on the way.'); await expect(page.getByTestId('ps-t-who-sales_order')).toContainText('Aisha Karim'); await expect(page.getByTestId('ps-t-who-payment')).not.toContainText('Aisha'); await expect(step(page, 'delivery_note')).toContainText('leave stock'); await expect(step(page, 'sales_return')).toContainText('Only if something comes back')
  await shot(page, '2e-02-standard-sale')
  await page.getByTestId('ps-t-service').check(); await run(page); await expect(step(page, 'delivery_note')).toContainText('Not needed for services'); await expect(page.getByTestId('ps-t-who-delivery_note')).toHaveCount(0); await shot(page, '2e-03-services-only')
  for (const [flow, first] of [['purchase', 'material_request'], ['transfer', 'transfer'], ['books', 'journal']] as const) { await open(page, flow); await run(page); expect((await steps(page))[0]).toBe(first); if (flow === 'books') await expect(page.getByTestId('ps-t-doc')).toHaveCount(0); await shot(page, `2e-04-${flow}`) }
  expect((await (await page.request.get('/api/sales-orders')).text()).length).toBe(before)
})

test('the order of documents is chosen in the test, and the documents change places', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, { rules: { saleOrder: ['delivery_first', 'invoice_first', 'together'] } }); await signIn(page, 'layla'); await open(page); await run(page)
  const main = async () => (await steps(page)).filter(x => ['delivery_note', 'invoice', 'payment'].includes(x))
  expect(await main()).toEqual(['delivery_note', 'invoice', 'payment'])
  await page.getByTestId('ps-t-order').selectOption('invoice_first'); await expect.poll(main).toEqual(['invoice', 'delivery_note', 'payment']); await expect(step(page, 'invoice')).toContainText('stay reserved')
  await page.getByTestId('ps-t-order').selectOption('together'); await expect(step(page, 'invoice')).toContainText('Together with the step before'); await shot(page, '2e-06-delivery-and-invoice-together')
  // paid first is an order on its own: nothing to choose, the money comes before the goods
  await publishApi(page, { rules: { saleOrder: ['pay_first'] } }); await open(page); await run(page); expect(await main()).toEqual(['invoice', 'payment', 'delivery_note']); await expect(page.getByTestId('ps-t-order')).toHaveCount(0); await shot(page, '2e-05-paid-first')
})

test('approvals: the people, the times, and what would get stuck; the real order then goes to the same person', async ({ page }) => {
  await as(page, 'layla'); await managers(page, 'omar', ['BR-DXB']); await managers(page, null, ['BR-SHJ'])
  await publishApi(page, FLOW([lv({ positions: ['branch_manager'], remindAfterHours: 2, escalateAfterHours: 5, escalateToRole: 'owner' }), FIN]))
  await signIn(page, 'layla'); await open(page); await page.getByTestId('ps-t-branch').selectOption({ label: 'Dubai' }); await page.getByTestId('ps-t-maker').selectOption({ label: 'Aisha Karim' }); await run(page)
  await expect(page.getByTestId('ps-t-sum')).toHaveText('One document waits for approval.'); await expect(page.getByTestId('ps-t-people-sales_order')).toContainText('Omar Farouk'); await expect(page.getByTestId('ps-t-people-sales_order')).toContainText('Arjun Menon'); await expect(page.getByTestId('ps-t-when-sales_order')).toContainText('reminder on'); await expect(page.getByTestId('ps-t-when-sales_order')).toContainText('late on'); await shot(page, '2e-07-approvals-people-and-times')
  await as(page, 'aisha'); const d = await order(page, 20); await call(page, '/approvals', { docType: 'sales_order', docId: d.id })
  const asked = async (who: string) => { await as(page, who); return ((await (await page.request.get('/api/approvals?scope=mine')).json()) as { docNo: string }[]).some(r => r.docNo === d.docNo) }
  expect(await asked('omar')).toBe(true); expect(await asked('arjun')).toBe(false)
  await signIn(page, 'layla'); await open(page); await page.getByTestId('ps-t-branch').selectOption({ label: 'Sharjah' }); await run(page)
  await expect(page.getByTestId('ps-t-warn-sales_order')).toContainText('goes to the Owner'); await expect(page.getByTestId('ps-t-sum')).toContainText('One thing to look at.'); await shot(page, '2e-08-sharjah-has-no-branch-manager')
  await page.getByTestId('ps-t-amount').fill('100'); await run(page); await expect(page.getByTestId('ps-t-warn-sales_order')).toHaveCount(0); await expect(page.getByTestId('ps-t-gate-sales_order')).toHaveText('No approval needed.')
})

test('a saved document: its own amount, branch and sender; an unknown number is refused; a draft setup can be tried on it', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, FLOW([FIN])); await as(page, 'aisha'); const small = await order(page, 2), big = await order(page, 30)
  await signIn(page, 'layla'); await open(page)
  await page.getByTestId('ps-t-doc').fill('SO-0000'); await expect(page.getByTestId('ps-t-amount')).toHaveCount(0); await page.getByTestId('ps-t-run').click(); await expect(page.getByText(/SO-0000/).first()).toBeVisible(); await expect(page.getByTestId('ps-t-result')).toHaveCount(0); await shot(page, '2e-09-number-not-found')
  await page.getByTestId('ps-t-doc').fill(big.docNo.toLowerCase()); await run(page); await expect(page.getByTestId('ps-t-saved')).toContainText(big.docNo); await expect(page.getByTestId('ps-t-saved')).toContainText('Aisha Karim'); await expect(page.getByTestId('ps-t-saved')).toContainText('Dubai'); await expect(page.getByTestId('ps-t-people-sales_order')).toContainText('Arjun Menon'); await shot(page, '2e-10-saved-order')
  await page.getByTestId('ps-t-doc').fill(small.docNo); await expect(page.getByTestId('ps-t-result')).toHaveCount(0); await run(page); await expect(page.getByTestId('ps-t-gate-sales_order')).toHaveText('No approval needed.')
  await call(page, '/process/templates/pt-sales/draft', { definition: rule([OWN], { conditions: {} }) }, 'put'); await open(page); await page.getByTestId('ps-t-doc').fill(small.docNo); await expect(page.getByTestId('ps-t-draft')).toBeChecked(); await run(page); await expect(page.getByTestId('ps-t-people-sales_order')).toContainText('Layla Haddad'); await page.getByTestId('ps-t-draft').uncheck(); await run(page); await expect(page.getByTestId('ps-t-gate-sales_order')).toHaveText('No approval needed.')
  await page.getByTestId('ps-t-doc').fill(''); await expect(page.getByTestId('ps-t-amount')).toBeVisible()
  await publishApi(page, {})
})

test('who may test: the auditor yes, Sales, Finance, Warehouse and HR do not have the screen', async ({ page }) => {
  await signIn(page, 'salma'); await open(page); await run(page); await expect(page.getByTestId('ps-t-sum')).toBeVisible(); await expect(page.getByTestId('ps-publish')).toHaveCount(0); await shot(page, '2e-11-auditor')
  for (const who of ['aisha', 'arjun', 'yousuf', 'mariam']) { await signIn(page, who); await page.goto('/#/settings/process'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.waitForTimeout(1000); await expect(page.getByTestId('ps-test')).toHaveCount(0) }
  await shot(page, '2e-12-hr-cannot-open')
})

test('on a phone, in Arabic and in dark: nothing is cut off', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, FLOW([lv({ roles: ['finance'], remindAfterHours: 2, escalateAfterHours: 5, escalateToRole: 'owner' })]))
  await signIn(page, 'layla'); await page.setViewportSize({ width: 390, height: 1500 }); await open(page, 'sales', false); await run(page); await page.getByTestId('ps-t-result').scrollIntoViewIfNeeded(); expect(await wide(page)).toBeLessThanOrEqual(0)
  expect(await page.locator('.ps-sim').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0); await step(page, 'delivery_note').scrollIntoViewIfNeeded(); await shot(page, '2e-13-phone')
  await page.setViewportSize({ width: 1280, height: 1900 }); await page.goto('/'); await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await open(page); await run(page)
  await expect(page.getByTestId('ps-t-sum')).toContainText('مستند واحد ينتظر الموافقة'); await expect(step(page, 'delivery_note')).toContainText('تخرج البضاعة'); await shot(page, '2e-14-arabic-dark')
})
