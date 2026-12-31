import { test, expect, type Page } from '@playwright/test'

/* The calculation day, the payment day and the overhead of a commission policy (31 Dec) on the screens, by the role that does each step:
   last month is worked out today with the overdue as of today, and paid tomorrow; this month waits; overhead comes off the profit;
   what other roles see; on a phone and in Arabic. */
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
const seen = (page: Page, id: string) => page.getByTestId(id).evaluate(e => e.scrollIntoView({ block: 'center' }))
const ids: Row = {}
const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10), dayOf = (d: string) => String(Number(d.slice(8)))
const words = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
test.describe.configure({ mode: 'serial' })

test('the data: last month\'s sale, an old invoice, and what was collected on it up to today', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [email, name, roleId, branches] of [['nadia', 'Nadia Aziz', 'finance', 'all'], ['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['sam', 'Sam Haddad', 'sales', 'all'], ['hana', 'Hana Yusuf', 'sales', 'all']] as const) ids[email] = (await post(page, '/users', { email: `${email}@marwacoast.example`, name, roleId, branches, password: FIRST })).id
  await post(page, '/items', { sku: 'SRV-C', name: 'Site installation', uom: 'PCS', kind: 'service', salePrice: '100' })
  ids.old = (await post(page, '/customers', { name: 'Harbour Fit Out LLC', city: 'Dubai', creditDays: 30 })).id; ids.fresh = (await post(page, '/customers', { name: 'Corniche Interiors LLC', city: 'Abu Dhabi', creditDays: 180 })).id
  for (const u of NEW) { await page.context().clearCookies(); await post(page, '/auth/login', { email: `${u}@marwacoast.example`, password: FIRST }); await post(page, '/auth/change-password', { current: FIRST, next: OWN }) }
  await signIn(page, 'layla')
  const sell = (customerId: string, date: string, amount: string) => post(page, '/sales-invoices', { salesmanId: ids.sam, customerId, date, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'SRV-C', qty: 1, unitPrice: amount }] })
  const pay = (amount: string, date: string) => post(page, '/customer-receipts', { customerId: ids.old, date, bankAccount: '1110', amount, allocations: [{ invoiceId: ids.samOld.id, amount }] })
  // 30 credit days: due, and overdue from the day after, before last month began
  ids.samOld = await sell(ids.old, month(-3, 15), '200000'); ids.sale = await sell(ids.fresh, month(-1, 8), '100000'); ids.now = await sell(ids.fresh, month(0), '20000')
  await pay('84000.00', month(-1, 15)); await pay('63000.00', today)
})

test('Finance sets the days and the overhead: examples with dates, the steps follow, nothing typed is lost', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-overdue').click()
  await page.getByTestId('cp-name').fill('Profit share on the 9th'); await page.getByTestId('cp-from').fill(month(-1)); await page.getByTestId('cl-0-by-0-n').fill('5')
  // overhead: the step reads the profit after it, and goes back without it
  await expect(page.getByTestId('cp-overhead')).toContainText('less returns'); await expect(page.getByTestId('cp-overhead-pct')).toHaveCount(0)
  await page.getByTestId('cp-overhead-of').selectOption('sales'); await expect(page.getByTestId('cp-save')).toBeDisabled(); await expect(page.getByTestId('cl-0-first')).toHaveValue('Profit after overhead')
  await page.getByTestId('cp-overhead-of').selectOption(''); await expect(page.getByTestId('cl-0-first')).toHaveValue('Gross profit'); await page.getByTestId('cp-overhead-of').selectOption('sales'); await page.getByTestId('cp-overhead-pct').fill('10'); await expect(page.getByTestId('cp-save')).toBeEnabled()
  await seen(page, 'cp-overhead'); await shot(page, 'overhead'); await seen(page, 'cl-0'); await shot(page, 'overhead-in-the-step')
  // the days: the payment day is asked only when there is a calculation day
  await expect(page.getByTestId('cp-pay-day')).toHaveCount(0); await page.getByTestId('cp-calc-day').selectOption('9'); await page.getByTestId('cp-pay-day').selectOption('10')
  await expect(page.getByTestId('cp-form')).toContainText(`is worked out on ${words(month(0, 9))}`); await expect(page.getByTestId('cp-form')).toContainText(`is paid on ${words(month(0, 10))}`); await seen(page, 'cp-calc-day'); await shot(page, 'calculation-day')
  await page.getByTestId('cp-calc-day').selectOption(''); await expect(page.getByTestId('cp-pay-day')).toHaveCount(0)
  // today is the calculation day, and tomorrow the payment day
  await page.getByTestId('cp-calc-day').selectOption(dayOf(today)); await page.getByTestId('cp-pay-day').selectOption(dayOf(tomorrow))
  await page.getByTestId('cp-test').click(); await page.getByTestId('cs-period').selectOption('Custom'); await page.getByTestId('cs-period-from').fill(month(-1)); await page.getByTestId('cs-period-to').fill(month(0, 0)); await page.getByTestId('cs-run').click()
  await expect(page.getByTestId('cs-result')).toContainText('4,500.00'); await expect(page.getByTestId('cs-result')).toContainText('3,150.00'); await shot(page, 'test-past-month'); await page.getByTestId('cs-pop').getByRole('button', { name: 'Close' }).last().click()
  await page.getByTestId('cp-save').click(); await toast(page, 'saved as a draft'); await expect(page.getByTestId('cp-view')).toContainText('Calculation day'); await expect(page.getByTestId('cp-view')).toContainText(`on ${words(tomorrow)}`); await expect(page.getByTestId('cp-view')).toContainText('10% of sales'); await shot(page, 'policy')
  await page.getByTestId('cp-activate').click(); await page.getByTestId('cp-activate-ok').click(); await toast(page, 'is active')
  // opened again, everything is still there
  await page.getByTestId('cp-edit').click(); await expect(page.getByTestId('cp-calc-day')).toHaveValue(dayOf(today)); await expect(page.getByTestId('cp-pay-day')).toHaveValue(dayOf(tomorrow)); await expect(page.getByTestId('cp-overhead-pct')).toHaveValue('10')
})

test('on the day, last month is released with the overdue as of that day; this month waits for the next one', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'processing'); await post(page, '/commission-processing/calculate'); await page.reload(); await page.getByTestId('cx-period').selectOption('Last month')
  await page.getByTestId('cx-table').getByText(ids.sale.docNo).first().click(); const pop = page.getByTestId('cm-earning')
  await expect(pop).toContainText('Part released'); await expect(pop).toContainText(words(today)); await expect(pop).toContainText(words(tomorrow)); await expect(page.getByTestId('cl-steps')).toContainText('70%'); await expect(page.getByTestId('cm-overhead')).toContainText('10,000.00'); await expect(page.getByTestId('cm-overhead')).toContainText('90,000.00'); await shot(page, 'why-of-a-sale'); await seen(page, 'cl-steps'); await shot(page, 'why-steps')
  await pop.getByRole('button', { name: 'Close' }).last().click(); await page.getByTestId('cx-period').selectOption('This month'); await expect(page.getByTestId('cx-table')).toContainText('Waiting for the calculation day'); await shot(page, 'this-month-waits')
  await go(page, 'reports'); await page.getByTestId('cr-period').selectOption('This month'); await page.getByTestId('cr-report').selectOption('waiting'); await expect(page.getByTestId('cr-waiting').first()).toContainText('Waiting for the calculation day'); await shot(page, 'reports'); await go(page, 'dashboard'); await shot(page, 'dashboard')
  const s = (await post(page, '/commission-processing/sheets', { userIds: [ids.sam] })).sheets[0]; expect(s.total).toBe('3150.00'); await post(page, `/commission-approvals/${s.id}/submit`); await signIn(page, 'nadia'); await post(page, `/commission-approvals/${s.id}/approve`)
})

test('the settlement is dated on the payment day: Submit comes that day, or the date is changed to pay sooner', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'settlements'); await expect(page.getByTestId('cl-owed')).toContainText('Pay on'); await expect(page.getByTestId('cl-owed')).toContainText(words(tomorrow)); await shot(page, 'owed')
  await page.getByTestId('cl-new').click(); await page.getByTestId('cl-method').selectOption('payment'); await expect(page.getByTestId('cl-date')).toHaveValue(tomorrow); await page.getByTestId('cl-bank').selectOption('1110'); await shot(page, 'settle-form')
  await page.getByTestId('cl-save').click(); await expect(page.getByTestId('cl-pop')).toBeVisible(); await expect(page.getByTestId('cl-later')).toContainText(words(tomorrow)); await expect(page.getByTestId('cl-submit')).toHaveCount(0); await shot(page, 'waits-for-the-payment-day')
  await page.getByTestId('cl-edit').click(); await page.getByTestId('cl-date').fill(today); await page.getByTestId('cl-save').click(); await expect(page.getByTestId('cl-later')).toHaveCount(0); await page.getByTestId('cl-submit').click(); await toast(page, 'paid'); await expect(page.getByTestId('cl-submit')).toHaveCount(0); await shot(page, 'paid')
})

test('a ready method on profit has the overhead; one on sales does not', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-sales').click(); await expect(page.getByTestId('cp-overhead')).toHaveCount(0)
  await page.getByTestId('cp-m0').selectOption('profit'); await expect(page.getByTestId('cp-overhead')).toBeVisible(); await page.getByTestId('cp-overhead-of').selectOption('cost'); await page.getByTestId('cp-overhead-pct').fill('150'); await page.getByTestId('cp-name').fill('Net profit'); await page.getByTestId('cp-m0-rate').fill('5'); await expect(page.getByTestId('cp-save')).toBeDisabled(); await page.getByTestId('cp-overhead-pct').fill('8'); await seen(page, 'cp-overhead'); await shot(page, 'ready-method')
  await page.getByTestId('cp-save').click(); await toast(page, 'saved as a draft'); await expect(page.getByTestId('cp-view')).toContainText('8% of what the goods cost')
})

test('each role sees what is theirs', async ({ page }) => {
  await signIn(page, 'sam'); await go(page, 'processing'); await page.getByTestId('cx-period').selectOption('This month'); await expect(page.getByTestId('cx-table')).toContainText('Waiting for the calculation day'); await shot(page, 'role-salesman'); await go(page, 'settlements'); await expect(page.getByTestId('cl-new')).toHaveCount(0)
  await signIn(page, 'hana'); expect((await get(page, '/commission-processing')).rows).toEqual([])
  await signIn(page, 'omar'); await go(page, 'policies'); await expect(page.getByTestId('cp-new')).toHaveCount(0); await page.getByText('Profit share on the 9th').first().click(); await expect(page.getByTestId('cp-view')).toContainText('Payment day'); await expect(page.getByTestId('cp-edit')).toHaveCount(0); await shot(page, 'role-branch-manager')
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); expect((await page.request.post('/api/commission-policies', { data: {} })).status()).toBe(403) }
  await signIn(page, 'layla'); await go(page, 'policies'); await page.getByText('Profit share on the 9th').first().click(); await expect(page.getByTestId('cp-edit')).toBeVisible()
})

test('on a phone and in Arabic', async ({ page }) => {
  const open = async () => { await go(page, 'policies'); await page.getByTestId('cp-new').click(); await page.getByTestId('cp-t-overdue').click(); await page.getByTestId('cl-0-by-0-n').fill('5'); await page.getByTestId('cp-overhead-of').selectOption('sales'); await page.getByTestId('cp-overhead-pct').fill('10'); await page.getByTestId('cp-calc-day').selectOption('9'); await page.getByTestId('cp-pay-day').selectOption('10'); await fits(page) }
  const both = async (name: string) => { await seen(page, 'cp-overhead'); await shot(page, `${name}-overhead`); await seen(page, 'cp-calc-day'); await shot(page, `${name}-days`) }
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'arjun'); await open(); await both('phone')
  await page.reload(); await go(page, 'policies'); await page.getByText('Profit share on the 9th').first().click(); await fits(page); await shot(page, 'phone-policy'); await page.reload()
  await go(page, 'processing'); await page.getByTestId('cx-period').selectOption('Last month'); await page.getByText(ids.sale.docNo).first().click(); await fits(page); await seen(page, 'cm-overhead'); await shot(page, 'phone-why'); await page.reload(); await go(page, 'settlements'); await fits(page); await shot(page, 'phone-settlements')
  await page.setViewportSize({ width: 1280, height: 800 }); await page.reload(); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await open(); await expect(page.getByTestId('cp-form')).not.toContainText('Calculation day'); await both('ar'); await page.setViewportSize({ width: 390, height: 844 }); await seen(page, 'cp-calc-day'); await fits(page); await shot(page, 'ar-phone-days')
})
