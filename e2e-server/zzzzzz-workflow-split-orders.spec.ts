import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, Phase 3 step 5: approval by the total over several days, so one large order made as several small ones does not slip
   through. Layla (Owner) sets the rule and approves; Aisha (Sales, Dubai and Abu Dhabi) makes the orders; Yousuf (Warehouse, Sharjah)
   and Mariam (HR) see none of them; Arjun (Finance) enters supplier bills; Mariam sends the claims. The standard flow is put back. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/split-${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload() }
const toast = (page: Page) => page.locator('.toast').last()
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const inbox = async (page: Page) => { await go(page, 'reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId('pa-tab-mine').click() }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const studio = async (page: Page, flow: string, step: string) => { await go(page, 'settings/process'); await page.getByTestId(`ps-flow-${flow}`).click(); await page.getByTestId(`ps-open-${step}`).click() }
const publish = async (page: Page) => { await page.getByTestId('ps-step-panel').getByRole('button', { name: 'Done' }).click(); await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Many small ones'); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-publish-save')).toHaveCount(0) }
const openOrder = async (page: Page, no: string, branch = 'Dubai') => { await go(page, 'sales/orders'); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.getByTestId('branch-select').selectOption({ label: branch }); await page.getByRole('row', { name: new RegExp(no) }).first().click() }
const lang = (page: Page, l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
const stamp = String(Date.now() % 100000), CUST = `Split Trading ${stamp}`
let cust = '', SERVICE = '', first: Row = {}, second: Row = {}
const order = (page: Page, qty: number, wh = 'WH-DXB-MAIN', more: Row[] = []) => api(page, 'post', '/sales-orders', { customerId: cust, wh, lines: [{ sku: 'MCB-32', qty, unitPrice: '100' }, ...more] }) // 105 each with VAT

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await api(page, 'get', '/process/setup')
  cust = (await api(page, 'post', '/customers', { name: CUST, phone: '+971501234567', emirate: 'Dubai', creditLimit: '100000', creditDays: 30 })).id
  SERVICE = `SPL-${stamp}`; await api(page, 'post', '/items', { brand: 'Generic', sku: SERVICE, name: `Site visit ${SERVICE}`, uom: 'PCS', kind: 'service', salePrice: '300' })
  await page.close()
})
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  for (const f of ['sales', 'purchase', 'books']) { await api(page, 'put', `/process/templates/pt-${f}/draft`, { definition: {} }); await api(page, 'post', `/process/templates/pt-${f}/publish`, { note: 'standard again' }) }
  await page.close()
})

test('Owner: adds it from the ready-made approvals; a wrong number of days cannot be added; the rule reads in plain words', async ({ page }) => {
  await signIn(page, 'layla'); await studio(page, 'sales', 'sales_order')
  await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-split')).toContainText('Many small ones'); await shot(page, '01-ready-made')
  await page.getByTestId('ready-split').click(); await expect(page.getByTestId('ready-days')).toHaveValue('7')
  for (const d of ['0', '91']) { await page.getByTestId('ready-days').fill(d); await expect(page.getByTestId('ready-add')).toBeDisabled() }
  await page.getByTestId('ready-days').fill('7'); await page.getByTestId('ready-from').fill('1050'); await page.getByTestId('ready-w1').selectOption('r:owner'); await shot(page, '02-how-much-and-how-many-days'); await page.getByTestId('ready-add').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('total over 7 days for the same customer, supplier or employee is above 1,050'); await shot(page, '03-rule-in-words')
  // the same condition can be made by hand: the days come with it, and are needed
  await page.getByTestId('ps-rule-edit-Above AED 1,050 over 7 days').click(); await expect(page.getByTestId('ps-when-days-0-0')).toHaveValue('7'); await page.getByTestId('ps-when-days-0-0').scrollIntoViewIfNeeded(); await shot(page, '04-the-condition')
  await page.getByTestId('ps-when-days-0-0').fill(''); await expect(page.getByTestId('ps-rule-save')).toBeDisabled(); await expect(page.getByTestId('ps-rule-problems')).toContainText('from 1 to 90'); await shot(page, '05-days-missing')
  await page.getByTestId('ps-when-op-0-0').selectOption('gte'); await page.getByTestId('ps-when-days-0-0').fill('5'); await page.getByTestId('ps-when-op-0-0').selectOption('gt'); await expect(page.getByTestId('ps-when-days-0-0')).toHaveValue('5')
  await page.getByTestId('ps-when-field-0-0').selectOption('amount'); await none(page, 'ps-when-days-0-0'); await page.getByTestId('ps-when-field-0-0').selectOption('recentTotal'); await expect(page.getByTestId('ps-when-days-0-0')).toHaveValue('7')
  await page.getByTestId('ps-when-0').locator('.ps-when-num input').first().fill('1050'); await page.getByTestId('ps-rule-save').click(); await publish(page)
})

test('Owner: the test panel adds the other documents of the same days', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'settings/process'); await page.getByTestId('ps-test').click()
  await page.getByTestId('ps-t-amount').fill('600'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-gate-sales_order')).toHaveText('No approval needed.')
  await page.getByTestId('ps-t-recent').fill('500'); await page.getByTestId('ps-t-run').click(); await expect(page.getByTestId('ps-t-gate-sales_order')).toContainText('total over 7 days AED 1,100.00 is above AED 1,050.00'); await page.getByTestId('ps-t-gate-sales_order').scrollIntoViewIfNeeded(); await shot(page, '06-test-a-document')
})

test('Sales: small orders go ahead until together they pass the limit; then only "send for approval" is offered, with the reason', async ({ page }) => {
  await signIn(page, 'aisha'); first = await order(page, 6); await openOrder(page, first.docNo); await page.getByTestId('so-submit').click(); await expect(toast(page)).toContainText('confirmed'); await none(page, 'so-submit', 'proc-box'); await shot(page, '07-first-goes-ahead')
  // the second is made in the other branch of the same customer
  second = await order(page, 5, 'WH-AUH-MUS')
  await openOrder(page, second.docNo, 'Abu Dhabi'); await expect(page.getByTestId('proc-box')).toContainText('total over 7 days (2 documents, this one included) AED 1,155.00 is above AED 1,050.00'); await shot(page, '08-second-needs-approval')
  await page.getByTestId('proc-submit').or(page.getByTestId('so-submit')).first().click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await none(page, 'proc-submit', 'so-submit', 'proc-approve'); await shot(page, '09-it-waits')
})

test('Warehouse, HR and Finance do not get it; the Owner approves once; Sales goes on', async ({ page }) => {
  for (const who of ['yousuf', 'mariam', 'arjun']) { await signIn(page, who); await inbox(page); await none(page, `pa-row-${second.docNo}`) }
  await signIn(page, 'layla'); await inbox(page); const row = page.getByTestId(`pa-row-${second.docNo}`); await expect(row).toContainText('total over 7 days'); await row.scrollIntoViewIfNeeded(); await shot(page, '10-owner-my-tasks')
  await page.setViewportSize({ width: 390, height: 850 }); await inbox(page); await row.scrollIntoViewIfNeeded(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '11-phone'); await page.setViewportSize({ width: 1280, height: 900 })
  await inbox(page); await page.getByTestId(`pa-open-${second.docNo}`).click(); await page.getByTestId('proc-approve').click(); await none(page, 'proc-approve'); await shot(page, '12-approved')
  await signIn(page, 'aisha'); await openOrder(page, second.docNo, 'Abu Dhabi'); const go2 = page.getByTestId('so-submit'); if (await go2.count()) { await go2.click(); await expect(toast(page)).toContainText('confirmed') } await none(page, 'so-submit', 'proc-submit'); await expect(page.locator('.drawer').last()).toContainText('Confirmed'); await shot(page, '13-confirmed')
})

test('an order of a service counts too, and another customer is not held', async ({ page }) => {
  await signIn(page, 'aisha'); const third = await api(page, 'post', '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', lines: [{ sku: SERVICE, qty: 1, unitPrice: '300' }] }); await openOrder(page, third.docNo); await expect(page.getByTestId('proc-box')).toContainText('3 documents, this one included')
  // a customer of its own: the credit of a shared one may be used up by the scripts before this one
  const otherCust = (await api(page, 'post', '/customers', { name: CUST, phone: '+971501234567', emirate: 'Dubai', creditLimit: '100000', creditDays: 30 })).id
  const other = await api(page, 'post', '/sales-orders', { customerId: otherCust, wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '100' }] }); await openOrder(page, other.docNo); await expect(page.getByTestId('so-submit')).toBeVisible(); await none(page, 'proc-box')
})

test('Finance: several small supplier bills; the one over the limit waits as a draft and is posted once after approval', async ({ page }) => {
  await signIn(page, 'layla'); const sup = (await api(page, 'post', '/suppliers', { name: `Split Supply ${stamp}`, phone: '+97142223333' })).id
  await studio(page, 'purchase', 'bill'); await page.getByTestId('ps-ready').click(); await page.getByTestId('ready-split').click(); await page.getByTestId('ready-from').fill('500'); await page.getByTestId('ready-w1').selectOption('r:owner'); await page.getByTestId('ready-add').click(); await publish(page)
  await signIn(page, 'arjun'); const date = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
  const bill = (n: string, amount: string) => ({ supplierId: sup, branchId: 'BR-DXB', date, supplierInvoiceNo: `${n}-${stamp}`, lines: [{ account: '6200', description: 'Transport', qty: 1, unitPrice: amount, unitCost: amount, net: amount, amount, vatRate: 0 }] })
  await api(page, 'post', '/purchase-bills', bill('A', '400'))
  const d = (await api(page, 'post', '/posting-drafts', { docType: 'bill', path: '/purchase-bills', payload: bill('B', '200'), form: { typed: 1 }, summary: { party: `Split Supply ${stamp}`, amount: '200', date } })).draft
  await go(page, 'finance/bills'); await page.getByTestId('tab-draft').click(); await page.getByTestId(`pdraft-row-${d.draftNo}`).click(); await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-view')).toContainText('total over 7 days (2 documents, this one included) AED 630.00'); await none(page, 'pdraft-submit', 'proc-approve'); await shot(page, '14-bill-waits')
  await signIn(page, 'layla'); await inbox(page); await page.getByTestId(`pa-open-${d.draftNo}`).click(); await page.getByTestId('proc-approve').click(); await none(page, 'proc-approve')
  await signIn(page, 'arjun'); await go(page, 'finance/bills'); await page.getByTestId('tab-draft').click(); await page.getByTestId(`pdraft-row-${d.draftNo}`).click(); await page.getByTestId('pdraft-submit').click(); await none(page, 'pdraft-submit')
  const mine = async () => ((await (await page.request.get('/api/purchase-bills')).json()) as Row[]).filter(b => String(b.supplierInvoiceNo).endsWith(`-${stamp}`)).length; await expect.poll(mine).toBe(2); await shot(page, '15-bill-posted')
})

test('HR: small claims of one employee; the one over the limit waits, a rejected one is not counted', async ({ page }) => {
  await signIn(page, 'layla'); await studio(page, 'books', 'expense_claim'); await page.getByTestId('ps-ready').click(); await page.getByTestId('ready-split').click(); await page.getByTestId('ready-from').fill('500'); await page.getByTestId('ready-days').fill('30'); await page.getByTestId('ready-w1').selectOption('r:owner'); await page.getByTestId('ready-add').click(); await publish(page)
  await signIn(page, 'mariam'); const emp = (await api(page, 'post', '/employees', { docsLater: true, name: `Ravi Split ${stamp}`, department: 'Site', branchId: 'BR-DXB', nationality: 'Indian', designation: 'Electrician', joinDate: '2025-01-01', basic: '4000', housing: '0', transport: '0', payMethod: 'cash' })).id
  const lines = (amount: string) => [{ account: '6200', description: 'Taxi', amount, withVat: false }]
  const a = await api(page, 'post', '/expense-claims', { empId: emp, lines: lines('300') })
  const d = (await api(page, 'post', '/posting-drafts', { docType: 'expense_claim', path: '/expense-claims', payload: { empId: emp, lines: lines('250') }, form: { emp, lines: lines('250') }, summary: { party: `Ravi Split ${stamp}`, amount: '250' } })).draft
  await go(page, 'hr/claims'); await page.getByTestId('tab-draft').click(); await page.getByTestId(`pdraft-row-${d.draftNo}`).click(); await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-view')).toContainText('total over 30 days (2 documents, this one included) AED 550.00'); await none(page, 'pdraft-submit', 'proc-approve'); await shot(page, '16-claim-waits')
  await signIn(page, 'arjun'); await api(page, 'post', `/expense-claims/${a.id}/reject`, { reason: 'Wrong receipt', note: 'Wrong receipt' })
  await signIn(page, 'mariam'); await api(page, 'post', '/expense-claims', { empId: emp, lines: lines('250') })
})

test('Arabic: the ready-made approval, the condition and its days read well', async ({ page }) => {
  await signIn(page, 'layla'); await lang(page, 'ar'); await studio(page, 'sales', 'sales_order'); await page.getByTestId('ps-ready').click(); await expect(page.getByTestId('ready-split')).toContainText('عدة مستندات صغيرة'); await page.getByTestId('ready-split').click(); await shot(page, '17-arabic')
  await page.keyboard.press('Escape'); await lang(page, 'en')
})
