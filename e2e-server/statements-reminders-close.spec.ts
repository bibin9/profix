import { test, expect, type Page } from '@playwright/test'

/* Functionality list, item 4: statements of account, monthly ageing, payment reminders and period close on the server.
   Each scenario is done through the screens by the role that does it, and read back from the API. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const aed = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/* one customer 45 days late on one invoice and not yet due on another, with a part payment */
let cust: Row, inv1: Row, inv2: Row
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: `Gulf Fit-Out ${Date.now() % 100000}`, creditDays: 30, creditLimit: '0', email: 'accounts@gulffitout.example', contact: 'Rana' })
  inv1 = await post(page, '/sales-invoices', { customerId: cust.id, wh: 'WH-DXB-MAIN', date: day(-75), lines: [{ sku: 'LED-12', qty: 10 }] })
  inv2 = await post(page, '/sales-invoices', { customerId: cust.id, wh: 'WH-DXB-MAIN', date: day(-10), lines: [{ sku: 'LED-12', qty: 5 }] })
  await post(page, '/customer-receipts', { customerId: cust.id, date: day(-5), bankAccount: '1110', amount: '100', allocations: [{ invoiceId: inv1.id, amount: '100' }] })
  await page.close()
})

test('statement of account: Finance opens a customer statement with opening balance, running balance and ageing; Sales sees customers only; the storekeeper is refused', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/statements')
  await page.getByTestId(`soa-pick-${cust.id}`).click()
  await page.getByTestId('soa-from').fill(day(-30))
  const closing = Number(inv1.total) + Number(inv2.total) - 100
  await expect(page.getByTestId('soa-closing')).toHaveText(new RegExp(aed(closing).replace('.', '\\.')))
  await expect(page.locator('tbody')).toContainText(inv2.docNo)
  await expect(page.locator('tbody')).toContainText('Opening balance')
  await expect(page.getByTestId('soa-aging')).toContainText(aed(Number(inv1.total) - 100))
  await expect(page.getByTestId('soa-print')).toBeVisible()
  await expect(page.getByTestId('soa-email')).toHaveAttribute('href', /mailto:accounts%40gulffitout\.example/)
  await shot(page, '442-statement-finance')
  // supplier statements work for Finance
  await page.getByRole('tab', { name: 'Suppliers' }).click()
  await expect(page.getByTestId('soa-party')).toBeVisible()
  await shot(page, '443-statement-supplier')

  // the salesman can read a customer's statement from the server, but not supplier ones; the Finance screen stays closed to Sales, as before
  await signIn(page, 'aisha')
  const sal = await apiGet<Row>(page, `/statements/${cust.id}?kind=customer&from=${day(-30)}&to=${day(0)}`)
  expect(Number(sal.closing)).toBe(Number(inv1.total) + Number(inv2.total) - 100)
  expect((await page.request.get('/api/statements?kind=supplier')).status()).toBe(403)
  await page.goto('/#/finance/statements')
  await expect(page.getByText('No access')).toBeVisible()
  await shot(page, '444-statement-sales-no-finance-screen')

  // the storekeeper cannot read statements at all
  await signIn(page, 'yousuf')
  expect((await page.request.get('/api/statements?kind=customer')).status()).toBe(403)
  expect((await page.request.get(`/api/statements/${cust.id}?kind=customer&from=${day(-30)}&to=${day(0)}`)).status()).toBe(403)
  await page.goto('/#/finance/statements')
  await expect(page.getByTestId(`soa-pick-${cust.id}`)).toHaveCount(0)
  await shot(page, '445-statement-warehouse-refused')
})

test('monthly ageing: what is open splits by the month it was raised, with the overdue part', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/monthly-ageing')
  await page.getByTestId('ma-months').selectOption('3')
  const r = await apiGet<Row>(page, '/monthly-ageing?kind=customer&months=3')
  const me = r.rows.find((x: Row) => x.partyId === cust.id)
  expect(Number(me.total)).toBe(Number(inv1.total) + Number(inv2.total) - 100)
  expect(Number(me.overdue)).toBe(Number(inv1.total) - 100)
  const row = page.getByTestId('ma-table').locator('tr', { hasText: cust.name })
  await expect(row).toContainText(aed(Number(me.total)))
  await expect(row).toContainText(aed(Number(me.overdue)))
  await shot(page, '446-monthly-ageing-receivables')
  await page.getByTestId('ma-supplier').click()
  await expect(page.getByTestId('ma-table')).toBeVisible()
  await shot(page, '447-monthly-ageing-payables')
})

test('reminders: Finance prepares and records the firm reminder; the button goes until the next step is due; Sales cannot send', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/reminders')
  await page.getByTestId(`rem-open-${cust.id}`).click()
  await expect(page.getByTestId('rem-preview')).toBeVisible()
  await expect(page.getByTestId('rem-subject')).toContainText(/reminder/i)
  await expect(page.getByTestId('rem-stop')).toHaveCount(0) // stop is only offered on a final notice
  await shot(page, '448-reminder-prepared')
  await page.getByTestId('rem-send').click()
  await okToast(page, /REM-.*recorded for/)
  await expect(page.getByTestId(`rem-open-${cust.id}`)).toHaveCount(0) // next step waits 7 days
  await expect(page.getByTestId('rem-history')).toContainText(cust.name)
  const row = (await apiGet<Row>(page, '/reminders')).rows.find((x: Row) => x.customerId === cust.id)
  expect(row.next).toBe(3); expect(row.due).toBe(false); expect(row.actions).toEqual([])
  await shot(page, '449-reminder-recorded')

  // the salesman has no reminder buttons and the server refuses him
  await signIn(page, 'aisha')
  expect((await page.request.post('/api/reminders', { data: { customerId: cust.id, channel: 'Email' } })).status()).toBe(403)
  await page.goto('/#/finance/reminders')
  await expect(page.getByText('No access')).toBeVisible()
  await expect(page.getByTestId('rem-send-all')).toHaveCount(0)
  await expect(page.locator('[data-testid^="rem-open-"]')).toHaveCount(0)
  await shot(page, '450-reminders-sales-no-buttons')
})

test('final notice puts the account on stop: the order is held until Finance lifts the stop', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Al Noor Contracting ${Date.now() % 100000}`, creditDays: 0, freezeDays: 0, creditLimit: '0', email: 'pay@alnoor.example' }) // never frozen, so only the stop is tested
  await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', date: day(-70), lines: [{ sku: 'LED-12', qty: 2 }] })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/reminders')
  await page.getByTestId(`rem-open-${c.id}`).click()
  await page.getByTestId('rem-channel').selectOption('Letter')
  await expect(page.getByTestId('rem-print')).toBeVisible()
  await page.getByTestId('rem-stop').check()
  await shot(page, '451-final-notice-with-stop')
  await page.getByTestId('rem-send').click()
  await okToast(page, /on stop/)
  await expect(page.getByTestId(`rem-lift-${c.id}`)).toBeVisible()
  await expect(page.getByTestId(`rem-open-${c.id}`)).toHaveCount(0)
  await shot(page, '452-account-on-stop')

  // the salesman's new order is held
  await signIn(page, 'aisha')
  const o = await post(page, '/sales-orders', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })
  const held = await page.request.post(`/api/sales-orders/${o.id}/confirm`, { data: {} })
  expect(held.status()).toBe(409); expect((await held.json()).message).toMatch(/on stop/)
  expect((await page.request.post(`/api/customers/${c.id}/lift-stop`, { data: {} })).status()).toBe(403)

  // Finance lifts the stop; the button goes; the order can now be confirmed (with a reason, as the customer is high risk)
  await signIn(page, 'arjun')
  await page.goto('/#/finance/reminders')
  await page.getByTestId(`rem-lift-${c.id}`).click()
  await okToast(page, /Stop lifted/)
  await expect(page.getByTestId(`rem-lift-${c.id}`)).toHaveCount(0)
  await shot(page, '453-stop-lifted')
  await signIn(page, 'aisha')
  await post(page, `/sales-orders/${o.id}/confirm`, { riskReason: 'Owner agreed: they settle the overdue invoice this week' })
})

test('period close: Finance sees the checklist, closes an old period, posting into it is refused, then reopens with a reason; Sales has no close buttons', async ({ page }) => {
  await signIn(page, 'arjun')
  const start = await apiGet<Row>(page, '/period-close')
  // last month: the hard checks decide whether the close button can be used
  await page.goto('/#/finance/period-close')
  await expect(page.getByTestId('close-checks')).toBeVisible()
  const lastMonth = await apiGet<Row>(page, `/period-close?through=${await page.getByTestId('close-through').inputValue()}`)
  const hardFails = lastMonth.checks.filter((c: Row) => !c.ok && !c.soft)
  if (hardFails.length) await expect(page.getByTestId('close-lock-btn')).toBeDisabled()
  await shot(page, '454-period-close-checklist')

  // an old period with every check passed closes
  await page.getByTestId('close-through').fill('2020-12-31')
  await expect(page.getByTestId('close-checks').locator('li.bad')).toHaveCount(0)
  await expect(page.getByTestId('close-lock-btn')).toBeEnabled()
  await page.getByTestId('close-lock-btn').click()
  await okToast(page, /Books closed through 31 Dec 2020/)
  await expect(page.getByTestId('close-lock')).toContainText('31 Dec 2020')
  await expect(page.getByTestId('close-lock-btn')).toHaveCount(0) // the close is done, so its button goes
  await expect(page.getByTestId('close-already')).toBeVisible()
  await shot(page, '455-period-closed')
  const jv = await page.request.post('/api/journals', { data: { narration: 'Late accrual', branchId: 'BR-DXB', date: '2020-12-15', lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] } })
  expect(jv.status()).toBe(409); expect((await jv.json()).message).toMatch(/closed through 31 Dec 2020/)

  // the salesman cannot see or use the close
  await signIn(page, 'aisha')
  expect((await page.request.get('/api/period-close')).status()).toBe(403)
  expect((await page.request.post('/api/period-close/reopen', { data: { reason: 'Trying to reopen' } })).status()).toBe(403)
  await page.goto('/#/finance/period-close')
  await expect(page.getByText('No access')).toBeVisible()
  await expect(page.getByTestId('close-lock-btn')).toHaveCount(0)
  await expect(page.getByTestId('close-reopen')).toHaveCount(0)
  await shot(page, '456-period-close-sales-no-buttons')

  // Finance reopens with a reason; the history shows both steps
  await signIn(page, 'arjun')
  await page.goto('/#/finance/period-close')
  await expect(page.getByTestId('close-reopen')).toBeDisabled()
  await page.getByTestId('close-reason').fill('Supplier bill for December arrived late')
  await page.getByTestId('close-reopen').click()
  await okToast(page, /closed through 30 Nov 2020/)
  await expect(page.getByTestId('close-history-row').first()).toContainText('Period reopened')
  await shot(page, '457-period-reopened')
  expect((await page.request.post('/api/journals', { data: { narration: 'Late accrual', branchId: 'BR-DXB', date: '2020-12-15', lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] } })).status()).toBe(200)
  expect(start.actions).toContain('close')
})
