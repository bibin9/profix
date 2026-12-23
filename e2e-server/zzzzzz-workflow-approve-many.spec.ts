import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, approving many at once (23 Dec): My Tasks shows a box only on documents whose rule allows it; the popup lists what is
   approved and its total, and afterwards what happened to each. */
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
const rule = (id: string, name: string, amountFrom: number, extra: object = {}, roles = ['finance'], amountTo?: number) => ({ id, name, gate: 'sales_order.confirm', active: true, conditions: { amountFrom, ...(amountTo ? { amountTo } : {}) }, levels: [{ name: '', need: 'any', roles, users: [] }], ...extra })
const order = async (page: Page, qty: number) => { await as(page, 'aisha'); const o = await call<Doc>(page, '/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty }] }); const r = await call<{ requestId: string }>(page, '/approvals', { docType: 'sales_order', docId: o.id }); return { ...o, req: r.requestId } }
const tasks = async (page: Page, who: string) => { await signIn(page, who); await page.setViewportSize({ width: 1280, height: 1100 }); await page.goto('/#/reports/approvals'); await page.reload(); await expect(page.getByTestId('pa-tab-mine')).toBeVisible({ timeout: 20_000 }) }
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); await publishApi(page, {}); await page.close() })

test('the Owner allows it on a rule for orders; a rule for receipts has no such choice', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, { approvals: [rule('r1', 'Everyday orders', 0)] })
  await signIn(page, 'layla'); await page.setViewportSize({ width: 1280, height: 1300 }); await page.goto('/#/settings/process'); await page.reload()
  await page.getByTestId('ps-open-sales_order').click(); await page.getByLabel('Edit Everyday orders').or(page.getByTestId('ps-rule-Everyday orders').getByRole('button', { name: /edit/i })).first().click()
  await page.getByTestId('ps-rule-bulk').check(); await page.getByTestId('ps-rule-bulk').scrollIntoViewIfNeeded(); await shot(page, '2i-01-allow-it-on-a-rule'); await page.getByTestId('ps-rule-save').click(); await page.getByTestId('ps-panel-close').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Small orders together'); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-live-note')).toContainText('Small orders together')
  await page.getByTestId('ps-open-payment').click(); await page.getByTestId('ps-rule-new').click(); await expect(page.getByTestId('ps-rule-separate')).toBeVisible(); await expect(page.getByTestId('ps-rule-bulk')).toHaveCount(0)
})

test('Finance chooses several, sees the list and the total, approves, and sees what happened to each', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, { approvals: [rule('r1', 'Everyday orders', 0, { bulk: true }, ['finance'], 2000), rule('r2', 'Large orders', 2000.01)] })
  const small = [await order(page, 1), await order(page, 2), await order(page, 3)], big = await order(page, 500)
  await tasks(page, 'arjun'); await expect(page.getByTestId(`pa-pick-${small[0]!.docNo}`)).toBeVisible(); await expect(page.getByTestId(`pa-pick-${big.docNo}`)).toHaveCount(0); await expect(page.getByTestId('pa-many-open')).toHaveCount(0); await shot(page, '2i-02-my-tasks')
  await page.getByTestId('pa-many-all').check(); await page.getByTestId(`pa-pick-${small[2]!.docNo}`).uncheck(); await expect(page.getByTestId('pa-many-open')).toBeVisible(); await page.getByTestId(`pa-pick-${small[2]!.docNo}`).check(); await shot(page, '2i-03-chosen')
  await page.getByTestId('pa-many-open').click(); for (const s of small) await expect(page.getByTestId(`pa-many-${s.docNo}`)).toBeVisible(); await expect(page.getByTestId('pa-many-pop')).toContainText('Total'); await shot(page, '2i-04-check-the-list')
  // while the popup is open its maker takes one of them back
  const ctx = await page.context().browser()!.newContext({ baseURL: page.url().split('/#')[0] }), other = await ctx.newPage(); await as(other, 'aisha'); await call(other, `/approvals/${small[1]!.req}/withdraw`); await ctx.close()
  await page.getByTestId('pa-many-save').click(); await expect(page.getByTestId(`pa-many-${small[1]!.docNo}`)).toContainText('already withdrawn'); await expect(page.getByTestId(`pa-many-${small[0]!.docNo}`)).toContainText('has been told'); await shot(page, '2i-05-what-happened')
  await page.getByTestId('pa-many-close').click(); for (const s of small) await expect(page.getByTestId(`pa-row-${s.docNo}`)).toHaveCount(0); await expect(page.getByTestId(`pa-row-${big.docNo}`)).toBeVisible()
  await page.getByTestId('pa-tab-done').click(); await expect(page.getByTestId(`pa-row-${small[0]!.docNo}`)).toBeVisible(); await expect(page.locator('.pa-pick')).toHaveCount(0)
  // Sales can go on with the approved ones, and only with those
  await as(page, 'aisha'); for (const [s, yes] of [[small[0]!, true], [small[1]!, false], [big, false]] as const) expect(((await (await page.request.get(`/api/sales-orders/${s.id}`)).json()) as Doc).actions.includes('confirm')).toBe(yes)
})

test('people with nothing to approve together do not see it; the filters decide what is chosen; phone and Arabic fit', async ({ page }) => {
  await as(page, 'layla'); await publishApi(page, { approvals: [rule('r1', 'Everyday orders', 0, { bulk: true })] }); const a = await order(page, 1), b = await order(page, 2)
  for (const who of ['aisha', 'yousuf', 'mariam']) { await tasks(page, who); await expect(page.getByTestId('pa-many')).toHaveCount(0); await expect(page.locator('.pa-pick')).toHaveCount(0) }
  await tasks(page, 'arjun'); await page.getByTestId('pa-many-all').check(); await page.getByTestId('pa-find').fill(a.docNo); await expect(page.getByTestId('pa-many')).toHaveCount(0); await page.getByTestId('pa-find').fill('')
  for (const w of [360, 390]) { await page.setViewportSize({ width: w, height: 1100 }); expect(await wide(page)).toBeLessThanOrEqual(0); await page.getByTestId('pa-many-open').click(); await expect(page.getByTestId(`pa-many-${b.docNo}`)).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, `2i-06-phone-popup-${w}`); await page.keyboard.press('Escape'); await page.getByTestId(`pa-row-${b.docNo}`).scrollIntoViewIfNeeded(); await shot(page, `2i-07-phone-${w}`) }
  await page.setViewportSize({ width: 1280, height: 1000 }); await page.goto('/'); await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.goto('/#/reports/approvals'); await page.getByTestId('pa-many-all').check(); await page.getByTestId('pa-many-open').click(); await expect(page.getByTestId('pa-many-pop')).toContainText('الإجمالي'); await shot(page, '2i-08-arabic-dark'); await page.getByTestId('pa-many-save').click(); await expect(page.getByTestId('pa-many-close')).toBeVisible()
})
