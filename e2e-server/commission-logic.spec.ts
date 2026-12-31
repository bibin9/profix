import { test, expect, type Page } from '@playwright/test'

/* Custom commission logic (31 Dec) on the screens, by the role that does each step: a rule built in steps from a template and from
   nothing, tried on example figures and on past months, activated; overdue collected releases it, the rest is held and paid the month
   after; own figures; approval and payment; what other roles see; on a phone and in Arabic. */
const PW = 'Profix-e2e-2026', FIRST = 'Lantern over the creek 71', OWN = 'Quiet harbour morning 58', NEW = ['nadia', 'omar', 'sam', 'hana'], SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let shots = 0
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${String(++shots).padStart(2, '0')}-${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(NEW.includes(who) ? OWN : PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, screen: string) => { await page.goto(`/#/sales/commission-${screen}`); await expect(page.getByTestId({ dashboard: 'cd-page', policies: 'cp-page', targets: 'ct-page', processing: 'cx-page', approvals: 'cv-page', settlements: 'cl-page', reports: 'cr-page' }[screen]!)).toBeVisible() }
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const month = (k: number, day = 1) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + k, day)).toISOString().slice(0, 10)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
/** No field or button of the builder sticks out of its card. */
const inside = async (page: Page) => expect(await page.evaluate(() => [...document.querySelectorAll('.cl-step, .cl-try')].flatMap(c => { const b = c.getBoundingClientRect(); return [...c.querySelectorAll('input,select,button,textarea')].filter(x => { const r = x.getBoundingClientRect(); return r.width > 0 && (r.left < b.left - 1 || r.right > b.right + 1) }).map(x => x.getAttribute('data-testid')) }))).toEqual([])
const seen = (page: Page, id: string) => page.getByTestId(id).evaluate(e => e.scrollIntoView({ block: 'start' }))
const ids: Row = {}
test.describe.configure({ mode: 'serial' })

test('the data: two salesmen in two branches, old invoices, last month\'s sales and what was collected', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [email, name, roleId, branches] of [['nadia', 'Nadia Aziz', 'finance', 'all'], ['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sam', 'Sam Haddad', 'sales', 'all'], ['hana', 'Hana Yusuf', 'sales', 'all']] as const) ids[email] = (await post(page, '/users', { email: `${email}@marwacoast.example`, name, roleId, branches, password: FIRST })).id
  await post(page, '/items', { sku: 'SRV-C', name: 'Site installation', uom: 'PCS', kind: 'service', salePrice: '100' })
  ids.old = (await post(page, '/customers', { name: 'Harbour Fit Out LLC', city: 'Dubai', creditDays: 0 })).id; ids.old2 = (await post(page, '/customers', { name: 'Marina Glass LLC', city: 'Dubai', creditDays: 0 })).id; ids.fresh = (await post(page, '/customers', { name: 'Corniche Interiors LLC', city: 'Abu Dhabi', creditDays: 180 })).id
  for (const u of NEW) { await page.context().clearCookies(); await post(page, '/auth/login', { email: `${u}@marwacoast.example`, password: FIRST }); await post(page, '/auth/change-password', { current: FIRST, next: OWN }) }
  await signIn(page, 'layla')
  const sell = (salesmanId: string, customerId: string, date: string, amount: string) => post(page, '/sales-invoices', { salesmanId, customerId, date, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'SRV-C', qty: 1, unitPrice: amount }] })
  const pay = (inv: Row, amount: string, date: string, customerId = ids.old) => post(page, '/customer-receipts', { customerId, date, bankAccount: '1110', amount, allocations: [{ invoiceId: inv.id, amount }] })
  ids.samOld = await sell(ids.sam, ids.old, month(-3), '200000'); ids.hanaOld = await sell(ids.hana, ids.old2, month(-3), '100000')
  ids.samSale = await sell(ids.sam, ids.fresh, month(-1, 8), '100000'); await sell(ids.hana, ids.fresh, month(-1, 9), '60000')
  await pay(ids.samOld, '147000.00', month(-1, 15)); await pay(ids.hanaOld, '31500.00', month(-1, 16), ids.old2)
})

test('Finance starts from the overdue template: the example is worked out at once, what is wrong is said, and it is tested on last month', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-overdue').scrollIntoViewIfNeeded(); await shot(page, 'templates')
  await page.getByTestId('cp-t-overdue').click(); await expect(page.getByTestId('cl')).toBeVisible(); await expect(page.getByTestId('cp-save')).toBeDisabled()
  await page.getByTestId('cp-name').fill('Profit share by overdue collected'); await page.getByTestId('cp-from').fill(month(-1))
  await expect(page.getByTestId('cl-0-wrong')).toContainText('Enter a number'); await seen(page, 'cp-how'); await shot(page, 'rate-missing')
  await page.getByTestId('cl-0-by-0-n').fill('5'); await expect(page.getByTestId('cl-0-wrong')).toHaveCount(0)
  await expect(page.getByTestId('cl-answer')).toContainText('5,000.00'); await expect(page.getByTestId('cl-answer')).toContainText('3,500.00'); await inside(page); await shot(page, 'steps')
  await page.getByTestId('cl-v-overdue-collected-').fill('30'); await expect(page.getByTestId('cl-answer')).toContainText('1,500.00'); await page.getByTestId('cl-v-overdue-collected-').fill('0'); await expect(page.getByTestId('cl-answer')).toContainText('0%'); await page.getByTestId('cl-v-overdue-collected-').fill('70')
  await page.getByTestId('cl-try').getByText('What these figures mean').click(); await seen(page, 'cl-try'); await shot(page, 'try-it')
  await expect(page.getByTestId('cl-share')).toHaveValue('Share to pay'); await seen(page, 'cp-release'); await shot(page, 'release')
  await page.getByTestId('cp-test').click(); await page.getByTestId('cs-period').selectOption('Custom'); await page.getByTestId('cs-period-from').fill(month(-1)); await page.getByTestId('cs-period-to').fill(month(0, 0)); await page.getByTestId('cs-run').click()
  await expect(page.getByTestId('cs-result')).toContainText('Sam Haddad'); await expect(page.getByTestId('cs-result')).toContainText('5,000.00'); await expect(page.getByTestId('cs-result')).toContainText('3,500.00'); await shot(page, 'test-past-month')
  await page.getByTestId('cs-result').getByText('Sam Haddad').first().click(); await expect(page.getByTestId('cs-who')).toContainText('70%'); await shot(page, 'test-steps-of-a-salesman')
  await page.getByTestId('cs-who').getByRole('button', { name: 'Close' }).last().click(); await page.getByTestId('cs-pop').getByRole('button', { name: 'Close' }).last().click()
  await page.getByTestId('cp-save').click(); await toast(page, 'saved as a draft'); await expect(page.getByTestId('cp-view-logic')).toContainText('Gross profit × 5%'); await shot(page, 'policy-draft')
  await page.getByTestId('cp-activate').click(); await page.getByTestId('cp-activate-ok').click(); await toast(page, 'is active'); await expect(page.getByTestId('cp-activate')).toHaveCount(0)
})

test('70% of the overdue collected releases 70%; approved by someone else; the rest is released when it is collected', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'processing'); await page.getByTestId('cx-period').selectOption('Last month'); await page.getByTestId('cx-calc').click(); await page.getByTestId('cc-period').selectOption('Last month'); await expect(page.getByTestId('cc-preview')).toContainText('Sam'); await page.getByTestId('cc-ok').click(); await expect(page.getByTestId('cc-pop')).toHaveCount(0); await shot(page, 'processing')
  await page.getByTestId('cx-table').getByText(ids.samSale.docNo).first().click(); await expect(page.getByTestId('cm-earning')).toContainText('Part released'); await expect(page.getByTestId('cl-steps')).toContainText('70%'); await shot(page, 'why-of-a-sale'); await seen(page, 'cl-steps'); await shot(page, 'why-steps')
  const of = async (u: string) => (await get(page, `/commission-processing?userId=${u}`)).rows[0] as Row
  expect([(await of(ids.sam)).calculated, (await of(ids.sam)).released]).toEqual(['5000.00', '3500.00']); expect([(await of(ids.hana)).calculated, (await of(ids.hana)).released]).toEqual(['3000.00', '900.00'])
  const send = async () => { await signIn(page, 'arjun'); const s = (await post(page, '/commission-processing/sheets', { userIds: [ids.sam] })).sheets[0]; await post(page, `/commission-approvals/${s.id}/submit`); await signIn(page, 'nadia'); await go(page, 'approvals'); return s as Row }
  let s = await send(); await page.getByText(s.docNo).first().click(); await shot(page, 'approve'); await post(page, `/commission-approvals/${s.id}/approve`); expect((await of(ids.sam)).approved).toBe('3500.00')
  await go(page, 'dashboard'); await page.getByTestId('cd-period').selectOption('Last month'); await shot(page, 'dashboard')
  // the rest of the overdue is collected this month: what was held waits for this month to end
  await post(page, '/customer-receipts', { customerId: ids.old, date: today, bankAccount: '1110', amount: '63000.00', allocations: [{ invoiceId: ids.samOld.id, amount: '63000.00' }] }); await post(page, '/commission-processing/calculate')
  expect((await of(ids.sam)).released).toBe('3500.00')
})

test('a rule from nothing: every kind of step, a typed formula, steps moved and renamed, an own figure made on the spot', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-own-logic').click(); await page.getByTestId('cp-name').fill('Bonus with rating')
  await page.getByTestId('cl-0-name').fill('Base'); await page.getByTestId('cl-0-name').blur(); await page.getByTestId('cl-0-first').selectOption('Gross profit'); await page.getByTestId('cl-0-by-0-n').fill('4'); await expect(page.getByTestId('cl-0-result')).toContainText('4,000.00')
  await page.getByTestId('cl-add-table').click(); await page.getByTestId('cl-1-name').fill('Score'); await page.getByTestId('cl-1-name').blur(); await page.getByTestId('cl-1-unit').selectOption('percent')
  // the figure list searches in the middle of a name, and offers a new figure
  await page.getByTestId('cl-1-of').click(); await page.keyboard.type('collected %'); await shot(page, 'figure-search'); await page.keyboard.press('Escape')
  await page.getByTestId('cl-1-of').selectOption('__new__'); await expect(page.getByTestId('cf-pop')).toBeVisible(); await expect(page.getByTestId('cf-save')).toBeDisabled(); await page.getByTestId('cf-name').fill('Customer rating'); await shot(page, 'new-figure'); await page.getByTestId('cf-save').click(); await toast(page, 'Customer rating added')
  await expect(page.getByTestId('cl-1-of')).toHaveValue('Customer rating'); await expect(page.getByTestId('cp-name')).toHaveValue('Bonus with rating')
  await page.getByTestId('cl-1-from').selectOption('number'); await page.getByTestId('cl-1-val-0').fill('0'); await page.getByTestId('cl-1-row-1').fill('3'); await page.getByTestId('cl-1-val-1').fill('50'); await page.getByTestId('cl-1-more').click(); await page.getByTestId('cl-1-row-2').fill('2'); await page.getByTestId('cl-1-val-2').fill('100')
  await expect(page.getByTestId('cl-1-wrong')).toContainText('must be higher'); await page.getByTestId('cl-1-row-2').fill('4'); await expect(page.getByTestId('cl-1-wrong')).toHaveCount(0)
  await page.getByTestId('cl-add-if').click(); await page.getByTestId('cl-2-name').fill('Big month'); await page.getByTestId('cl-2-name').blur(); await page.getByTestId('cl-2-a-0').selectOption('Sales'); await page.getByTestId('cl-2-b-0-n').fill('50000'); await page.getByTestId('cl-2-more').click(); await page.getByTestId('cl-2-a-1').selectOption('Margin %'); await page.getByTestId('cl-2-b-1').selectOption('__percent__'); await page.getByTestId('cl-2-b-1-n').fill('20'); await page.getByTestId('cl-2-then').selectOption('__number__'); await page.getByTestId('cl-2-then-n').fill('1000')
  await expect(page.getByTestId('cl-2-result')).toContainText('1,000.00'); await seen(page, 'cl-1'); await shot(page, 'table-and-if')
  await page.getByTestId('cl-add-formula').click(); await page.getByTestId('cl-3-name').fill('Commission'); await page.getByTestId('cl-3-name').blur(); await page.getByTestId('cl-3-text').fill('Bas * Score'); await expect(page.getByTestId('cl-3-wrong')).toContainText('not a figure'); await seen(page, 'cl-3'); await shot(page, 'formula-wrong')
  await page.getByTestId('cl-3-text').fill('Base * Score + Big month'); await expect(page.getByTestId('cl-3-wrong')).toHaveCount(0); await page.getByTestId('cl-earned').selectOption('Commission')
  await page.getByTestId('cl-v-customer-rating').fill('4.5'); await expect(page.getByTestId('cl-answer')).toContainText('5,000.00'); await page.getByTestId('cl-v-customer-rating').fill('3'); await expect(page.getByTestId('cl-answer')).toContainText('3,000.00'); await inside(page); await seen(page, 'cl-3'); await shot(page, 'formula')
  // a step renamed is followed; one moved above what it uses says so, and comes back
  await page.getByTestId('cl-0-name').fill('Profit share'); await page.getByTestId('cl-0-name').blur(); await expect(page.getByTestId('cl-3-text')).toHaveValue('Profit share * Score + Big month'); await page.getByTestId('cl-3-up').click(); await expect(page.getByTestId('cl-2-wrong')).toContainText('comes later'); await page.getByTestId('cl-2-down').click(); await expect(page.getByTestId('cl-answer')).toContainText('3,000.00')
  // to the ready methods and back: nothing is lost
  await page.getByTestId('cp-ready').click(); await expect(page.getByTestId('cl')).toHaveCount(0); await page.getByTestId('cp-custom').click(); await expect(page.getByTestId('cl-3-text')).toHaveValue('Profit share * Score + Big month')
  await expect(page.getByTestId('cp-save')).toBeEnabled(); await page.getByTestId('cp-save').click(); await toast(page, 'saved as a draft')
})

test('own figures are entered on Sales Targets, by those who may', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'targets'); await page.getByTestId('cf-month').fill(month(-1).slice(0, 7)); await expect(page.getByTestId('cf-table')).toContainText('Customer rating'); await expect(page.getByTestId('cf-list')).toContainText('used by Bonus with rating')
  await page.getByTestId('cf-table').getByText('Sam Haddad').first().click(); await page.getByTestId('cf-value-0').fill('4.5'); await shot(page, 'enter-own-figure'); await page.getByTestId('cf-values-save').click(); await toast(page, 'saved'); await expect(page.getByTestId('cf-table')).toContainText('4.5'); await seen(page, 'cf-table'); await shot(page, 'own-figures')
  await page.getByTestId('cf-new').click(); await page.getByTestId('cf-name').fill('Attendance'); await page.getByTestId('cf-save').click(); await page.getByTestId('cf-x-Attendance').click(); await toast(page, 'Attendance deleted'); await expect(page.getByTestId('cf-x-Customer rating')).toHaveCount(0)
})

test('every template opens with nothing broken but the rates still to fill', async ({ page }) => {
  await signIn(page, 'arjun')
  for (const id of ['overdue', 'overdue-bands', 'above-target', 'old-debt', 'if-sales', 'two-scores', 'team-bonus']) {
    await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId(`cp-t-${id}`).click(); await expect(page.getByTestId('cl')).toBeVisible()
    for (const x of await page.locator('.cl-num input').all()) if (await x.inputValue() === '') await x.fill('5')
    await expect(page.getByTestId('cl-answer')).toBeVisible(); await expect(page.locator('.cl .cm-wrong')).toHaveCount(0); await inside(page); await seen(page, 'cp-how'); await shot(page, `template-${id}`)
    await page.getByTestId('cp-form').getByRole('button', { name: 'Cancel' }).last().click(); const leave = page.getByRole('button', { name: /Discard|Leave/ }); if (await leave.count()) await leave.first().click()
  }
})

test('each role: a salesman sees only their own steps; managers without the right see no builder', async ({ page }) => {
  await signIn(page, 'sam'); await go(page, 'processing'); await page.getByTestId('cx-period').selectOption('Last month'); await expect(page.getByTestId('cx-table')).not.toContainText('Hana'); await page.getByTestId('cx-table').getByText(ids.samSale.docNo).first().click(); await expect(page.getByTestId('cl-steps')).toContainText('70%'); await shot(page, 'role-salesman')
  expect((await page.request.get('/api/commission-policies/figures')).status()).toBe(403)
  await signIn(page, 'omar'); await go(page, 'policies'); await expect(page.getByTestId('cp-new')).toHaveCount(0); await page.getByText('Profit share by overdue collected').first().click(); await expect(page.getByTestId('cp-view-logic')).toBeVisible(); await expect(page.getByTestId('cp-deactivate')).toHaveCount(0); await shot(page, 'role-branch-manager')
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); expect((await page.request.post('/api/commission-policies/check', { data: { logic: { steps: [], earned: '' } } })).status()).toBe(403) }
  await signIn(page, 'layla'); await go(page, 'policies'); await expect(page.getByTestId('cp-new')).toBeVisible(); await shot(page, 'role-owner')
})

test('on a phone and in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'arjun')
  const open = async () => { await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-overdue-bands').click(); await page.getByTestId('cl-0-by-0-n').fill('5'); await expect(page.getByTestId('cl-answer')).toBeVisible(); await fits(page); await inside(page) }
  await open(); await seen(page, 'cl-0'); await shot(page, 'phone-steps'); await seen(page, 'cl-1'); await shot(page, 'phone-table'); await page.getByTestId('cl-add-if').click(); await seen(page, 'cl-2'); await inside(page); await shot(page, 'phone-if'); await page.getByTestId('cl-add-formula').click(); await seen(page, 'cl-3'); await shot(page, 'phone-formula'); await seen(page, 'cl-try'); await shot(page, 'phone-try')
  await page.reload(); await go(page, 'targets'); await page.getByTestId('cf-table').scrollIntoViewIfNeeded(); await fits(page); await shot(page, 'phone-own-figures')
  await go(page, 'processing'); await page.getByTestId('cx-period').selectOption('Last month'); await page.getByText(ids.samSale.docNo).first().click(); await seen(page, 'cl-steps'); await fits(page); await shot(page, 'phone-why')
  await page.setViewportSize({ width: 1280, height: 800 }); await page.reload(); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await open(); await seen(page, 'cp-how'); await shot(page, 'ar-steps'); await page.reload(); await page.setViewportSize({ width: 390, height: 844 }); await open(); await seen(page, 'cl-1'); await shot(page, 'ar-phone')
})
